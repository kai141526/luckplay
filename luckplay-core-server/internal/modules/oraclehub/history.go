package oraclehub

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	MaxHistoryRangeDays = 90
	DefaultHistoryDays  = 7
	MaxHistoryPageSize  = 50
	DefaultHistoryPage  = 10
)

type SKUHistoryQuery struct {
	Days       int    // 7 or 14 (used when From/To omitted)
	FromDate   string // YYYY-MM-DD (inclusive UTC)
	ToDate     string // YYYY-MM-DD (inclusive UTC)
	SourceCode string // Optional filter for paged logs table
	Page       int
	PageSize   int
}

type SKUHistorySummary struct {
	SKUID           string `json:"sku_id"`
	SKUCode         string `json:"sku_code"`
	SKUName         string `json:"sku_name"`
	IPCode          string `json:"ip_code"`
	SKUType         string `json:"sku_type"`
	PrintLang       string `json:"print_lang"`
	PricingMode     string `json:"pricing_mode"`
	DisabledGacha   bool   `json:"disabled_for_gacha"`
	BaseFMVMicroUSD int64  `json:"base_fmv_micro_usd"`
}

type SKUHistoryDailyPoint struct {
	Day              string           `json:"day"` // YYYY-MM-DD (UTC)
	ResolvedMicroUSD int64            `json:"resolved_micro_usd,omitempty"`
	ResolvedSource   string           `json:"resolved_source,omitempty"`
	BySource         map[string]int64 `json:"by_source"`
	ObservationCount int              `json:"observation_count"`
}

type SKUHistoryLogItem struct {
	ID                 string `json:"id"`
	BatchID            string `json:"batch_id"`
	BatchNo            string `json:"batch_no"`
	SourceCode         string `json:"source_code"`
	QuoteCurrency      string `json:"quote_currency"`
	RawPriceMinor      int64  `json:"raw_price_minor"`
	FXRateMicro        int64  `json:"fx_rate_micro"`
	NormalizedMicroUSD int64  `json:"normalized_micro_usd"`
	GradeEntity        string `json:"grade_entity,omitempty"`
	GradeScore         int    `json:"grade_score,omitempty"`
	GradeLabel         string `json:"grade_label,omitempty"`
	ConditionGrade     string `json:"condition_grade,omitempty"`
	ListingCount       int    `json:"listing_count"`
	InStock            bool   `json:"in_stock"`
	ConfidenceTier     string `json:"confidence_tier"`
	ObservedAt         string `json:"observed_at"`
	AdjudicationStatus string `json:"adjudication_status"`
	RejectReason       string `json:"reject_reason,omitempty"`
}

type SKUHistoryLogsPage struct {
	Items    []SKUHistoryLogItem `json:"items"`
	Total    int                 `json:"total"`
	Page     int                 `json:"page"`
	PageSize int                 `json:"page_size"`
}

type SKUPriceHistoryDTO struct {
	SKU         SKUHistorySummary      `json:"sku"`
	FromDate    string                 `json:"from_date"`
	ToDate      string                 `json:"to_date"`
	Days        int                    `json:"days"`
	Sources     []string               `json:"sources"`
	DailySeries []SKUHistoryDailyPoint `json:"daily_series"`
	Logs        SKUHistoryLogsPage     `json:"logs"`
}

type SKUOverviewMapping struct {
	ID          string `json:"id"`
	SourceCode  string `json:"source_code"`
	ExternalKey string `json:"external_key"`
	IsEnabled   bool   `json:"is_enabled"`
	UpdatedAt   string `json:"updated_at"`
}

