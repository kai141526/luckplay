package oraclehub

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	CutoverModeAlertOnly     = "ALERT_ONLY"
	CutoverModeGuardHaltOnly = "GUARD_HALT_ONLY"
	CutoverModeFullAuto      = "FULL_AUTO"

	DefaultCutoverMode        = CutoverModeAlertOnly
	DefaultCutoverDeadbandBps = int64(300) // 3.00%
	MinCutoverDeadbandBps     = int64(100) // 1.00%
	MaxCutoverDeadbandBps     = int64(1000) // 10.00%

	cutoverPolicySiteCode  = "GLOBAL"
	cutoverPolicySwitchKey = "ORACLE_CUTOVER_POLICY"

	oracleWindowLookback = 72 * time.Hour
	oraclePriceValidTTL  = 72 * time.Hour
)

// PackCutoverPort abstracts pack emergency-halt and Strategy A rebalancing so oraclehub stays decoupled.
type PackCutoverPort interface {
	EmergencyHaltPackBySystem(ctx context.Context, packID idgen.ID, reason, actor string, nowUTC time.Time) (bool, error)
	StrategyACutoverPack(
		ctx context.Context,
		packID idgen.ID,
		actor string,
		nowUTC time.Time,
		nextPoolVersionID func() (idgen.ID, error),
		nextItemID func() (idgen.ID, error),
	) (packstudio.StrategyACutoverOutcome, error)
}

// CutoverPolicyDTO describes the operator-controlled 3-tier Strategy A execution safety mode.
type CutoverPolicyDTO struct {
	Mode          string `json:"mode"`         // ALERT_ONLY | GUARD_HALT_ONLY | FULL_AUTO
	DeadbandBps   int64  `json:"deadband_bps"` // 100..1000 (default 300 = 3%)
	ConfigVersion int64  `json:"config_version"`
	UpdatedBy     string `json:"updated_by,omitempty"`
	UpdatedAt     string `json:"updated_at,omitempty"`
}

type UpdateCutoverPolicyInput struct {
	Mode        string `json:"mode"`
	DeadbandBps int64  `json:"deadband_bps"`
}

// CutoverSummaryDTO captures audit metrics produced by one RunStrategyACutover execution.
type CutoverSummaryDTO struct {
	Mode                string `json:"mode"`
	DeadbandBps         int64  `json:"deadband_bps"`
	EvaluatedSKUs       int    `json:"evaluated_skus"`
	CrashAlerts         int    `json:"crash_alerts"`
	SurgeAlerts         int    `json:"surge_alerts"`
	SKUsDisabled        int    `json:"skus_disabled"`
	PacksHalted         int    `json:"packs_halted"`
	FMVUpdatedSKUs      int    `json:"fmv_updated_skus"`
	DeadbandSkippedSKUs int    `json:"deadband_skipped_skus"`
	NormalPendingSKUs   int    `json:"normal_pending_skus"`
	PacksRebalanced     int    `json:"packs_rebalanced"`
	PacksUnsolvableHeld int    `json:"packs_unsolvable_held"`
}

func (s *Service) SetPackCutover(p PackCutoverPort) {
	s.packCutover = p
}

func isValidCutoverMode(m string) bool {
	return m == CutoverModeAlertOnly || m == CutoverModeGuardHaltOnly || m == CutoverModeFullAuto
}

func parseCutoverReasonCode(raw string) (string, int64) {
	parts := strings.SplitN(strings.TrimSpace(raw), ":", 2)
	mode := strings.ToUpper(strings.TrimSpace(parts[0]))
	if !isValidCutoverMode(mode) {
		mode = DefaultCutoverMode
	}
	deadband := DefaultCutoverDeadbandBps
	if len(parts) == 2 {
		if v, err := strconv.ParseInt(strings.TrimSpace(parts[1]), 10, 64); err == nil && v >= MinCutoverDeadbandBps && v <= MaxCutoverDeadbandBps {
			deadband = v
		}
	}
	return mode, deadband
}

