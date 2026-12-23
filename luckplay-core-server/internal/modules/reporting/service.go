package reporting

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
)

const MaxDateRangeDays = 366

type Service struct {
	db    *sql.DB
	clock func() time.Time
}

func NewService(db *sql.DB, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:    db,
		clock: clock,
	}
}

type siteMeta struct {
	SiteCode        string
	Currency        string
	DisplaySymbol   string
	DisplayDecimals uint8
	IANATimezone    string
}

func (s *Service) loadSiteMeta(ctx context.Context, siteCode string) (siteMeta, error) {
	var m siteMeta
	err := s.db.QueryRowContext(ctx, `
		SELECT site_code, currency, display_symbol, display_decimals, iana_timezone
		FROM cnf_sites
		WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(
		&m.SiteCode, &m.Currency, &m.DisplaySymbol, &m.DisplayDecimals, &m.IANATimezone,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return siteMeta{}, ErrSiteNotFound
		}
		return siteMeta{}, err
	}
	return m, nil
}

// resolveWindow computes exact UTC half-open [startUTC, endUTC) bounds from YYYY-MM-DD local dates and whole-hour tz_offset_minutes.
func (s *Service) resolveWindow(meta siteMeta, q OverviewQuery) (fromStr, toStr string, tzOffsetMin int, startUTC, endUTC time.Time, err error) {
	nowUTC := s.clock().UTC()
	if q.TZOffsetMinutes != nil {
		tzOffsetMin = *q.TZOffsetMinutes
	} else {
		tzOffsetMin = defaultOffsetMinutesForIANA(meta.IANATimezone, nowUTC)
	}
	if tzOffsetMin < -720 || tzOffsetMin > 840 || tzOffsetMin%60 != 0 {
		return "", "", 0, time.Time{}, time.Time{}, fmt.Errorf("%w: tz_offset_minutes must be whole-hour between -720 and 840", ErrInvalidInput)
	}

	loc := time.FixedZone("REQ_TZ", tzOffsetMin*60)
	nowLocal := nowUTC.In(loc)

	fromStr = strings.TrimSpace(q.FromDate)
	toStr = strings.TrimSpace(q.ToDate)
	if toStr == "" {
		toStr = nowLocal.Format("2006-01-02")
	}
	if fromStr == "" {
		fromStr = nowLocal.AddDate(0, 0, -6).Format("2006-01-02")
	}

	fromDay, err := time.ParseInLocation("2006-01-02", fromStr, loc)
	if err != nil {
		return "", "", 0, time.Time{}, time.Time{}, fmt.Errorf("%w: invalid from_date (expected YYYY-MM-DD)", ErrInvalidInput)
	}
	toDay, err := time.ParseInLocation("2006-01-02", toStr, loc)
	if err != nil {
		return "", "", 0, time.Time{}, time.Time{}, fmt.Errorf("%w: invalid to_date (expected YYYY-MM-DD)", ErrInvalidInput)
	}
	if toDay.Before(fromDay) {
		return "", "", 0, time.Time{}, time.Time{}, fmt.Errorf("%w: to_date cannot be before from_date", ErrInvalidInput)
	}
	days := int(toDay.Sub(fromDay)/(24*time.Hour)) + 1
	if days > MaxDateRangeDays {
		return "", "", 0, time.Time{}, time.Time{}, fmt.Errorf("%w: date range exceeds %d days", ErrInvalidInput, MaxDateRangeDays)
	}

	startUTC = fromDay.UTC()
	endUTC = toDay.AddDate(0, 0, 1).UTC()
	return fromStr, toStr, tzOffsetMin, startUTC, endUTC, nil
}

func defaultOffsetMinutesForIANA(iana string, refUTC time.Time) int {
	if loc, err := time.LoadLocation(strings.TrimSpace(iana)); err == nil {
		_, sec := refUTC.In(loc).Zone()
		min := sec / 60
		if min%60 == 0 {
			return min
		}
	}
	// Fallback map for Windows environments without full tzdata
	switch strings.TrimSpace(iana) {
	case "Asia/Bangkok", "Asia/Ho_Chi_Minh", "Asia/Jakarta":
		return 420 // UTC+7
	case "Asia/Kuala_Lumpur", "Asia/Singapore", "Asia/Taipei", "Asia/Hong_Kong", "Asia/Manila", "Asia/Shanghai":
		return 480 // UTC+8
	case "Asia/Tokyo", "Asia/Seoul":
		return 540 // UTC+9
	default:
		return 0
	}
}

// ComputeRatioBps computes floor(numerator * 10000 / denominator) using pure *big.Int (zero float).
func ComputeRatioBps(numerator, denominator uint64) int64 {
	if denominator == 0 {
		return 0
	}
	num := new(big.Int).Mul(new(big.Int).SetUint64(numerator), big.NewInt(10000))
	return new(big.Int).Quo(num, new(big.Int).SetUint64(denominator)).Int64()
}

// ComputeCoverBps computes floor(reserve * 10000 / liability) with zero float. Returns (-1, true) when liability == 0.
func ComputeCoverBps(reserveMicroUSD, liabilityMicroUSD int64) (bps int64, infinite bool, healthy bool) {
	if liabilityMicroUSD <= 0 {
		return -1, true, true
	}
	if reserveMicroUSD <= 0 {
		return 0, false, false
	}
	num := new(big.Int).Mul(big.NewInt(reserveMicroUSD), big.NewInt(10000))
	bps = new(big.Int).Quo(num, big.NewInt(liabilityMicroUSD)).Int64()
	// Exact T0-2 check: 10 * reserve >= 11 * liability (avoids integer division truncation edge cases)
	lhs := new(big.Int).Mul(big.NewInt(10), big.NewInt(reserveMicroUSD))
	rhs := new(big.Int).Mul(big.NewInt(11), big.NewInt(liabilityMicroUSD))
	return bps, false, lhs.Cmp(rhs) >= 0
}

// GetOverview returns site-wide financial aggregates grouped by requested timezone calendar days
// using strictly 0-JOIN single-table index scans on rpt_site_stats_hourly + PK reads on solvency tables.
func (s *Service) GetOverview(ctx context.Context, op adminauth.Operator, q OverviewQuery) (OverviewResult, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(q.SiteCode))
	if siteCode == "" || !op.CanAccessSite(siteCode) {
		return OverviewResult{}, ErrSiteForbidden
	}
	if s.db == nil {
		return OverviewResult{SiteCode: siteCode, DailySeries: []DailySiteRow{}}, nil
	}

	meta, err := s.loadSiteMeta(ctx, siteCode)
	if err != nil {
		return OverviewResult{}, err
	}
	fromStr, toStr, tzOffsetMin, startUTC, endUTC, err := s.resolveWindow(meta, q)
	if err != nil {
		return OverviewResult{}, err
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT biz_hour_utc,
		       topup_count, topup_fiat_minor, topup_crypto_minor, topup_total_minor, topup_total_micro_usd,
		       draw_order_count, draw_pack_qty, draw_paid_minor, draw_free_minor, draw_free_locked_minor,
		       draw_gross_minor, draw_gross_micro_usd, draw_fmv_out_minor,
		       sellback_count, sellback_paid_minor, sellback_free_minor, sellback_free_locked_minor,
		       cashout_count, cashout_fiat_minor, cashout_crypto_minor, cashout_gross_minor, cashout_fee_minor,
		       cashout_net_minor, cashout_net_micro_usd,
		       ship_parcel_count, ship_fee_collected_minor, ship_insurance_reserve_minor,
		       ship_cogs_micro_usd, ship_3pl_cost_micro_usd, shortage_comp_micro_usd
		FROM rpt_site_stats_hourly
		WHERE site_code = ? AND currency = ? AND biz_hour_utc >= ? AND biz_hour_utc < ? AND is_delete = 0
		ORDER BY biz_hour_utc ASC`,
		siteCode, meta.Currency, startUTC, endUTC,
	)
	if err != nil {
		return OverviewResult{}, err
	}
	defer func() { _ = rows.Close() }()

	loc := time.FixedZone("REQ_TZ", tzOffsetMin*60)
	byDate := make(map[string]*SiteStatsTotals)
	var totals SiteStatsTotals

	for rows.Next() {
		var bizHour time.Time
		var st SiteStatsTotals
		if scanErr := rows.Scan(
			&bizHour,
			&st.TopupCount, &st.TopupFiatMinor, &st.TopupCryptoMinor, &st.TopupTotalMinor, &st.TopupTotalMicroUSD,
			&st.DrawOrderCount, &st.DrawPackQty, &st.DrawPaidMinor, &st.DrawFreeMinor, &st.DrawFreeLockedMinor,
			&st.DrawGrossMinor, &st.DrawGrossMicroUSD, &st.DrawFMVOutMinor,
			&st.SellbackCount, &st.SellbackPaidMinor, &st.SellbackFreeMinor, &st.SellbackFreeLockedMinor,
			&st.CashoutCount, &st.CashoutFiatMinor, &st.CashoutCryptoMinor, &st.CashoutGrossMinor, &st.CashoutFeeMinor,
			&st.CashoutNetMinor, &st.CashoutNetMicroUSD,
			&st.ShipParcelCount, &st.ShipFeeCollectedMinor, &st.ShipInsuranceReserveMinor,
			&st.ShipCOGSMicroUSD, &st.Ship3PLCostMicroUSD, &st.ShortageCompMicroUSD,
		); scanErr != nil {
			return OverviewResult{}, scanErr
		}
		dayKey := bizHour.UTC().In(loc).Format("2006-01-02")
		bucket, exists := byDate[dayKey]
		if !exists {
			bucket = &SiteStatsTotals{}
			byDate[dayKey] = bucket
		}
		bucket.Add(st)
		totals.Add(st)
	}
	if err := rows.Err(); err != nil {
		return OverviewResult{}, err
	}

	// Build contiguous daily series from from_date to to_date in requested timezone
	fromDay, _ := time.ParseInLocation("2006-01-02", fromStr, loc)
	toDay, _ := time.ParseInLocation("2006-01-02", toStr, loc)
	series := make([]DailySiteRow, 0, int(toDay.Sub(fromDay)/(24*time.Hour))+1)
	for curDay := fromDay; !curDay.After(toDay); curDay = curDay.AddDate(0, 0, 1) {
		k := curDay.Format("2006-01-02")
		var st SiteStatsTotals
		if b, ok := byDate[k]; ok {
			st = *b
		}
		series = append(series, DailySiteRow{BizDate: k, Stats: st})
	}

	solvSnap, err := s.loadSolvencySnapshot(ctx, siteCode)
	if err != nil {
		return OverviewResult{}, err
	}

	return OverviewResult{
		SiteCode:        siteCode,
		Currency:        meta.Currency,
		DisplaySymbol:   meta.DisplaySymbol,
		DisplayDecimals: meta.DisplayDecimals,
		SiteIANATZ:      meta.IANATimezone,
		TZOffsetMinutes: tzOffsetMin,
		FromDate:        fromStr,
		ToDate:          toStr,
		WindowStartUTC:  startUTC,
		WindowEndUTC:    endUTC,
		Totals:          totals,
		DailySeries:     series,
		Solvency:        solvSnap,
	}, nil
}