type SKUOracleOverviewItem struct {
	SKUID                    string               `json:"sku_id"`
	SKUCode                  string               `json:"sku_code"`
	SKUName                  string               `json:"sku_name"`
	IPCode                   string               `json:"ip_code"`
	SKUType                  string               `json:"sku_type"`
	PrintLang                string               `json:"print_lang"`
	PricingMode              string               `json:"pricing_mode"`
	DisabledGacha            bool                 `json:"disabled_for_gacha"`
	BaseFMVMicroUSD          int64                `json:"base_fmv_micro_usd"`
	LatestRefMicroUSD        int64                `json:"latest_ref_micro_usd"`
	LatestSourceCode         string               `json:"latest_source_code,omitempty"`
	LatestAdjudicationStatus string               `json:"latest_adjudication_status,omitempty"`
	LatestRejectReason       string               `json:"latest_reject_reason,omitempty"`
	LatestObservedAt         string               `json:"latest_observed_at,omitempty"`
	DeltaBps                 int64                `json:"delta_bps"`
	HasDelta                 bool                 `json:"has_delta"`
	Mappings                 []SKUOverviewMapping `json:"mappings"`
}

func computeDeltaBps(baseMicro, refMicro int64) (int64, bool) {
	if baseMicro <= 0 || refMicro <= 0 {
		return 0, false
	}
	diff := big.NewInt(refMicro - baseMicro)
	num := new(big.Int).Mul(diff, big.NewInt(10_000))
	q := new(big.Int).Quo(num, big.NewInt(baseMicro))
	return q.Int64(), true
}

func resolveHistoryDateRange(q SKUHistoryQuery, now time.Time) (time.Time, time.Time, string, string, int, error) {
	nowDay := time.Date(now.UTC().Year(), now.UTC().Month(), now.UTC().Day(), 0, 0, 0, 0, time.UTC)
	fromStr := strings.TrimSpace(q.FromDate)
	toStr := strings.TrimSpace(q.ToDate)

	if fromStr != "" || toStr != "" {
		if fromStr == "" || toStr == "" {
			return time.Time{}, time.Time{}, "", "", 0, fmt.Errorf("%w: both from and to dates (YYYY-MM-DD) are required", ErrInvalidInput)
		}
		startDay, err1 := time.Parse("2006-01-02", fromStr)
		endDay, err2 := time.Parse("2006-01-02", toStr)
		if err1 != nil || err2 != nil {
			return time.Time{}, time.Time{}, "", "", 0, fmt.Errorf("%w: dates must use YYYY-MM-DD format", ErrInvalidInput)
		}
		if endDay.Before(startDay) {
			return time.Time{}, time.Time{}, "", "", 0, fmt.Errorf("%w: to date must be >= from date", ErrInvalidInput)
		}
		spanDays := int(endDay.Sub(startDay)/(24*time.Hour)) + 1
		if spanDays > MaxHistoryRangeDays {
			return time.Time{}, time.Time{}, "", "", 0, fmt.Errorf("%w: date range exceeds max %d days", ErrInvalidInput, MaxHistoryRangeDays)
		}
		return startDay.UTC(), endDay.UTC().Add(24 * time.Hour), startDay.Format("2006-01-02"), endDay.Format("2006-01-02"), spanDays, nil
	}

	days := q.Days
	if days <= 0 {
		days = DefaultHistoryDays
	}
	if days > MaxHistoryRangeDays {
		return time.Time{}, time.Time{}, "", "", 0, fmt.Errorf("%w: days exceeds max %d", ErrInvalidInput, MaxHistoryRangeDays)
	}
	startDay := nowDay.AddDate(0, 0, -(days - 1))
	endExclusive := nowDay.Add(24 * time.Hour)
	return startDay, endExclusive, startDay.Format("2006-01-02"), nowDay.Format("2006-01-02"), days, nil
}

