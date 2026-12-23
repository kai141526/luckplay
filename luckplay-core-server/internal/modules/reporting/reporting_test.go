package reporting

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

func TestComputeRatioAndCoverBpsPureInteger(t *testing.T) {
	if got := ComputeRatioBps(9125, 10000); got != 9125 {
		t.Fatalf("expected 9125 bps, got %d", got)
	}
	if got := ComputeRatioBps(500, 0); got != 0 {
		t.Fatalf("expected 0 bps for zero denominator, got %d", got)
	}
	bps, inf, healthy := ComputeCoverBps(110_000_000, 100_000_000)
	if bps != 11000 || inf || !healthy {
		t.Fatalf("expected exactly 110%% healthy, got bps=%d inf=%v healthy=%v", bps, inf, healthy)
	}
	bps2, inf2, healthy2 := ComputeCoverBps(109_999_999, 100_000_000)
	if inf2 || healthy2 || bps2 != 10999 {
		t.Fatalf("expected <110%% unhealthy, got bps=%d inf=%v healthy=%v", bps2, inf2, healthy2)
	}
	bps3, inf3, healthy3 := ComputeCoverBps(50_000_000, 0)
	if bps3 != -1 || !inf3 || !healthy3 {
		t.Fatalf("expected infinite cover when liability=0, got bps=%d inf=%v healthy=%v", bps3, inf3, healthy3)
	}
}

func openLocalTestDB(t *testing.T) *sql.DB {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL reporting integration test")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run test against non-local DSN")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("normalize DSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(ctx, db, migDir); err != nil {
		t.Fatalf("ApplyUp failed: %v", err)
	}
	return db
}