// GetCutoverPolicy reads the active 3-tier Strategy A cutover mode (defaults safely to ALERT_ONLY + 300 bps).
func (s *Service) GetCutoverPolicy(ctx context.Context) (CutoverPolicyDTO, error) {
	var reasonCode, updBy string
	var cfgVer int64
	var updAt time.Time
	err := s.db.QueryRowContext(ctx, `
		SELECT reason_code, config_version, update_by, updated_at
		FROM sys_kill_switches
		WHERE site_code = ? AND switch_key = ? AND is_delete = 0`,
		cutoverPolicySiteCode, cutoverPolicySwitchKey).Scan(&reasonCode, &cfgVer, &updBy, &updAt)
	if errors.Is(err, sql.ErrNoRows) {
		return CutoverPolicyDTO{
			Mode:          DefaultCutoverMode,
			DeadbandBps:   DefaultCutoverDeadbandBps,
			ConfigVersion: 0,
		}, nil
	}
	if err != nil {
		return CutoverPolicyDTO{}, err
	}
	mode, deadband := parseCutoverReasonCode(reasonCode)
	return CutoverPolicyDTO{
		Mode:          mode,
		DeadbandBps:   deadband,
		ConfigVersion: cfgVer,
		UpdatedBy:     updBy,
		UpdatedAt:     updAt.UTC().Format(time.RFC3339),
	}, nil
}

