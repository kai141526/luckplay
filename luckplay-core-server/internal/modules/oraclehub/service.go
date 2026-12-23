package oraclehub

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrInvalidInput = errors.New("oraclehub: invalid input")
	ErrNotFound     = errors.New("oraclehub: record not found")
	ErrHubUnset     = errors.New("oraclehub: Zone 3 oracle hub client is not configured")
)

type AlertEmitFunc func(ctx context.Context, siteCode, category, severity, refType, refID string, detail map[string]any, actor string)

type Service struct {
	db           *sql.DB
	idGen        *idgen.Generator
	adminAuth    *adminauth.Service
	hub          HubClient
	packCutover  PackCutoverPort
	alertEmitter AlertEmitFunc
	natsEnabled  bool
	clock        func() time.Time
}

func (s *Service) SetAlertEmitter(fn AlertEmitFunc) {
	s.alertEmitter = fn
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	adminAuth *adminauth.Service,
	hub HubClient,
	natsEnabled bool,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:          db,
		idGen:       idGen,
		adminAuth:   adminAuth,
		hub:         hub,
		natsEnabled: natsEnabled,
		clock:       clock,
	}
}

type MappingDTO struct {
	ID             string         `json:"id"`
	SKUID          string         `json:"sku_id"`
	SKUCode        string         `json:"sku_code"`
	SKUName        string         `json:"sku_name"`
	IPCode         string         `json:"ip_code"`
	SKUType        string         `json:"sku_type"`
	PrintLang      string         `json:"print_lang"`
	PricingMode    string         `json:"pricing_mode"`
	SourceCode     string         `json:"source_code"`
	ExternalKey    string         `json:"external_key"`
	SourceMetaJSON map[string]any `json:"source_meta_json"`
	IsEnabled      bool           `json:"is_enabled"`
	UpdatedAt      string         `json:"updated_at"`
}

type UpsertMappingInput struct {
	SKUID          string         `json:"sku_id"`
	SourceCode     string         `json:"source_code"`
	ExternalKey    string         `json:"external_key"`
	SourceMetaJSON map[string]any `json:"source_meta_json,omitempty"`
	IsEnabled      *bool          `json:"is_enabled,omitempty"`
}

type BatchDTO struct {
	ID                string            `json:"id"`
	BatchNo           string            `json:"batch_no"`
	TriggerSource     string            `json:"trigger_source"`
	SourceScope       string            `json:"source_scope"`
	Status            string            `json:"status"`
	RequestedSKUCount int               `json:"requested_sku_count"`
	ObservedCount     int               `json:"observed_count"`
	ResolvedCount     int               `json:"resolved_count"`
	FailedSources     map[string]string `json:"failed_sources"`
	StartedAt         string            `json:"started_at"`
	FinishedAt        string            `json:"finished_at,omitempty"`
}

type ObservationDTO struct {
	ID                 string         `json:"id"`
	BatchID            string         `json:"batch_id"`
	BatchNo            string         `json:"batch_no"`
	SKUID              string         `json:"sku_id"`
	SKUCode            string         `json:"sku_code"`
	SKUName            string         `json:"sku_name"`
	SourceCode         string         `json:"source_code"`
	QuoteCurrency      string         `json:"quote_currency"`
	RawPriceMinor      int64          `json:"raw_price_minor"`
	FXRateMicro        int64          `json:"fx_rate_micro"`
	NormalizedMicroUSD int64          `json:"normalized_micro_usd"`
	GradeEntity        string         `json:"grade_entity,omitempty"`
	GradeScore         int            `json:"grade_score,omitempty"`
	GradeLabel         string         `json:"grade_label,omitempty"`
	ConditionGrade     string         `json:"condition_grade,omitempty"`
	ListingCount       int            `json:"listing_count"`
	InStock            bool           `json:"in_stock"`
	ConfidenceTier     string         `json:"confidence_tier"`
	ObservedAt         string         `json:"observed_at"`
	AdjudicationStatus string         `json:"adjudication_status"`
	RejectReason       string         `json:"reject_reason,omitempty"`
	RawEvidence        map[string]any `json:"raw_evidence,omitempty"`
}