func TestReportingIdempotencyTimezoneCutoffMultiCurrencyAndNoDoubleLossMySQL(t *testing.T) {
	db := openLocalTestDB(t)
	ctx := context.Background()
	gen, err := idgen.NewGenerator(33)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	suffix := time.Now().UnixNano() % 10000
	siteTH := fmt.Sprintf("RT%d", suffix)
	siteMY := fmt.Sprintf("RM%d", suffix)
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)

	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM rpt_applied_events WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM rpt_pack_stats_hourly WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM rpt_site_stats_hourly WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM br_event_deliveries WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM br_outbox_events WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM br_rail_cover_buckets WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM br_treasury_solvency WHERE site_code IN (?, ?)`, siteTH, siteMY)
		_, _ = db.Exec(`DELETE FROM cnf_sites WHERE site_code IN (?, ?)`, siteTH, siteMY)
	})

	// Seed 2 sites with different currencies & timezones + solvency snapshot
	for _, sc := range []struct {
		code, cur, sym, tz string
	}{
		{siteTH, "THB", "฿", "Asia/Bangkok"},
		{siteMY, "MYR", "RM", "Asia/Kuala_Lumpur"},
	} {
		if _, err := db.Exec(`
			INSERT INTO cnf_sites (
				site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone,
				calendar_type, languages_json, default_language, settlement_mode, is_enabled, version,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, JSON_OBJECT('en', ?), ?, ?, 2, ?, 'GREGORIAN', JSON_ARRAY('en'), 'en', 'LOCAL_CURRENCY', 1, 1, 0, 'sys:test', 'sys:test', ?, ?)`,
			sc.code, sc.code, sc.cur, sc.sym, sc.tz, now, now,
		); err != nil {
			t.Fatalf("seed site %s: %v", sc.code, err)
		}
	}
	if _, err := db.Exec(`
		INSERT INTO br_treasury_solvency (
			site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 250000000, 100000000, 0, 'sys:test', 'sys:test', ?, ?)`, siteTH, now, now); err != nil {
		t.Fatalf("seed solvency: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO br_rail_cover_buckets (
			site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 'FIAT', 250000000, 100000000, 0, 'sys:test', 'sys:test', ?, ?)`, siteTH, now, now); err != nil {
		t.Fatalf("seed rail cover: %v", err)
	}

	svc := NewService(db, func() time.Time { return now })
	busCfg := eventbus.DefaultConfig()
	busCfg.Clock = func() time.Time { return now }
	bus := eventbus.NewBus(db, gen, busCfg)
	if err := svc.RegisterConsumers(bus); err != nil {
		t.Fatalf("RegisterConsumers: %v", err)
	}

	insertEv := func(site, aggType, aggID, evType string, payload map[string]any, occurredAt time.Time) eventbus.Event {
		id, _ := gen.NextID()
		raw, _ := json.Marshal(payload)
		if _, err := db.Exec(`
			INSERT INTO br_outbox_events (
				id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
				payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 'sys:test', 'sys:test', ?, ?)`,
			id, site, aggType, aggID, evType, "idem:rpt:"+id.String(), string(raw), occurredAt.UTC(), now, now,
		); err != nil {
			t.Fatalf("insert outbox: %v", err)
		}
		return eventbus.Event{
			ID:            id,
			SiteCode:      site,
			AggregateType: aggType,
			AggregateID:   aggID,
			EventType:     evType,
			PayloadJSON:   raw,
			OccurredAt:    occurredAt.UTC(),
		}
	}

	// Event 1: PACK_DRAWN at 2026-12-23 16:30:00 UTC
	// -> UTC+7 (Bangkok): 2026-12-23 23:30 (2026-12-23)
	// -> UTC+8 (KL):      2026-12-24 00:30 (2026-12-24)
	cutoffUTC := time.Date(2026, 12, 23, 16, 30, 0, 0, time.UTC)
	packID, _ := gen.NextID()
	drawEv := insertEv(siteTH, "PACK_DRAW", "ord-draw-1", "PACK_DRAWN", map[string]any{
		"order_no":                "DRW20261223001",
		"pack_id":                 packID.String(),
		"pack_code":               "PKM_STARTER",
		"pack_display_name":       "Pokemon 151 Starter",
		"quantity":                2,
		"currency":                "THB",
		"total_price_minor":       20000,
		"total_price_micro_usd":   6_000_000,
		"paid_debit_minor":        15000,
		"free_debit_minor":        5000,
		"free_locked_debit_minor": 0,
		"total_fmv_minor":         18250,
		"theo_cost_micro_usd":     5_400_000,
	}, cutoffUTC)

	// Event 2 & 3: Shortage cash compensation (SHORTAGE_COMPENSATED + CASHOUT_PAID with payable_id > 0)
	// Verify cash outflow is recorded AND shortage_comp_micro_usd is counted ONLY once!
	insertEv(siteTH, "COMPENSATION_PAYABLE", "CMP001", "SHORTAGE_COMPENSATED", map[string]any{
		"payable_no":       "CMP001",
		"currency":         "THB",
		"choice":           "CASH",
		"amount_minor":     10000,
		"amount_micro_usd": 3_000_000,
	}, cutoffUTC)
	insertEv(siteTH, "BUYBACK_ORDER", "ord-csh-1", "CASHOUT_PAID", map[string]any{
		"order_no":            "CMPPAY001",
		"currency":            "THB",
		"gross_minor":         10000,
		"gross_micro_usd":     3_000_000,
		"fiat_gross_minor":    10000,
		"crypto_gross_minor":  0,
		"total_fee_minor":     0,
		"total_net_minor":     10000,
		"total_net_micro_usd": 3_000_000,
		"payable_id":          "77777",
	}, cutoffUTC)

	// Event 4: PARCEL_SHIPPED in THB with USD COGS & 3PL cost (must never mix USD into THB columns)
	insertEv(siteTH, "SHIPMENT_PARCEL", "SHP001", "PARCEL_SHIPPED", map[string]any{
		"parcel_ref":                   "SHP001",
		"currency":                     "THB",
		"ship_fee_collected_minor":     4500,
		"ship_insurance_reserve_minor": 1000,
		"ship_cogs_micro_usd":          8_500_000,
		"ship_3pl_cost_micro_usd":      1_200_000,
	}, cutoffUTC)

	// Event 5: Separate site MY (MYR) must stay completely isolated from TH (THB)
	insertEv(siteMY, "PAYMENT_ATTEMPT", "pay-my-1", "TOPUP_SETTLED", map[string]any{
		"attempt_no":          "PAY-MY-1",
		"rail":                "FIAT",
		"credit_currency":     "MYR",
		"credit_amount_minor": 50000,
		"frozen_micro_usd":    11_000_000,
	}, cutoffUTC)

	// Fanout + consume all events via S6.1 EventBus
	if _, err := bus.FanoutOnce(ctx); err != nil {
		t.Fatalf("FanoutOnce: %v", err)
	}
	for {
		n, err := bus.ProcessBatchOnce(ctx)
		if err != nil {
			t.Fatalf("ProcessBatchOnce: %v", err)
		}
		if n == 0 {
			break
		}
	}

	// Idempotency replay test: invoke both handlers 3 extra times on the exact same drawEv -> totals MUST remain unchanged!
	for i := 0; i < 3; i++ {
		if err := svc.HandleSiteHourlyEvent(ctx, drawEv); err != nil {
			t.Fatalf("replay site handler #%d: %v", i, err)
		}
		if err := svc.HandlePackHourlyEvent(ctx, drawEv); err != nil {
			t.Fatalf("replay pack handler #%d: %v", i, err)
		}
	}

	op := adminauth.Operator{ID: 1, IsSuperAdmin: true, AllowedSites: []string{"*"}}
	tzTH := 420 // UTC+7
	tzMY := 480 // UTC+8

	ovTH, err := svc.GetOverview(ctx, op, OverviewQuery{
		SiteCode: siteTH, FromDate: "2026-12-23", ToDate: "2026-12-24", TZOffsetMinutes: &tzTH,
	})
	if err != nil {
		t.Fatalf("GetOverview UTC+7: %v", err)
	}
	ovMY, err := svc.GetOverview(ctx, op, OverviewQuery{
		SiteCode: siteTH, FromDate: "2026-12-23", ToDate: "2026-12-24", TZOffsetMinutes: &tzMY,
	})
	if err != nil {
		t.Fatalf("GetOverview UTC+8: %v", err)
	}

	// Verify exact conservation across timezone switch AND exact day-boundary shift
	if ovTH.Totals != ovMY.Totals {
		t.Fatalf("totals must be identical across timezone switch: TH=%+v MY=%+v", ovTH.Totals, ovMY.Totals)
	}
	if ovTH.Totals.DrawGrossMinor != 20000 || ovTH.Totals.DrawPaidMinor != 15000 || ovTH.Totals.DrawFreeMinor != 5000 {
		t.Fatalf("idempotency broken or wrong draw totals: %+v", ovTH.Totals)
	}
	if ovTH.Totals.TopupTotalMinor != 0 {
		t.Fatalf("MYR topup leaked into TH site totals: %+v", ovTH.Totals)
	}
	if ovTH.Totals.CashoutNetMinor != 10000 || ovTH.Totals.ShortageCompMicroUSD != 3_000_000 {
		t.Fatalf("unexpected cashout/shortage totals: %+v", ovTH.Totals)
	}
	if ovTH.Totals.ShipFeeCollectedMinor != 4500 || ovTH.Totals.ShipInsuranceReserveMinor != 1000 || ovTH.Totals.ShipCOGSMicroUSD != 8_500_000 || ovTH.Totals.Ship3PLCostMicroUSD != 1_200_000 {
		t.Fatalf("unexpected shipping totals: %+v", ovTH.Totals)
	}

	// Under UTC+7: 16:30 UTC belongs to 2026-12-23 (index 0), 2026-12-24 (index 1) is 0
	if ovTH.DailySeries[0].BizDate != "2026-12-23" || ovTH.DailySeries[0].Stats.DrawGrossMinor != 20000 || ovTH.DailySeries[1].Stats.DrawGrossMinor != 0 {
		t.Fatalf("expected 16:30 UTC under UTC+7 on 12-23, got %+v", ovTH.DailySeries)
	}
	// Under UTC+8: 16:30 UTC belongs to 2026-12-24 (index 1), 2026-12-23 (index 0) is 0
	if ovMY.DailySeries[0].Stats.DrawGrossMinor != 0 || ovMY.DailySeries[1].BizDate != "2026-12-24" || ovMY.DailySeries[1].Stats.DrawGrossMinor != 20000 {
		t.Fatalf("expected 16:30 UTC under UTC+8 on 12-24, got %+v", ovMY.DailySeries)
	}

	// Verify real-time solvency snapshot (250M / 100M = 250.00% = 25000 bps)
	if ovTH.Solvency.SiteCoverBps != 25000 || !ovTH.Solvency.Healthy || len(ovTH.Solvency.Rails) != 1 {
		t.Fatalf("unexpected solvency snapshot: %+v", ovTH.Solvency)
	}

	// Verify Pack Realised RTP (18250 / 20000 = 91.25% = 9125 bps; free share = 5000/20000 = 2500 bps)
	packs, err := svc.GetPacksRTP(ctx, op, OverviewQuery{
		SiteCode: siteTH, FromDate: "2026-12-23", ToDate: "2026-12-24", TZOffsetMinutes: &tzTH,
	})
	if err != nil {
		t.Fatalf("GetPacksRTP: %v", err)
	}
	if len(packs.Items) != 1 {
		t.Fatalf("expected 1 pack RTP item, got %d", len(packs.Items))
	}
	pk := packs.Items[0]
	if pk.DrawQty != 2 || pk.RealisedRTPBps != 9125 || pk.FreeShareBps != 2500 || pk.TheoRTPBps != 9000 {
		t.Fatalf("unexpected pack RTP metrics: %+v", pk)
	}

	// Verify 0-JOIN index hit via EXPLAIN on rpt_site_stats_hourly
	var idCol sql.NullInt64
	var selType, tbl, partitions, accessType, possibleKeys, keyUsed, keyLen, refCol, filtered, extra sql.NullString
	var rowsEst sql.NullInt64
	if err := db.QueryRowContext(ctx, `EXPLAIN SELECT biz_hour_utc, draw_gross_minor FROM rpt_site_stats_hourly WHERE site_code=? AND currency='THB' AND biz_hour_utc >= '2026-12-23 00:00:00' AND biz_hour_utc < '2026-12-25 00:00:00'`, siteTH).
		Scan(&idCol, &selType, &tbl, &partitions, &accessType, &possibleKeys, &keyUsed, &keyLen, &refCol, &rowsEst, &filtered, &extra); err != nil {
		t.Fatalf("EXPLAIN rpt_site_stats_hourly failed: %v", err)
	}
	if strings.EqualFold(accessType.String, "ALL") {
		t.Fatalf("expected non-ALL index scan on rpt_site_stats_hourly, got key=%q type=%q", keyUsed.String, accessType.String)
	}

	// Verify BackfillHistorical does NOT re-queue already-applied events even after ArchiveSucceededDeliveries deletes SUCCEEDED rows (P1-3)
	if _, err := bus.ArchiveSucceededDeliveries(ctx, now.Add(24*time.Hour), 500); err != nil {
		t.Fatalf("ArchiveSucceededDeliveries: %v", err)
	}
	requeued, err := svc.BackfillHistorical(ctx, bus)
	if err != nil {
		t.Fatalf("BackfillHistorical after archive: %v", err)
	}
	if requeued != 0 {
		t.Fatalf("expected 0 requeued deliveries for already-applied archived events, got %d", requeued)
	}
}