// UpdateCutoverPolicy persists the operator-selected 3-tier safety mode & deadband without schema migration.
func (s *Service) UpdateCutoverPolicy(ctx context.Context, actor string, in UpdateCutoverPolicyInput) (CutoverPolicyDTO, error) {
	mode := strings.ToUpper(strings.TrimSpace(in.Mode))
	if !isValidCutoverMode(mode) {
		return CutoverPolicyDTO{}, fmt.Errorf("%w: mode must be ALERT_ONLY, GUARD_HALT_ONLY, or FULL_AUTO", ErrInvalidInput)
	}
	deadband := in.DeadbandBps
	if deadband == 0 {
		deadband = DefaultCutoverDeadbandBps
	}
	if deadband < MinCutoverDeadbandBps || deadband > MaxCutoverDeadbandBps {
		return CutoverPolicyDTO{}, fmt.Errorf("%w: deadband_bps must be between %d and %d", ErrInvalidInput, MinCutoverDeadbandBps, MaxCutoverDeadbandBps)
	}
	if strings.TrimSpace(actor) == "" {
		actor = "sys:oraclehub"
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	encoded := fmt.Sprintf("%s:%d", mode, deadband)

	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO sys_kill_switches (
			site_code, switch_key, is_tripped, reason_code, config_version,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 0, ?, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			is_tripped = 0,
			reason_code = VALUES(reason_code),
			config_version = config_version + 1,
			is_delete = 0,
			update_by = VALUES(update_by),
			updated_at = VALUES(updated_at)`,
		cutoverPolicySiteCode, cutoverPolicySwitchKey, encoded, actor, actor, now, now); err != nil {
		return CutoverPolicyDTO{}, err
	}
	return s.GetCutoverPolicy(ctx)
}

type skuOracleWindow struct {
	SKUID            uint64
	SKUCode          string
	OwnerSiteCode    string
	PricingMode      string
	BaseFMVMicroUSD  int64
	DisabledGacha    bool
	IsFutures        bool
	NewMicroUSD      int64
	Peak3dMicroUSD   int64
	Trough3dMicro    int64
	LatestSource     string
	LatestObservedAt time.Time
}

func (s *Service) loadSKUOracleWindows(ctx context.Context, now time.Time) ([]skuOracleWindow, error) {
	since := now.Add(-oracleWindowLookback)
	// Query loads adjudicated winners (SELECTED for ORACLE_SYNC + IGNORED_MANUAL for MANUAL_APPROVED so C-05
	// crash risk is ALWAYS evaluated). Baseline FMV falls back to MAX(approved_fmv_micro_usd) from active
	// bd_sku_site_prices when bd_skus.base_fmv_micro_usd == 0 so site-approved SKUs never bypass C-05/Strategy A.
	rows, err := s.db.QueryContext(ctx, `
		SELECT o.sku_id, s.sku_code, s.owner_site_code, s.pricing_mode,
		       COALESCE(
		         NULLIF(s.base_fmv_micro_usd, 0),
		         (SELECT MAX(p.approved_fmv_micro_usd) FROM bd_sku_site_prices p
		          WHERE p.sku_id = s.id AND p.pricing_status = 'APPROVED' AND p.is_delete = 0),
		         0
		       ) AS effective_base_fmv_micro_usd,
		       s.disabled_for_gacha,
		       o.source_code, o.normalized_micro_usd, o.observed_at, o.id
		FROM br_oracle_observations o
		INNER JOIN bd_skus s ON s.id = o.sku_id
		WHERE o.is_delete = 0
		  AND s.is_delete = 0
		  AND s.sku_type IN ('RAW_CARD', 'GRADED_CARD')
		  AND o.adjudication_status IN ('SELECTED', 'IGNORED_MANUAL')
		  AND o.normalized_micro_usd > 0
		  AND o.observed_at >= ?
		  AND o.observed_at <= ?
		ORDER BY o.sku_id ASC, o.observed_at DESC, o.id DESC`,
		since, now.Add(1*time.Minute))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	bySKU := make(map[uint64]*skuOracleWindow)
	order := make([]uint64, 0)
	for rows.Next() {
		var skuID, obsID uint64
		var skuCode, ownerSite, pricingMode, src string
		var baseFMV, normMicro int64
		var disabled uint8
		var obsAt time.Time
		if err := rows.Scan(&skuID, &skuCode, &ownerSite, &pricingMode, &baseFMV, &disabled, &src, &normMicro, &obsAt, &obsID); err != nil {
			return nil, err
		}
		if baseFMV <= 0 {
			continue
		}
		w, ok := bySKU[skuID]
		if !ok {
			w = &skuOracleWindow{
				SKUID:            skuID,
				SKUCode:          skuCode,
				OwnerSiteCode:    ownerSite,
				PricingMode:      pricingMode,
				BaseFMVMicroUSD:  baseFMV,
				DisabledGacha:    disabled == 1,
				NewMicroUSD:      normMicro, // First row per SKU is newest (ORDER BY observed_at DESC, id DESC)
				Peak3dMicroUSD:   normMicro,
				Trough3dMicro:    normMicro,
				LatestSource:     src,
				LatestObservedAt: obsAt.UTC(),
			}
			bySKU[skuID] = w
			order = append(order, skuID)
		} else {
			if normMicro > w.Peak3dMicroUSD {
				w.Peak3dMicroUSD = normMicro
			}
			if normMicro < w.Trough3dMicro {
				w.Trough3dMicro = normMicro
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(order) == 0 {
		return nil, nil
	}

	// Mark SKUs that currently have active PREORDER_QUOTA supply (for Priority 2 futures surge halt).
	ph := make([]string, len(order))
	args := make([]any, len(order))
	for i, id := range order {
		ph[i] = "?"
		args[i] = id
	}
	fRows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT sku_id
		FROM br_inv_sku_supply_state
		WHERE is_delete = 0 AND selected_source = 'PREORDER_QUOTA' AND sku_id IN (`+strings.Join(ph, ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	for fRows.Next() {
		var sid uint64
		if err := fRows.Scan(&sid); err == nil {
			if w, ok := bySKU[sid]; ok {
				w.IsFutures = true
			}
		}
	}
	_ = fRows.Close()

	// Also check active pool version items with PREORDER_QUOTA in case a live pack holds futures supply.
	pRows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT i.sku_id
		FROM bd_pool_version_items i
		INNER JOIN bd_pool_versions v ON v.id = i.pool_version_id AND v.status = 'ACTIVE' AND v.is_delete = 0
		WHERE i.is_delete = 0 AND i.supply_source = 'PREORDER_QUOTA' AND i.sku_id IN (`+strings.Join(ph, ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	for pRows.Next() {
		var sid uint64
		if err := pRows.Scan(&sid); err == nil {
			if w, ok := bySKU[sid]; ok {
				w.IsFutures = true
			}
		}
	}
	_ = pRows.Close()

	sort.Slice(order, func(i, j int) bool { return order[i] < order[j] })
	out := make([]skuOracleWindow, 0, len(order))
	for _, id := range order {
		out = append(out, *bySKU[id])
	}
	return out, nil
}

func exceedsDeadband(prevMicro, newMicro, deadbandBps int64) bool {
	if prevMicro <= 0 || newMicro <= 0 {
		return false
	}
	diff := newMicro - prevMicro
	if diff < 0 {
		diff = -diff
	}
	// Pure *big.Int: |new - prev| * 10000 >= deadbandBps * prev
	lhs := new(big.Int).Mul(big.NewInt(diff), big.NewInt(10_000))
	rhs := new(big.Int).Mul(big.NewInt(deadbandBps), big.NewInt(prevMicro))
	return lhs.Cmp(rhs) >= 0
}

func (s *Service) writeRiskAlert(
	ctx context.Context,
	siteCode, category, severity, refType, refID string,
	detail map[string]any,
	actor string,
	now time.Time,
) error {
	if s.alertEmitter != nil {
		s.alertEmitter(ctx, siteCode, category, severity, refType, refID, detail, actor)
		return nil
	}
	aid, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" {
		sc = "GLOBAL"
	}
	sev := strings.ToUpper(strings.TrimSpace(severity))
	if sev != "INFO" && sev != "WARN" && sev != "CRITICAL" {
		sev = "WARN"
	}
	detBytes, err := json.Marshal(detail)
	if err != nil || len(detBytes) == 0 {
		detBytes = []byte("{}")
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO sys_risk_alerts (
			id, site_code, category, severity, ref_type, ref_id, detail_json, status,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', 0, ?, ?, ?, ?)`,
		uint64(aid), sc, category, sev, refType, refID, string(detBytes), actor, actor, now, now)
	return err
}

func (s *Service) listPublishedPacksReferencingSKU(ctx context.Context, skuID uint64, futuresOnly bool) ([]idgen.ID, error) {
	extra := ""
	if futuresOnly {
		extra = " AND i.supply_source = 'PREORDER_QUOTA'"
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT p.id
		FROM bd_packs p
		INNER JOIN bd_pool_versions v ON v.id = p.active_pool_version_id AND v.status = 'ACTIVE' AND v.is_delete = 0
		INNER JOIN bd_pool_version_items i ON i.pool_version_id = v.id AND i.is_delete = 0
		WHERE p.is_delete = 0 AND p.status = 'PUBLISHED' AND i.sku_id = ?`+extra+`
		ORDER BY p.id ASC`, skuID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var ids []idgen.ID
	for rows.Next() {
		var pid uint64
		if err := rows.Scan(&pid); err != nil {
			return nil, err
		}
		ids = append(ids, idgen.ID(pid))
	}
	return ids, rows.Err()
}

func (s *Service) disableSKUForGacha(ctx context.Context, skuID uint64, actor string, now time.Time) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		UPDATE bd_skus
		SET disabled_for_gacha = 1, revision = revision + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0 AND disabled_for_gacha = 0`, actor, now, skuID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// updateSKUOracleFMVLayer3Tx atomically updates bd_skus.base_fmv_micro_usd and every active site's
// bd_sku_site_prices using live FX rates (pure *big.Int, zero float) in strict T0-1 Layer 3 order.
func (s *Service) updateSKUOracleFMVLayer3Tx(ctx context.Context, skuID uint64, newMicroUSD int64, actor string, now time.Time) error {
	if newMicroUSD <= 0 {
		return ErrInvalidInput
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock Layer 3.1: bd_skus(id)
	var pricingMode string
	var disabled uint8
	if err := tx.QueryRowContext(ctx, `
		SELECT pricing_mode, disabled_for_gacha
		FROM bd_skus WHERE id = ? AND is_delete = 0 FOR UPDATE`, skuID).Scan(&pricingMode, &disabled); err != nil {
		return err
	}
	if !strings.EqualFold(pricingMode, "ORACLE_SYNC") || disabled == 1 {
		return nil
	}

	// Lock Layer 3.2: bd_sku_site_prices(sku_id, site_code ASC) ONLY (FOR UPDATE OF p avoids X-locking cnf_sites)
	// and restrict to enabled sites so disabled sites without FX rates never abort active cutovers.
	rows, err := tx.QueryContext(ctx, `
		SELECT p.site_code, s.currency, s.display_decimals
		FROM bd_sku_site_prices p
		INNER JOIN cnf_sites s ON s.site_code = p.site_code AND s.is_delete = 0 AND s.is_enabled = 1
		WHERE p.sku_id = ? AND p.is_delete = 0
		ORDER BY p.site_code ASC FOR UPDATE OF p`, skuID)
	if err != nil {
		return err
	}
	type siteRow struct {
		siteCode string
		currency string
		decimals uint8
	}
	var sites []siteRow
	for rows.Next() {
		var sr siteRow
		if err := rows.Scan(&sr.siteCode, &sr.currency, &sr.decimals); err != nil {
			_ = rows.Close()
			return err
		}
		sites = append(sites, sr)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	_ = rows.Close()

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_skus
		SET base_fmv_micro_usd = ?, revision = revision + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0 AND pricing_mode = 'ORACLE_SYNC'`,
		newMicroUSD, actor, now, skuID); err != nil {
		return err
	}

	validUntil := now.Add(oraclePriceValidTTL)
	for _, sr := range sites {
		var sellRateMicro int64 = 1_000_000
		if !strings.EqualFold(sr.currency, "USD") {
			err := tx.QueryRowContext(ctx, `
				SELECT sell_rate_micro
				FROM cnf_fx_rate_versions
				WHERE site_code = ? AND is_delete = 0 AND effective_at <= ?
				ORDER BY effective_at DESC, version DESC LIMIT 1 FOR SHARE`, sr.siteCode, now).Scan(&sellRateMicro)
			if err != nil {
				return fmt.Errorf("oraclehub: missing active FX rate for site %s: %w", sr.siteCode, err)
			}
		}
		localMinor, err := packstudio.ConvertMicroUSDToMinor(uint64(newMicroUSD), sr.currency, sr.decimals, sellRateMicro, true)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_sku_site_prices
			SET approved_fmv_minor = ?, approved_fmv_micro_usd = ?, pricing_status = 'APPROVED',
			    valid_until = ?, valuation_version = valuation_version + 1, update_by = ?, updated_at = ?
			WHERE sku_id = ? AND site_code = ? AND is_delete = 0`,
			uint64(localMinor), uint64(newMicroUSD), validUntil, actor, now, skuID, sr.siteCode); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// RunStrategyACutover executes the S8.2 nightly Strategy A evaluation & cutover job governed by the
// operator's 3-tier safety mode (ALERT_ONLY default / GUARD_HALT_ONLY / FULL_AUTO).
//
// Top-0 Invariants:
//   - C-05: Even MANUAL_APPROVED SKUs undergo Priority 1 crash detection & alert/halt (never silently skipped).
//   - T0-2: Zero floating-point operations (pure *big.Int cross-multiplication).
//   - T0-5: Emergency halts revoke all 30s SUPERSEDED grace windows; DISABLED_RISK packs are NEVER auto-revived.
//   - T0-5: Full Strategy A re-proves 1e8 weights & >= 5.5% multi-site net margin; unsolvable pools hold & alert.
//   - Never mutates br_vault_items.
func (s *Service) RunStrategyACutover(ctx context.Context, triggerSource, actor string) (CutoverSummaryDTO, error) {
	if strings.TrimSpace(actor) == "" {
		actor = "sys:oracle_cutover"
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	policy, err := s.GetCutoverPolicy(ctx)
	if err != nil {
		return CutoverSummaryDTO{}, err
	}
	summary := CutoverSummaryDTO{
		Mode:        policy.Mode,
		DeadbandBps: policy.DeadbandBps,
	}

	windows, err := s.loadSKUOracleWindows(ctx, now)
	if err != nil {
		return summary, err
	}
	summary.EvaluatedSKUs = len(windows)
	if len(windows) == 0 {
		return summary, nil
	}

	haltedPackSet := make(map[idgen.ID]bool)
	rebalancePackSet := make(map[idgen.ID]bool)

	for _, w := range windows {
		// Guard against stale quotes (> MaxQuoteAge / 48h) re-triggering nightly cutover or duplicate alerts
		if !w.LatestObservedAt.IsZero() && now.Sub(w.LatestObservedAt) > MaxQuoteAge {
			continue
		}
		// C-05 CRITICAL: Always pass OracleImmune=false into EvaluateOraclePriceBand so MANUAL_APPROVED SKUs
		// still trigger Priority 1 crash-stop and Priority 2 surge-hold monitoring; manual-lock protection
		// is enforced strictly below on Priority 3 (FMV overwrite immunity).
		dec, evalErr := margin.EvaluateOraclePriceBand(margin.OraclePriceTick{
			SKUId:            int64(w.SKUID),
			IsFutures:        w.IsFutures,
			OracleImmune:     false,
			ConfidenceTier:   "HIGH",
			PrevMicroUSD:     w.BaseFMVMicroUSD,
			Peak3dMicroUSD:   w.Peak3dMicroUSD,
			Trough3dMicroUSD: w.Trough3dMicro,
			NewMicroUSD:      w.NewMicroUSD,
		})
		if evalErr != nil {
			continue
		}

		switch dec.Band {
		case margin.BandCrashStopDisable:
			summary.CrashAlerts++
			_ = s.writeRiskAlert(ctx, w.OwnerSiteCode, "ORACLE_CRASH_STOP", "CRITICAL", "SKU", strconv.FormatUint(w.SKUID, 10), map[string]any{
				"sku_id":          strconv.FormatUint(w.SKUID, 10),
				"sku_code":        w.SKUCode,
				"pricing_mode":    w.PricingMode,
				"mode":            policy.Mode,
				"trigger_source":  triggerSource,
				"prev_micro_usd":  w.BaseFMVMicroUSD,
				"peak_3d_usd":     w.Peak3dMicroUSD,
				"new_micro_usd":   w.NewMicroUSD,
				"latest_source":   w.LatestSource,
				"auto_halted":     policy.Mode != CutoverModeAlertOnly,
				"c05_manual_lock": strings.EqualFold(w.PricingMode, "MANUAL_APPROVED"),
			}, actor, now)

			if policy.Mode == CutoverModeGuardHaltOnly || policy.Mode == CutoverModeFullAuto {
				changed, err := s.disableSKUForGacha(ctx, w.SKUID, actor, now)
				if err != nil {
					return summary, err
				}
				if changed {
					summary.SKUsDisabled++
				}
				if s.packCutover != nil {
					packIDs, err := s.listPublishedPacksReferencingSKU(ctx, w.SKUID, false)
					if err != nil {
						return summary, err
					}
					reason := fmt.Sprintf("ORACLE_CRASH_STOP:%s(prev=%d,new=%d)", w.SKUCode, w.BaseFMVMicroUSD, w.NewMicroUSD)
					for _, pid := range packIDs {
						if haltedPackSet[pid] {
							continue
						}
						halted, err := s.packCutover.EmergencyHaltPackBySystem(ctx, pid, reason, actor, now)
						if err != nil {
							return summary, err
						}
						if halted {
							haltedPackSet[pid] = true
							summary.PacksHalted++
						}
					}
				}
			}

		case margin.BandSurgeHoldManual:
			summary.SurgeAlerts++
			sev := "WARN"
			if w.IsFutures {
				sev = "CRITICAL"
			}
			_ = s.writeRiskAlert(ctx, w.OwnerSiteCode, "ORACLE_SURGE_HOLD", sev, "SKU", strconv.FormatUint(w.SKUID, 10), map[string]any{
				"sku_id":         strconv.FormatUint(w.SKUID, 10),
				"sku_code":       w.SKUCode,
				"pricing_mode":   w.PricingMode,
				"is_futures":     w.IsFutures,
				"mode":           policy.Mode,
				"trigger_source": triggerSource,
				"prev_micro_usd": w.BaseFMVMicroUSD,
				"trough_3d_usd":  w.Trough3dMicro,
				"new_micro_usd":  w.NewMicroUSD,
				"latest_source":  w.LatestSource,
				"auto_halted":    w.IsFutures && policy.Mode != CutoverModeAlertOnly,
			}, actor, now)

			// Priority 2: futures SKUs MUST also emergency-halt referencing PREORDER_QUOTA pools (T0-5)
			if w.IsFutures && (policy.Mode == CutoverModeGuardHaltOnly || policy.Mode == CutoverModeFullAuto) {
				changed, err := s.disableSKUForGacha(ctx, w.SKUID, actor, now)
				if err != nil {
					return summary, err
				}
				if changed {
					summary.SKUsDisabled++
				}
				if s.packCutover != nil {
					packIDs, err := s.listPublishedPacksReferencingSKU(ctx, w.SKUID, true)
					if err != nil {
						return summary, err
					}
					reason := fmt.Sprintf("ORACLE_FUTURES_SURGE_STOP:%s(prev=%d,new=%d)", w.SKUCode, w.BaseFMVMicroUSD, w.NewMicroUSD)
					for _, pid := range packIDs {
						if haltedPackSet[pid] {
							continue
						}
						halted, err := s.packCutover.EmergencyHaltPackBySystem(ctx, pid, reason, actor, now)
						if err != nil {
							return summary, err
						}
						if halted {
							haltedPackSet[pid] = true
							summary.PacksHalted++
						}
					}
				}
			}

		case margin.BandNormalNightlyRoll:
			// MANUAL_APPROVED SKUs are strictly immune to normal automatic FMV overwrites
			if strings.EqualFold(w.PricingMode, "MANUAL_APPROVED") || w.DisabledGacha {
				continue
			}
			if !exceedsDeadband(w.BaseFMVMicroUSD, w.NewMicroUSD, policy.DeadbandBps) {
				summary.DeadbandSkippedSKUs++
				continue
			}
			if policy.Mode != CutoverModeFullAuto {
				summary.NormalPendingSKUs++
				continue
			}
			if err := s.updateSKUOracleFMVLayer3Tx(ctx, w.SKUID, w.NewMicroUSD, actor, now); err != nil {
				return summary, err
			}
			summary.FMVUpdatedSKUs++
			packIDs, err := s.listPublishedPacksReferencingSKU(ctx, w.SKUID, false)
			if err != nil {
				return summary, err
			}
			for _, pid := range packIDs {
				if !haltedPackSet[pid] {
					rebalancePackSet[pid] = true
				}
			}
		}
	}

	if policy.Mode == CutoverModeFullAuto && s.packCutover != nil && len(rebalancePackSet) > 0 {
		packIDs := make([]idgen.ID, 0, len(rebalancePackSet))
		for pid := range rebalancePackSet {
			packIDs = append(packIDs, pid)
		}
		sort.Slice(packIDs, func(i, j int) bool { return packIDs[i] < packIDs[j] })

		for _, pid := range packIDs {
			outcome, err := s.packCutover.StrategyACutoverPack(
				ctx,
				pid,
				actor,
				now,
				s.idGen.NextID,
				s.idGen.NextID,
			)
			if err != nil {
				return summary, err
			}
			if outcome.PublishedVersionNo > 0 {
				summary.PacksRebalanced++
			} else if outcome.UnsolvableAlert != nil {
				summary.PacksUnsolvableHeld++
				_ = s.writeRiskAlert(ctx, "GLOBAL", outcome.UnsolvableAlert.Category, outcome.UnsolvableAlert.Severity, "PACK", pid.String(), map[string]any{
					"pack_id":        pid.String(),
					"trigger_source": triggerSource,
					"reason":         outcome.UnsolvableAlert.Reason,
				}, actor, now)
			}
		}
	}

	return summary, nil
}