func (s *Service) loadSolvencySnapshot(ctx context.Context, siteCode string) (SolvencySnapshot, error) {
	snap := SolvencySnapshot{
		SiteCode:      siteCode,
		Rails:         []RailCoverView{},
		SnapshotAtUTC: s.clock().UTC(),
		Infinite:      true,
		Healthy:       true,
		SiteCoverBps:  -1,
	}
	var recOnly int
	err := s.db.QueryRowContext(ctx, `
		SELECT unencumbered_reserve_micro_usd,
		       eligible_kept_ceiling_micro_usd,
		       locked_promo_ceiling_micro_usd,
		       order_pre_reserved_micro_usd,
		       inflight_payouts_micro_usd,
		       hold_payables_micro_usd,
		       unprocured_futures_exposure_micro_usd,
		       reconcile_only
		FROM br_treasury_solvency
		WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(
		&snap.UnencumberedReserveMicroUSD,
		&snap.EligibleKeptCeilingMicroUSD,
		&snap.LockedPromoCeilingMicroUSD,
		&snap.OrderPreReservedMicroUSD,
		&snap.InflightPayoutsMicroUSD,
		&snap.HoldPayablesMicroUSD,
		&snap.UnprocuredFuturesExposureMicroUSD,
		&recOnly,
	)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return SolvencySnapshot{}, err
	}
	snap.ReconcileOnly = recOnly == 1
	snap.TotalCashLiabilityMicroUSD = snap.EligibleKeptCeilingMicroUSD +
		snap.LockedPromoCeilingMicroUSD +
		snap.OrderPreReservedMicroUSD +
		snap.InflightPayoutsMicroUSD +
		snap.HoldPayablesMicroUSD +
		snap.UnprocuredFuturesExposureMicroUSD
	snap.SiteCoverBps, snap.Infinite, snap.Healthy = ComputeCoverBps(snap.UnencumberedReserveMicroUSD, snap.TotalCashLiabilityMicroUSD)

	rRows, err := s.db.QueryContext(ctx, `
		SELECT rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd
		FROM br_rail_cover_buckets
		WHERE site_code = ? AND is_delete = 0
		ORDER BY rail ASC`, siteCode)
	if err != nil {
		return SolvencySnapshot{}, err
	}
	defer func() { _ = rRows.Close() }()

	for rRows.Next() {
		var rv RailCoverView
		if scanErr := rRows.Scan(&rv.Rail, &rv.UnencumberedReserveMicroUSD, &rv.CommittedLiabilityMicroUSD); scanErr != nil {
			return SolvencySnapshot{}, scanErr
		}
		rv.CoverBps, rv.Infinite, rv.Healthy = ComputeCoverBps(rv.UnencumberedReserveMicroUSD, rv.CommittedLiabilityMicroUSD)
		snap.Rails = append(snap.Rails, rv)
	}
	return snap, rRows.Err()
}

// GetPacksRTP returns per-pack draw volume, paid/free split, FMV granted, and Realised RTP
// via a strictly 0-JOIN single-table index scan on rpt_pack_stats_hourly.
func (s *Service) GetPacksRTP(ctx context.Context, op adminauth.Operator, q OverviewQuery) (PackRTPResult, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(q.SiteCode))
	if siteCode == "" || !op.CanAccessSite(siteCode) {
		return PackRTPResult{}, ErrSiteForbidden
	}
	if s.db == nil {
		return PackRTPResult{SiteCode: siteCode, Items: []PackRTPItem{}}, nil
	}

	meta, err := s.loadSiteMeta(ctx, siteCode)
	if err != nil {
		return PackRTPResult{}, err
	}
	fromStr, toStr, tzOffsetMin, startUTC, endUTC, err := s.resolveWindow(meta, q)
	if err != nil {
		return PackRTPResult{}, err
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT pack_id,
		       MAX(pack_code),
		       MAX(pack_display_name),
		       SUM(draw_order_count),
		       SUM(draw_qty),
		       SUM(paid_sales_minor),
		       SUM(free_sales_minor),
		       SUM(free_locked_sales_minor),
		       SUM(gross_sales_minor),
		       SUM(gross_sales_micro_usd),
		       SUM(fmv_granted_minor),
		       SUM(theo_cost_micro_usd)
		FROM rpt_pack_stats_hourly
		WHERE site_code = ? AND currency = ? AND biz_hour_utc >= ? AND biz_hour_utc < ? AND is_delete = 0
		GROUP BY pack_id`,
		siteCode, meta.Currency, startUTC, endUTC,
	)
	if err != nil {
		return PackRTPResult{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]PackRTPItem, 0, 16)
	for rows.Next() {
		var it PackRTPItem
		it.Currency = meta.Currency
		if scanErr := rows.Scan(
			&it.PackID, &it.PackCode, &it.PackDisplayName,
			&it.DrawOrderCount, &it.DrawQty,
			&it.PaidSalesMinor, &it.FreeSalesMinor, &it.FreeLockedSalesMinor,
			&it.GrossSalesMinor, &it.GrossSalesMicroUSD,
			&it.FMVGrantedMinor, &it.TheoCostMicroUSD,
		); scanErr != nil {
			return PackRTPResult{}, scanErr
		}
		it.RealisedRTPBps = ComputeRatioBps(it.FMVGrantedMinor, it.GrossSalesMinor)
		it.FreeShareBps = ComputeRatioBps(it.FreeSalesMinor+it.FreeLockedSalesMinor, it.GrossSalesMinor)
		it.TheoRTPBps = ComputeRatioBps(it.TheoCostMicroUSD, it.GrossSalesMicroUSD)
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return PackRTPResult{}, err
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].GrossSalesMinor != items[j].GrossSalesMinor {
			return items[i].GrossSalesMinor > items[j].GrossSalesMinor
		}
		return items[i].PackID < items[j].PackID
	})

	return PackRTPResult{
		SiteCode:        siteCode,
		Currency:        meta.Currency,
		DisplaySymbol:   meta.DisplaySymbol,
		DisplayDecimals: meta.DisplayDecimals,
		SiteIANATZ:      meta.IANATimezone,
		TZOffsetMinutes: tzOffsetMin,
		FromDate:        fromStr,
		ToDate:          toStr,
		WindowStartUTC:  startUTC,
		WindowEndUTC:    endUTC,
		Items:           items,
	}, nil
}