func TestReportingLegacyParcelShippedBackfillNetFeesMySQL(t *testing.T) {
	db := openLocalTestDB(t)
	ctx := context.Background()
	gen, err := idgen.NewGenerator(34)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	site := fmt.Sprintf("RL%d", time.Now().UnixNano()%10000)
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)

	userID, _ := gen.NextID()
	whID, _ := gen.NextID()
	parcelID, _ := gen.NextID()
	fxID, _ := gen.NextID()
	evID, _ := gen.NextID()

	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM rpt_applied_events WHERE site_code = ?`, site)
		_, _ = db.Exec(`DELETE FROM rpt_site_stats_hourly WHERE site_code = ?`, site)
		_, _ = db.Exec(`DELETE FROM br_outbox_events WHERE site_code = ?`, site)
		_, _ = db.Exec(`DELETE FROM br_shipment_parcels WHERE id = ?`, parcelID)
		_, _ = db.Exec(`DELETE FROM bd_warehouses WHERE id = ?`, whID)
		_, _ = db.Exec(`DELETE FROM bd_users WHERE id = ?`, userID)
		_, _ = db.Exec(`DELETE FROM cnf_fx_rate_versions WHERE id = ?`, fxID)
		_, _ = db.Exec(`DELETE FROM cnf_sites WHERE site_code = ?`, site)
	})

	if _, err := db.Exec(`
		INSERT INTO cnf_sites (
			site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone,
			calendar_type, languages_json, default_language, settlement_mode, is_enabled, version,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, JSON_OBJECT('en', ?), 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', JSON_ARRAY('en'), 'en', 'LOCAL_CURRENCY', 1, 1, 0, 'sys:test', 'sys:test', ?, ?)`,
		site, site, now, now); err != nil {
		t.Fatalf("seed site: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO cnf_fx_rate_versions (
			id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
			fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
			effective_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'THB', 1, 35000000, 35000000, 0, 0, 0, ?, 0, 'sys:test', 'sys:test', ?, ?)`,
		fxID, site, now.Add(-time.Hour), now, now); err != nil {
		t.Fatalf("seed fx: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO bd_users (
			id, public_uid, site_code, home_currency, account_mode, is_frozen, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 'THB', 'NORMAL', 0, 0, 'sys:test', 'sys:test', ?, ?)`,
		userID, fmt.Sprintf("LP%d", userID%100000000), site, now, now); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO bd_warehouses (
			id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'WH', 'TH', 'Asia/Bangkok', 1, 0, 'sys:test', 'sys:test', ?, ?)`,
		whID, "WH_"+site, now, now); err != nil {
		t.Fatalf("seed wh: %v", err)
	}
	// Parcel with box=9000, piece=5000, voucher=4500, ins=2000, refunded_freight=2000, refunded_ins=500 -> net freight=7500, net ins=1500
	if _, err := db.Exec(`
		INSERT INTO br_shipment_parcels (
			id, parcel_ref, site_code, user_id, warehouse_id, postal_code, zone_code, zone_version,
			item_count, slot_units_total, box_count, piece_count, box_slot_capacity,
			currency, box_fee_minor, piece_fee_minor, insurance_rate_bps, insurance_min_minor, insurance_fee_minor,
			voucher_discount_minor, gateway_fee_minor, payable_fee_minor,
			refunded_freight_minor, refunded_insurance_minor, payment_kind,
			claim_token_hmac, claim_token_hint, claim_status, recipient_cipher_blob, preview_items_json,
			actual_carrier_cost_minor, carrier_cost_currency, status, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (
			?, ?, ?, ?, ?, '10110', 'TH_BKK', 1,
			2, 10, 2, 1, 15,
			'THB', 9000, 5000, 150, 1000, 2000,
			4500, 0, 11500,
			2000, 500, 'REQUIRED',
			?, 'SHP-****1234', 'REDEEMED', UNHEX('AABBCC'), JSON_ARRAY(),
			3500, 'THB', 'SHIPPED', ?,
			0, 'sys:test', 'sys:test', ?, ?
		)`,
		parcelID, "SHP-LEG-"+site, site, userID, whID,
		strings.Repeat("a", 64), "idem:leg:"+site, now, now); err != nil {
		t.Fatalf("seed parcel: %v", err)
	}

	// Legacy PARCEL_SHIPPED payload without currency/ship_fee_collected_minor/ship_3pl_cost_micro_usd
	legacyPayload := []byte(fmt.Sprintf(`{"parcel_id":"%s","parcel_ref":"SHP-LEG-%s","actual_carrier_cost_minor":3500,"carrier_cost_currency":"THB"}`, parcelID.String(), site))
	if _, err := db.Exec(`
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'SHIPMENT_PARCEL', ?, 'PARCEL_SHIPPED', ?, ?, ?, ?, 0, 'sys:test', 'sys:test', ?, ?)`,
		evID, site, "SHP-LEG-"+site, "idem:ev:leg:"+site, string(legacyPayload), now, now, now, now); err != nil {
		t.Fatalf("seed legacy outbox: %v", err)
	}

	svc := NewService(db, func() time.Time { return now })
	if err := svc.HandleSiteHourlyEvent(ctx, eventbus.Event{
		ID:            evID,
		SiteCode:      site,
		AggregateType: "SHIPMENT_PARCEL",
		AggregateID:   "SHP-LEG-" + site,
		EventType:     "PARCEL_SHIPPED",
		PayloadJSON:   legacyPayload,
		OccurredAt:    now,
	}); err != nil {
		t.Fatalf("HandleSiteHourlyEvent legacy parcel: %v", err)
	}

	op := adminauth.Operator{ID: 1, IsSuperAdmin: true, AllowedSites: []string{"*"}}
	tzUTC := 0
	ov, err := svc.GetOverview(ctx, op, OverviewQuery{
		SiteCode: site, FromDate: "2026-12-23", ToDate: "2026-12-23", TZOffsetMinutes: &tzUTC,
	})
	if err != nil {
		t.Fatalf("GetOverview legacy parcel: %v", err)
	}
	// Net freight = 9000+5000-4500-2000 = 7500; Net ins = 2000-500 = 1500; 3PL = 3500 minor THB / 35.00 = $1.00 = 1_000_000 micro_usd
	if ov.Totals.ShipFeeCollectedMinor != 7500 || ov.Totals.ShipInsuranceReserveMinor != 1500 || ov.Totals.Ship3PLCostMicroUSD != 1_000_000 {
		t.Fatalf("expected netFreight=7500 netIns=1500 3pl=1000000, got %+v", ov.Totals)
	}
}