// GetSKUPriceHistory returns daily aggregated multi-source price series (chart) + reverse-chronological
// paged capture logs for one SKU. Enforces <= 90 days range cap and strictly scans idx_br_oracle_obs_sku_time
// without transferring raw_evidence_json on chart aggregation.
func (s *Service) GetSKUPriceHistory(ctx context.Context, rawSKUID string, q SKUHistoryQuery) (SKUPriceHistoryDTO, error) {
	skuID, err := strconv.ParseUint(strings.TrimSpace(rawSKUID), 10, 64)
	if err != nil || skuID == 0 {
		return SKUPriceHistoryDTO{}, fmt.Errorf("%w: invalid sku_id", ErrInvalidInput)
	}

	now := s.clock().UTC()
	startUTC, endExclusiveUTC, fromStr, toStr, spanDays, err := resolveHistoryDateRange(q, now)
	if err != nil {
		return SKUPriceHistoryDTO{}, err
	}

	page := q.Page
	if page < 1 {
		page = 1
	}
	pageSize := q.PageSize
	if pageSize <= 0 {
		pageSize = DefaultHistoryPage
	}
	if pageSize > MaxHistoryPageSize {
		pageSize = MaxHistoryPageSize
	}
	srcFilter := normalizeSource(q.SourceCode)
	if srcFilter == "ALL" {
		srcFilter = ""
	}
	if srcFilter != "" && !isValidSource(srcFilter) {
		return SKUPriceHistoryDTO{}, fmt.Errorf("%w: invalid source_code", ErrInvalidInput)
	}

	var sku SKUHistorySummary
	var disabled uint8
	err = s.db.QueryRowContext(ctx, `
		SELECT sku_code, display_name, ip_code, sku_type, print_lang, pricing_mode, disabled_for_gacha, base_fmv_micro_usd
		FROM bd_skus
		WHERE id = ? AND is_delete = 0`, skuID).Scan(
		&sku.SKUCode, &sku.SKUName, &sku.IPCode, &sku.SKUType, &sku.PrintLang,
		&sku.PricingMode, &disabled, &sku.BaseFMVMicroUSD)
	if errors.Is(err, sql.ErrNoRows) {
		return SKUPriceHistoryDTO{}, ErrNotFound
	}
	if err != nil {
		return SKUPriceHistoryDTO{}, err
	}
	sku.SKUID = strconv.FormatUint(skuID, 10)
	sku.DisabledGacha = disabled == 1

	// Chart query: indexed (sku_id, observed_at) range scan omitting raw_evidence_json for low latency.
	// Ordered ASC so later observations on the same day naturally become that day's closing snapshot.
	rows, err := s.db.QueryContext(ctx, `
		SELECT source_code, normalized_micro_usd, adjudication_status, observed_at
		FROM br_oracle_observations
		WHERE sku_id = ? AND is_delete = 0 AND observed_at >= ? AND observed_at < ?
		ORDER BY observed_at ASC, id ASC`, skuID, startUTC, endExclusiveUTC)
	if err != nil {
		return SKUPriceHistoryDTO{}, err
	}
	defer func() { _ = rows.Close() }()

	dailyMap := make(map[string]*SKUHistoryDailyPoint)
	sourceSet := make(map[string]struct{})
	for rows.Next() {
		var src, status string
		var normMicro int64
		var obsAt time.Time
		if err := rows.Scan(&src, &normMicro, &status, &obsAt); err != nil {
			return SKUPriceHistoryDTO{}, err
		}
		dayKey := obsAt.UTC().Format("2006-01-02")
		pt, ok := dailyMap[dayKey]
		if !ok {
			pt = &SKUHistoryDailyPoint{
				Day:      dayKey,
				BySource: make(map[string]int64),
			}
			dailyMap[dayKey] = pt
		}
		pt.ObservationCount++
		if normMicro > 0 {
			pt.BySource[src] = normMicro
			sourceSet[src] = struct{}{}
			if status == StatusSelected || status == StatusIgnoredManual {
				pt.ResolvedMicroUSD = normMicro
				pt.ResolvedSource = src
			}
		}
	}
	if err := rows.Err(); err != nil {
		return SKUPriceHistoryDTO{}, err
	}

	sources := make([]string, 0, len(sourceSet))
	for src := range sourceSet {
		sources = append(sources, src)
	}
	sort.Strings(sources)

	dayKeys := make([]string, 0, len(dailyMap))
	for k := range dailyMap {
		dayKeys = append(dayKeys, k)
	}
	sort.Strings(dayKeys)
	series := make([]SKUHistoryDailyPoint, 0, len(dayKeys))
	for _, k := range dayKeys {
		series = append(series, *dailyMap[k])
	}

	// Reverse-chronological paged capture logs (uses same sku_id + observed_at index).
	var logConds []string
	var logArgs []any
	logConds = append(logConds, "o.sku_id = ?", "o.is_delete = 0", "o.observed_at >= ?", "o.observed_at < ?")
	logArgs = append(logArgs, skuID, startUTC, endExclusiveUTC)
	if srcFilter != "" {
		logConds = append(logConds, "o.source_code = ?")
		logArgs = append(logArgs, srcFilter)
	}
	whereClause := strings.Join(logConds, " AND ")

	var totalLogs int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM br_oracle_observations o WHERE `+whereClause, logArgs...).Scan(&totalLogs); err != nil {
		return SKUPriceHistoryDTO{}, err
	}

	offset := (page - 1) * pageSize
	pagedArgs := append(append([]any{}, logArgs...), pageSize, offset)
	lRows, err := s.db.QueryContext(ctx, `
		SELECT o.id, o.batch_id, b.batch_no, o.source_code, o.quote_currency,
		       o.raw_price_minor, o.fx_rate_micro, o.normalized_micro_usd,
		       COALESCE(o.grade_entity, ''), COALESCE(o.grade_score, 0), COALESCE(o.grade_label, ''),
		       COALESCE(o.condition_grade, ''), o.listing_count, o.in_stock, o.confidence_tier,
		       o.observed_at, o.adjudication_status, o.reject_reason
		FROM br_oracle_observations o
		INNER JOIN br_oracle_batches b ON b.id = o.batch_id
		WHERE `+whereClause+`
		ORDER BY o.observed_at DESC, o.id DESC
		LIMIT ? OFFSET ?`, pagedArgs...)
	if err != nil {
		return SKUPriceHistoryDTO{}, err
	}
	defer func() { _ = lRows.Close() }()

	logItems := make([]SKUHistoryLogItem, 0, pageSize)
	for lRows.Next() {
		var it SKUHistoryLogItem
		var id, bid uint64
		var inStockInt int
		var obsAt time.Time
		if err := lRows.Scan(&id, &bid, &it.BatchNo, &it.SourceCode, &it.QuoteCurrency,
			&it.RawPriceMinor, &it.FXRateMicro, &it.NormalizedMicroUSD,
			&it.GradeEntity, &it.GradeScore, &it.GradeLabel, &it.ConditionGrade,
			&it.ListingCount, &inStockInt, &it.ConfidenceTier, &obsAt,
			&it.AdjudicationStatus, &it.RejectReason); err != nil {
			return SKUPriceHistoryDTO{}, err
		}
		it.ID = strconv.FormatUint(id, 10)
		it.BatchID = strconv.FormatUint(bid, 10)
		it.InStock = inStockInt == 1
		it.ObservedAt = obsAt.UTC().Format(time.RFC3339)
		logItems = append(logItems, it)
	}
	if err := lRows.Err(); err != nil {
		return SKUPriceHistoryDTO{}, err
	}

	return SKUPriceHistoryDTO{
		SKU:         sku,
		FromDate:    fromStr,
		ToDate:      toStr,
		Days:        spanDays,
		Sources:     sources,
		DailySeries: series,
		Logs: SKUHistoryLogsPage{
			Items:    logItems,
			Total:    totalLogs,
			Page:     page,
			PageSize: pageSize,
		},
	}, nil
}

// ListSKUOracleOverview returns a unified per-SKU view combining source mappings, current FMV,
// latest adjudicated reference quote, and delta bps for the Admin External Quotes & Pricing page.
func (s *Service) ListSKUOracleOverview(ctx context.Context, sourceCode, query string, limit int) ([]SKUOracleOverviewItem, error) {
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
	if q := strings.TrimSpace(query); q != "" {
		like := "%" + q + "%"
		conds = append(conds, "(s.sku_code LIKE ? OR s.display_name LIKE ? OR m.external_key LIKE ?)")
		args = append(args, like, like, like)
	}
	args = append(args, limit*5)

	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT m.id, m.sku_id, s.sku_code, s.display_name, s.ip_code, s.sku_type, s.print_lang,
		       s.pricing_mode, s.disabled_for_gacha, s.base_fmv_micro_usd,
		       m.source_code, m.external_key, m.is_enabled, m.updated_at
		FROM br_oracle_sku_mappings m
		INNER JOIN bd_skus s ON s.id = m.sku_id
		WHERE %s
		ORDER BY m.updated_at DESC, m.id DESC
		LIMIT ?`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	bySKU := make(map[uint64]*SKUOracleOverviewItem)
	skuOrder := make([]uint64, 0)
	for rows.Next() {
		var mapID, skuID uint64
		var skuCode, skuName, ipCode, skuType, printLang, pricingMode, src, extKey string
		var disabled, enInt uint8
		var baseFMV int64
		var upd time.Time
		if err := rows.Scan(&mapID, &skuID, &skuCode, &skuName, &ipCode, &skuType, &printLang,
			&pricingMode, &disabled, &baseFMV, &src, &extKey, &enInt, &upd); err != nil {
			return nil, err
		}
		item, ok := bySKU[skuID]
		if !ok {
			if len(skuOrder) >= limit {
				continue
			}
			item = &SKUOracleOverviewItem{
				SKUID:           strconv.FormatUint(skuID, 10),
				SKUCode:         skuCode,
				SKUName:         skuName,
				IPCode:          ipCode,
				SKUType:         skuType,
				PrintLang:       printLang,
				PricingMode:     pricingMode,
				DisabledGacha:   disabled == 1,
				BaseFMVMicroUSD: baseFMV,
				Mappings:        make([]SKUOverviewMapping, 0, 2),
			}
			bySKU[skuID] = item
			skuOrder = append(skuOrder, skuID)
		}
		item.Mappings = append(item.Mappings, SKUOverviewMapping{
			ID:          strconv.FormatUint(mapID, 10),
			SourceCode:  src,
			ExternalKey: extKey,
			IsEnabled:   enInt == 1,
			UpdatedAt:   upd.UTC().Format(time.RFC3339),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(skuOrder) == 0 {
		return []SKUOracleOverviewItem{}, nil
	}

	// Single batch query to fetch the latest observation per SKU (preferring SELECTED/IGNORED_MANUAL).
	ph := make([]string, len(skuOrder))
	obsArgs := make([]any, len(skuOrder))
	for i, id := range skuOrder {
		ph[i] = "?"
		obsArgs[i] = id
	}
	since := s.clock().UTC().Add(-30 * 24 * time.Hour)
	obsArgs = append(obsArgs, since)

	oRows, err := s.db.QueryContext(ctx, `
		SELECT sku_id, source_code, normalized_micro_usd, adjudication_status, reject_reason, observed_at
		FROM br_oracle_observations
		WHERE sku_id IN (`+strings.Join(ph, ",")+`) AND is_delete = 0 AND observed_at >= ?
		ORDER BY sku_id ASC,
		         CASE WHEN adjudication_status IN ('SELECTED','IGNORED_MANUAL') THEN 0 ELSE 1 END ASC,
		         observed_at DESC, id DESC`, obsArgs...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = oRows.Close() }()

	seenLatest := make(map[uint64]bool, len(skuOrder))
	for oRows.Next() {
		var skuID uint64
		var src, status, rejectReason string
		var normMicro int64
		var obsAt time.Time
		if err := oRows.Scan(&skuID, &src, &normMicro, &status, &rejectReason, &obsAt); err != nil {
			return nil, err
		}
		if seenLatest[skuID] {
			continue
		}
		seenLatest[skuID] = true
		if item, ok := bySKU[skuID]; ok {
			item.LatestRefMicroUSD = normMicro
			item.LatestSourceCode = src
			item.LatestAdjudicationStatus = status
			item.LatestRejectReason = rejectReason
			item.LatestObservedAt = obsAt.UTC().Format(time.RFC3339)
			if dbps, has := computeDeltaBps(item.BaseFMVMicroUSD, normMicro); has {
				item.DeltaBps = dbps
				item.HasDelta = true
			}
		}
	}
	if err := oRows.Err(); err != nil {
		return nil, err
	}

	out := make([]SKUOracleOverviewItem, 0, len(skuOrder))
	for _, id := range skuOrder {
		out = append(out, *bySKU[id])
	}
	return out, nil
}