type RunBatchInput struct {
	TriggerSource   string     `json:"trigger_source"` // SCHEDULE | MANUAL | REPLAY
	SourceScope     string     `json:"source_scope"`   // ALL or single source code
	Actor           string     `json:"actor"`
	ReplayOverrides []RawQuote `json:"replay_overrides,omitempty"`
}

func normalizeSource(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

func isValidSource(code string) bool {
	if code == "" || len(code) > 32 {
		return false
	}
	for _, r := range code {
		if !((r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_') {
			return false
		}
	}
	return true
}

func (s *Service) ListSources(ctx context.Context) (SourcesOverviewDTO, error) {
	if s.hub != nil {
		if dto, err := s.hub.ListSources(ctx); err == nil {
			return dto, nil
		}
	}
	// Graceful read fallback when Zone 3 hub is temporarily unreachable in local dev
	all := []string{SourceYuyuTei, SourceSnkrdunk, SourceRenaiss, SourcePriceCharting, SourceCollectr}
	out := SourcesOverviewDTO{
		StreamName: StreamOracleQuotes,
		Sources:    make([]SourceStatusDTO, 0, len(all)),
	}
	for _, c := range all {
		out.Sources = append(out.Sources, SourceStatusDTO{
			SourceCode: c,
			Mode:       "UNREACHABLE",
			Authorized: false,
			Subject:    "oracle.quote.v1." + strings.ToLower(c),
		})
	}
	return out, nil
}

func (s *Service) ListMappings(ctx context.Context, sourceCode, skuQuery string, limit int) ([]MappingDTO, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var conds []string
	var args []any
	conds = append(conds, "m.is_delete = 0", "s.is_delete = 0")
	if src := normalizeSource(sourceCode); src != "" && src != "ALL" {
		conds = append(conds, "m.source_code = ?")
		args = append(args, src)
	}
	if q := strings.TrimSpace(skuQuery); q != "" {
		like := "%" + q + "%"
		conds = append(conds, "(s.sku_code LIKE ? OR s.display_name LIKE ? OR m.external_key LIKE ?)")
		args = append(args, like, like, like)
	}
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT m.id, m.sku_id, s.sku_code, s.display_name, s.ip_code, s.sku_type, s.print_lang, s.pricing_mode,
		       m.source_code, m.external_key, m.source_meta_json, m.is_enabled, m.updated_at
		FROM br_oracle_sku_mappings m
		JOIN bd_skus s ON s.id = m.sku_id
		WHERE %s
		ORDER BY m.updated_at DESC, m.id DESC
		LIMIT ?`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]MappingDTO, 0)
	for rows.Next() {
		var m MappingDTO
		var id, skuID uint64
		var metaRaw []byte
		var enInt int
		var upd time.Time
		if err := rows.Scan(&id, &skuID, &m.SKUCode, &m.SKUName, &m.IPCode, &m.SKUType, &m.PrintLang, &m.PricingMode,
			&m.SourceCode, &m.ExternalKey, &metaRaw, &enInt, &upd); err != nil {
			return nil, err
		}
		m.ID = strconv.FormatUint(id, 10)
		m.SKUID = strconv.FormatUint(skuID, 10)
		m.IsEnabled = enInt == 1
		m.UpdatedAt = upd.UTC().Format(time.RFC3339)
		if len(metaRaw) > 0 {
			_ = json.Unmarshal(metaRaw, &m.SourceMetaJSON)
		}
		if m.SourceMetaJSON == nil {
			m.SourceMetaJSON = map[string]any{}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Service) UpsertMapping(ctx context.Context, actor string, in UpsertMappingInput) (MappingDTO, error) {
	skuID, err := strconv.ParseUint(strings.TrimSpace(in.SKUID), 10, 64)
	if err != nil || skuID == 0 {
		return MappingDTO{}, fmt.Errorf("%w: invalid sku_id", ErrInvalidInput)
	}
	src := normalizeSource(in.SourceCode)
	if !isValidSource(src) {
		return MappingDTO{}, fmt.Errorf("%w: invalid source_code", ErrInvalidInput)
	}
	extKey := strings.TrimSpace(in.ExternalKey)
	if extKey == "" || len(extKey) > 128 {
		return MappingDTO{}, fmt.Errorf("%w: external_key must be 1..128 chars", ErrInvalidInput)
	}

	// Verify SKU exists and is an eligible card type (non-cards never participate in oracle pricing)
	var skuType string
	if err := s.db.QueryRowContext(ctx, `SELECT sku_type FROM bd_skus WHERE id = ? AND is_delete = 0`, skuID).Scan(&skuType); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return MappingDTO{}, ErrNotFound
		}
		return MappingDTO{}, err
	}
	if !isCardSKU(skuType) {
		return MappingDTO{}, fmt.Errorf("%w: sealed/standard SKUs do not support oracle source mappings", ErrInvalidInput)
	}

	meta := in.SourceMetaJSON
	if meta == nil {
		meta = map[string]any{}
	}
	metaBytes, err := json.Marshal(meta)
	if err != nil {
		return MappingDTO{}, err
	}
	enInt := 1
	if in.IsEnabled != nil && !*in.IsEnabled {
		enInt = 0
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	var existingID uint64
	err = s.db.QueryRowContext(ctx, `
		SELECT id FROM br_oracle_sku_mappings
		WHERE sku_id = ? AND source_code = ? AND is_delete = 0`, skuID, src).Scan(&existingID)
	if errors.Is(err, sql.ErrNoRows) {
		nid, err := s.idGen.NextID()
		if err != nil {
			return MappingDTO{}, err
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO br_oracle_sku_mappings (
				id, sku_id, source_code, external_key, source_meta_json, is_enabled,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			uint64(nid), skuID, src, extKey, string(metaBytes), enInt, actor, actor, now, now); err != nil {
			return MappingDTO{}, err
		}
	} else if err != nil {
		return MappingDTO{}, err
	} else {
		if _, err := s.db.ExecContext(ctx, `
			UPDATE br_oracle_sku_mappings
			SET external_key = ?, source_meta_json = ?, is_enabled = ?, update_by = ?, updated_at = ?
			WHERE id = ?`, extKey, string(metaBytes), enInt, actor, now, existingID); err != nil {
			return MappingDTO{}, err
		}
	}

	rows, err := s.ListMappings(ctx, src, "", 200)
	if err != nil {
		return MappingDTO{}, err
	}
	for _, r := range rows {
		if r.SKUID == strconv.FormatUint(skuID, 10) && r.SourceCode == src {
			return r, nil
		}
	}
	return MappingDTO{}, ErrNotFound
}

func (s *Service) DeleteMapping(ctx context.Context, actor, rawID string) error {
	id, err := strconv.ParseUint(strings.TrimSpace(rawID), 10, 64)
	if err != nil || id == 0 {
		return ErrInvalidInput
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE br_oracle_sku_mappings
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0`, actor, s.clock().UTC().Truncate(time.Microsecond), id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// RunFetchBatch orchestrates one fault-isolated 5-source (or single-source) fetch batch,
// persists every raw observation & adjudication decision into br_oracle_batches / br_oracle_observations,
// and strictly NEVER mutates bd_sku_site_prices or active pools (FMV update & Strategy A cutover belong to S8.2).
func (s *Service) RunFetchBatch(ctx context.Context, in RunBatchInput) (BatchDTO, error) {
	trig := strings.ToUpper(strings.TrimSpace(in.TriggerSource))
	if trig != "SCHEDULE" && trig != "MANUAL" && trig != "REPLAY" {
		trig = "MANUAL"
	}
	scope := normalizeSource(in.SourceScope)
	if scope == "" {
		scope = "ALL"
	}
	if scope != "ALL" && !isValidSource(scope) {
		return BatchDTO{}, fmt.Errorf("%w: invalid source_scope", ErrInvalidInput)
	}
	actor := strings.TrimSpace(in.Actor)
	if actor == "" {
		actor = "sys:oraclehub"
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	batchID, err := s.idGen.NextID()
	if err != nil {
		return BatchDTO{}, err
	}
	batchNo := fmt.Sprintf("ORC%s%016X", now.Format("20060102"), uint64(batchID))

	// Load active mapped card SKUs for the requested source scope
	var conds []string
	var args []any
	conds = append(conds, "m.is_delete = 0", "m.is_enabled = 1", "s.is_delete = 0")
	if scope != "ALL" {
		conds = append(conds, "m.source_code = ?")
		args = append(args, scope)
	}
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT s.id, s.sku_code, s.ip_code, s.sku_type, s.print_lang,
		       COALESCE(s.grade_entity, ''), COALESCE(s.grade_score, 0), COALESCE(s.grade_label, ''),
		       s.pricing_mode, s.base_fmv_micro_usd,
		       m.source_code, m.external_key, m.source_meta_json
		FROM br_oracle_sku_mappings m
		JOIN bd_skus s ON s.id = m.sku_id
		WHERE %s
		ORDER BY s.id ASC`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return BatchDTO{}, err
	}
	defer func() { _ = rows.Close() }()

	skuProfiles := make(map[uint64]SKUProfile)
	itemsBySource := make(map[string][]FetchItem)
	for rows.Next() {
		var p SKUProfile
		var src, extKey string
		var metaRaw []byte
		if err := rows.Scan(&p.ID, &p.SKUCode, &p.IPCode, &p.SKUType, &p.PrintLang,
			&p.GradeEntity, &p.GradeScore, &p.GradeLabel, &p.PricingMode, &p.BaseFMVMicroUSD,
			&src, &extKey, &metaRaw); err != nil {
			return BatchDTO{}, err
		}
		if !isCardSKU(p.SKUType) {
			continue // Sealed/standard SKUs never trigger oracle fetches
		}
		skuProfiles[p.ID] = p
		var meta map[string]any
		if len(metaRaw) > 0 {
			_ = json.Unmarshal(metaRaw, &meta)
		}
		itemsBySource[src] = append(itemsBySource[src], FetchItem{
			SKUID:           strconv.FormatUint(p.ID, 10),
			SKUCode:         p.SKUCode,
			IPCode:          p.IPCode,
			SKUType:         p.SKUType,
			PrintLang:       p.PrintLang,
			GradeEntity:     p.GradeEntity,
			GradeScore:      p.GradeScore,
			GradeLabel:      p.GradeLabel,
			BaseFMVMicroUSD: p.BaseFMVMicroUSD,
			ExternalKey:     extKey,
			SourceMeta:      meta,
		})
	}
	if err := rows.Err(); err != nil {
		return BatchDTO{}, err
	}

	// If replay overrides target SKUs without mappings, load their SKU profiles too
	for _, rq := range in.ReplayOverrides {
		if sid, err := strconv.ParseUint(strings.TrimSpace(rq.SKUID), 10, 64); err == nil && sid > 0 {
			if _, ok := skuProfiles[sid]; !ok {
				var p SKUProfile
				err := s.db.QueryRowContext(ctx, `
					SELECT id, sku_code, ip_code, sku_type, print_lang,
					       COALESCE(grade_entity, ''), COALESCE(grade_score, 0), COALESCE(grade_label, ''),
					       pricing_mode, base_fmv_micro_usd
					FROM bd_skus WHERE id = ? AND is_delete = 0`, sid).
					Scan(&p.ID, &p.SKUCode, &p.IPCode, &p.SKUType, &p.PrintLang,
						&p.GradeEntity, &p.GradeScore, &p.GradeLabel, &p.PricingMode, &p.BaseFMVMicroUSD)
				if err == nil {
					skuProfiles[sid] = p
				}
			}
		}
	}

	// Serialize synchronous RunFetchBatch vs async core_oracle_quotes_pull per batchNo via MySQL GET_LOCK
	// so NATS publication during FetchBatch can never race or duplicate br_oracle_observations rows.
	lockConn, lockErr := s.db.Conn(ctx)
	if lockErr != nil {
		return BatchDTO{}, lockErr
	}
	defer func() { _ = lockConn.Close() }()
	batchLockName := "lp:orc:" + batchNo
	var gotLock sql.NullInt64
	if err := lockConn.QueryRowContext(ctx, `SELECT GET_LOCK(?, 5)`, batchLockName).Scan(&gotLock); err != nil {
		return BatchDTO{}, err
	}
	if gotLock.Valid && gotLock.Int64 == 1 {
		defer func() {
			relCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			_, _ = lockConn.ExecContext(relCtx, `DO RELEASE_LOCK(?)`, batchLockName)
		}()
	}

	// Insert initial RUNNING batch row
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO br_oracle_batches (
			id, batch_no, trigger_source, source_scope, status,
			requested_sku_count, observed_count, resolved_count, failed_sources_json,
			started_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, 'RUNNING', ?, 0, 0, JSON_OBJECT(), ?, 0, ?, ?, ?, ?)`,
		uint64(batchID), batchNo, trig, scope, len(skuProfiles), now, actor, actor, now, now); err != nil {
		return BatchDTO{}, err
	}

	var quotes []RawQuote
	failedSources := map[string]string{}

	if len(in.ReplayOverrides) > 0 && s.hub == nil {
		quotes = append(quotes, in.ReplayOverrides...)
	} else if len(itemsBySource) > 0 || len(in.ReplayOverrides) > 0 {
		if s.hub == nil {
			failedSources[scope] = ErrHubUnset.Error()
		} else {
			hubResp, err := s.hub.FetchBatch(ctx, FetchBatchRequest{
				BatchNo:         batchNo,
				SourceScope:     scope,
				ItemsBySource:   itemsBySource,
				ReplayOverrides: in.ReplayOverrides,
				PublishToNATS:   s.natsEnabled,
			})
			if err != nil {
				failedSources[scope] = err.Error()
			} else {
				quotes = hubResp.Quotes
				for k, v := range hubResp.FailedSources {
					failedSources[k] = v
				}
			}
		}
	}

	observedCount, resolvedCount, err := s.persistAndAdjudicateBatch(ctx, uint64(batchID), actor, skuProfiles, quotes, now)
	if err != nil {
		return BatchDTO{}, err
	}

	fin := s.clock().UTC().Truncate(time.Microsecond)
	status := "SUCCEEDED"
	if len(failedSources) > 0 {
		if observedCount == 0 && len(skuProfiles) > 0 {
			status = "FAILED"
		} else {
			status = "PARTIAL_FAILED"
		}
	}
	failBytes, _ := json.Marshal(failedSources)
	if _, err := s.db.ExecContext(ctx, `
		UPDATE br_oracle_batches
		SET status = ?, observed_count = ?, resolved_count = ?, failed_sources_json = ?,
		    finished_at = ?, update_by = ?, updated_at = ?
		WHERE id = ?`,
		status, observedCount, resolvedCount, string(failBytes), fin, actor, fin, uint64(batchID)); err != nil {
		return BatchDTO{}, err
	}

	return BatchDTO{
		ID:                batchID.String(),
		BatchNo:           batchNo,
		TriggerSource:     trig,
		SourceScope:       scope,
		Status:            status,
		RequestedSKUCount: len(skuProfiles),
		ObservedCount:     observedCount,
		ResolvedCount:     resolvedCount,
		FailedSources:     failedSources,
		StartedAt:         now.Format(time.RFC3339),
		FinishedAt:        fin.Format(time.RFC3339),
	}, nil
}

func (s *Service) persistAndAdjudicateBatch(
	ctx context.Context,
	batchID uint64,
	actor string,
	profiles map[uint64]SKUProfile,
	quotes []RawQuote,
	now time.Time,
) (observedCount int, resolvedCount int, err error) {
	bySKU := make(map[uint64][]RawQuote)
	for _, q := range quotes {
		sid, err := strconv.ParseUint(strings.TrimSpace(q.SKUID), 10, 64)
		if err != nil || sid == 0 {
			continue
		}
		bySKU[sid] = append(bySKU[sid], q)
	}

	skuIDs := make([]uint64, 0, len(bySKU))
	for sid := range bySKU {
		skuIDs = append(skuIDs, sid)
	}
	sort.Slice(skuIDs, func(i, j int) bool { return skuIDs[i] < skuIDs[j] })

	for _, sid := range skuIDs {
		prof, ok := profiles[sid]
		if !ok {
			continue
		}
		adj := AdjudicateSKU(prof, bySKU[sid], now)
		if adj.Resolved {
			resolvedCount++
		}
		for _, obs := range adj.Observations {
			obsID, err := s.idGen.NextID()
			if err != nil {
				return observedCount, resolvedCount, err
			}
			cur := strings.ToUpper(strings.TrimSpace(obs.Quote.QuoteCurrency))
			if len(cur) != 3 {
				cur = "USD"
			}
			fxMicro := obs.Quote.FXRateMicro
			if fxMicro <= 0 {
				fxMicro = 1_000_000
			}
			conf := strings.ToUpper(strings.TrimSpace(obs.Quote.ConfidenceTier))
			if conf != "HIGH" && conf != "MEDIUM" && conf != "LOW_MANUAL_ONLY" {
				conf = "HIGH"
			}
			evBytes, _ := json.Marshal(obs.Quote.RawEvidence)
			if len(evBytes) == 0 || string(evBytes) == "null" {
				evBytes = []byte("{}")
			}
			var gradeEnt, gradeLbl, condGrade any
			var gradeScore any
			if strings.TrimSpace(obs.Quote.GradeEntity) != "" {
				gradeEnt = strings.ToUpper(strings.TrimSpace(obs.Quote.GradeEntity))
			}
			if obs.Quote.GradeScore > 0 {
				gradeScore = obs.Quote.GradeScore
			}
			if strings.TrimSpace(obs.Quote.GradeLabel) != "" {
				gradeLbl = strings.TrimSpace(obs.Quote.GradeLabel)
			}
			if strings.TrimSpace(obs.Quote.ConditionGrade) != "" {
				condGrade = strings.ToUpper(strings.TrimSpace(obs.Quote.ConditionGrade))
			}
			inStockInt := 0
			if obs.Quote.InStock {
				inStockInt = 1
			}
			rawMinor := obs.Quote.RawPriceMinor
			if rawMinor < 0 {
				rawMinor = 0
			}
			normMicro := obs.Quote.NormalizedMicroUSD
			if normMicro < 0 {
				normMicro = 0
			}
			if _, err := s.db.ExecContext(ctx, `
				INSERT INTO br_oracle_observations (
					id, batch_id, sku_id, source_code, quote_currency, raw_price_minor, fx_rate_micro,
					normalized_micro_usd, grade_entity, grade_score, grade_label, condition_grade,
					listing_count, in_stock, confidence_tier, observed_at,
					adjudication_status, reject_reason, raw_evidence_json,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
				uint64(obsID), batchID, sid, normalizeSource(obs.Quote.SourceCode), cur, rawMinor, fxMicro,
				normMicro, gradeEnt, gradeScore, gradeLbl, condGrade,
				obs.Quote.ListingCount, inStockInt, conf, obs.ObservedAt.UTC().Truncate(time.Microsecond),
				obs.Status, obs.RejectReason, string(evBytes),
				actor, actor, now, now); err != nil {
				return observedCount, resolvedCount, err
			}
			observedCount++
		}
	}
	return observedCount, resolvedCount, nil
}

// IngestNATSQuoteBatch handles messages pulled from LUCKPLAY_ORACLE_QUOTES by core_oracle_quotes_pull.
// If RunFetchBatch already persisted observations for this batch_no + source_code synchronously, it acks idempotently.
func (s *Service) IngestNATSQuoteBatch(ctx context.Context, msg QuoteBatchMessage) error {
	batchNo := strings.TrimSpace(msg.BatchNo)
	src := normalizeSource(msg.SourceCode)
	if batchNo == "" || src == "" {
		return nil
	}

	// Acquire the exact same per-batch GET_LOCK as RunFetchBatch to guarantee zero race/duplication.
	lockConn, err := s.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = lockConn.Close() }()
	batchLockName := "lp:orc:" + batchNo
	var gotLock sql.NullInt64
	if err := lockConn.QueryRowContext(ctx, `SELECT GET_LOCK(?, 5)`, batchLockName).Scan(&gotLock); err != nil {
		return err
	}
	if !gotLock.Valid || gotLock.Int64 != 1 {
		return fmt.Errorf("oraclehub: batch %s lock busy, retry later", batchNo)
	}
	defer func() {
		relCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_, _ = lockConn.ExecContext(relCtx, `DO RELEASE_LOCK(?)`, batchLockName)
	}()

	var batchID uint64
	var batchStatus, batchCreateBy string
	err = s.db.QueryRowContext(ctx, `SELECT id, status, create_by FROM br_oracle_batches WHERE batch_no = ? AND is_delete = 0`, batchNo).
		Scan(&batchID, &batchStatus, &batchCreateBy)
	if errors.Is(err, sql.ErrNoRows) {
		// Create batch row for externally initiated NATS batches
		nid, err := s.idGen.NextID()
		if err != nil {
			return err
		}
		batchID = uint64(nid)
		now := s.clock().UTC().Truncate(time.Microsecond)
		if _, err := s.db.ExecContext(ctx, `
			INSERT IGNORE INTO br_oracle_batches (
				id, batch_no, trigger_source, source_scope, status,
				requested_sku_count, observed_count, resolved_count, failed_sources_json,
				started_at, finished_at, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 'SCHEDULE', ?, 'SUCCEEDED', ?, 0, 0, JSON_OBJECT(), ?, ?, 0, 'sys:nats_oracle', 'sys:nats_oracle', ?, ?)`,
			batchID, batchNo, src, len(msg.Quotes), now, now, now, now); err != nil {
			return err
		}
		if err := s.db.QueryRowContext(ctx, `SELECT id, status, create_by FROM br_oracle_batches WHERE batch_no = ? AND is_delete = 0`, batchNo).
			Scan(&batchID, &batchStatus, &batchCreateBy); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}

	// If RunFetchBatch already finalized this batch synchronously, ack idempotently without duplicating rows.
	if batchCreateBy != "sys:nats_oracle" && batchStatus != "RUNNING" {
		return nil
	}
	var existingCnt int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM br_oracle_observations
		WHERE batch_id = ? AND source_code = ? AND is_delete = 0`, batchID, src).Scan(&existingCnt); err != nil {
		return err
	}
	if existingCnt > 0 || len(msg.Quotes) == 0 {
		return nil // Already ingested synchronously or error-only notice
	}

	profiles := make(map[uint64]SKUProfile)
	for _, q := range msg.Quotes {
		sid, err := strconv.ParseUint(strings.TrimSpace(q.SKUID), 10, 64)
		if err != nil || sid == 0 {
			continue
		}
		if _, ok := profiles[sid]; ok {
			continue
		}
		var p SKUProfile
		err = s.db.QueryRowContext(ctx, `
			SELECT id, sku_code, ip_code, sku_type, print_lang,
			       COALESCE(grade_entity, ''), COALESCE(grade_score, 0), COALESCE(grade_label, ''),
			       pricing_mode, base_fmv_micro_usd
			FROM bd_skus WHERE id = ? AND is_delete = 0`, sid).
			Scan(&p.ID, &p.SKUCode, &p.IPCode, &p.SKUType, &p.PrintLang,
				&p.GradeEntity, &p.GradeScore, &p.GradeLabel, &p.PricingMode, &p.BaseFMVMicroUSD)
		if err == nil {
			profiles[sid] = p
		}
	}
	obsCnt, resCnt, err := s.persistAndAdjudicateBatch(ctx, batchID, "sys:nats_oracle", profiles, msg.Quotes, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
		UPDATE br_oracle_batches
		SET observed_count = observed_count + ?, resolved_count = resolved_count + ?, updated_at = ?
		WHERE id = ?`, obsCnt, resCnt, s.clock().UTC().Truncate(time.Microsecond), batchID)
	return err
}

func (s *Service) ListBatches(ctx context.Context, limit int) ([]BatchDTO, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, batch_no, trigger_source, source_scope, status,
		       requested_sku_count, observed_count, resolved_count, failed_sources_json,
		       started_at, finished_at
		FROM br_oracle_batches
		WHERE is_delete = 0
		ORDER BY started_at DESC, id DESC
		LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]BatchDTO, 0)
	for rows.Next() {
		var b BatchDTO
		var id uint64
		var failRaw []byte
		var started time.Time
		var finished sql.NullTime
		if err := rows.Scan(&id, &b.BatchNo, &b.TriggerSource, &b.SourceScope, &b.Status,
			&b.RequestedSKUCount, &b.ObservedCount, &b.ResolvedCount, &failRaw, &started, &finished); err != nil {
			return nil, err
		}
		b.ID = strconv.FormatUint(id, 10)
		b.StartedAt = started.UTC().Format(time.RFC3339)
		if finished.Valid {
			b.FinishedAt = finished.Time.UTC().Format(time.RFC3339)
		}
		b.FailedSources = map[string]string{}
		if len(failRaw) > 0 {
			_ = json.Unmarshal(failRaw, &b.FailedSources)
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *Service) ListObservations(ctx context.Context, batchIDStr, skuIDStr, sourceCode, status string, limit int) ([]ObservationDTO, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var conds []string
	var args []any
	conds = append(conds, "o.is_delete = 0")
	if v := strings.TrimSpace(batchIDStr); v != "" {
		if bid, err := strconv.ParseUint(v, 10, 64); err == nil {
			conds = append(conds, "o.batch_id = ?")
			args = append(args, bid)
		}
	}
	if v := strings.TrimSpace(skuIDStr); v != "" {
		if sid, err := strconv.ParseUint(v, 10, 64); err == nil {
			conds = append(conds, "o.sku_id = ?")
			args = append(args, sid)
		}
	}
	if src := normalizeSource(sourceCode); src != "" && src != "ALL" {
		conds = append(conds, "o.source_code = ?")
		args = append(args, src)
	}
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" && st != "ALL" {
		conds = append(conds, "o.adjudication_status = ?")
		args = append(args, st)
	}
	args = append(args, limit)

	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT o.id, o.batch_id, b.batch_no, o.sku_id, s.sku_code, s.display_name,
		       o.source_code, o.quote_currency, o.raw_price_minor, o.fx_rate_micro, o.normalized_micro_usd,
		       COALESCE(o.grade_entity, ''), COALESCE(o.grade_score, 0), COALESCE(o.grade_label, ''),
		       COALESCE(o.condition_grade, ''), o.listing_count, o.in_stock, o.confidence_tier,
		       o.observed_at, o.adjudication_status, o.reject_reason, o.raw_evidence_json
		FROM br_oracle_observations o
		JOIN br_oracle_batches b ON b.id = o.batch_id
		JOIN bd_skus s ON s.id = o.sku_id
		WHERE %s
		ORDER BY o.observed_at DESC, o.id DESC
		LIMIT ?`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]ObservationDTO, 0)
	for rows.Next() {
		var o ObservationDTO
		var id, bid, sid uint64
		var stockInt int
		var obsAt time.Time
		var evRaw []byte
		if err := rows.Scan(&id, &bid, &o.BatchNo, &sid, &o.SKUCode, &o.SKUName,
			&o.SourceCode, &o.QuoteCurrency, &o.RawPriceMinor, &o.FXRateMicro, &o.NormalizedMicroUSD,
			&o.GradeEntity, &o.GradeScore, &o.GradeLabel, &o.ConditionGrade,
			&o.ListingCount, &stockInt, &o.ConfidenceTier, &obsAt, &o.AdjudicationStatus, &o.RejectReason, &evRaw); err != nil {
			return nil, err
		}
		o.ID = strconv.FormatUint(id, 10)
		o.BatchID = strconv.FormatUint(bid, 10)
		o.SKUID = strconv.FormatUint(sid, 10)
		o.InStock = stockInt == 1
		o.ObservedAt = obsAt.UTC().Format(time.RFC3339)
		if len(evRaw) > 0 {
			_ = json.Unmarshal(evRaw, &o.RawEvidence)
		}
		out = append(out, o)
	}
	return out, rows.Err()
}
