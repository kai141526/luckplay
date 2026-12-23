package fulfillment_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/cashout"
	"luckplay-core-server/internal/modules/fulfillment"
	"luckplay-core-server/internal/modules/shipping"
	"luckplay-core-server/internal/modules/vaultdisp"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

type stubCfg struct{}

func (stubCfg) GetActiveSite(_ context.Context, siteCode string) (shipping.SiteContext, error) {
	return shipping.SiteContext{SiteCode: siteCode, Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"}, nil
}
func (stubCfg) GetActiveTopupPolicy(_ context.Context, _ string, _ time.Time) (cashier.TopupPolicyConfig, bool, error) {
	return cashier.TopupPolicyConfig{
		Enabled: true, QuoteTTLSeconds: 900,
		Channels: []cashier.TopupChannelConfig{{ChannelCode: "TH_PROMPTPAY", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: true, MinCreditMinor: 100, MaxCreditMinor: 50000000}},
	}, true, nil
}
func (stubCfg) GetActiveFXRate(_ context.Context, _ string, _ time.Time) (cashier.FXSnapshot, bool, error) {
	return cashier.FXSnapshot{ID: 920001, Version: 1, BuyRateMicro: 34000000, SellRateMicro: 35000000}, true, nil
}

type stubPayinHub struct{}

func (stubPayinHub) CreatePayin(_ context.Context, req cashier.HubCreatePayinRequest) (cashier.HubCreatePayinResponse, error) {
	return cashier.HubCreatePayinResponse{ProviderCode: "MOCK_PAYIN", ProviderOrderNo: "M-" + req.AttemptNo, CashierURL: "http://mock/" + req.AttemptNo, ExpiresAtUTC: req.PayExpiresAtUTC}, nil
}

type stubBlindLogistics struct {
	calls int
}

func (l *stubBlindLogistics) Redeem(_ context.Context, req fulfillment.HubRedeemRequest) (fulfillment.RedeemParcelResult, error) {
	l.calls++
	return fulfillment.RedeemParcelResult{
		ParcelRef:       req.ParcelRef,
		ClaimStatus:     "REDEEMED",
		LabelPrintID:    "LBL-TEST-0001",
		PostalCode:      "10110",
		AlreadyRedeemed: l.calls > 1,
		RedeemedAtUTC:   time.Now().UTC().Format(time.RFC3339),
	}, nil
}

func openFulfillmentTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL fulfillment tests")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := platformdb.ApplyUp(ctx, conn, filepath.Join("..", "..", "..", "migrations")); err != nil {
		_ = conn.Close()
		t.Fatal(err)
	}
	return conn, func() { _ = conn.Close() }
}

func TestS54ProcurementTwoStepUnlockBlindRedeemShipAndShortageCreditCash(t *testing.T) {
	db, cleanup := openFulfillmentTestDB(t)
	defer cleanup()

	ctx := context.Background()
	tag := (time.Now().UnixNano() % 100000) + 300000
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	clk := func() time.Time { return now }

	whID := idgen.ID(900000 + tag*100 + 1)
	userID := idgen.ID(900000 + tag*100 + 2)
	ipID := idgen.ID(900000 + tag*100 + 3)
	skuID := idgen.ID(900000 + tag*100 + 4)
	packID := idgen.ID(900000 + tag*100 + 5)
	poolID := idgen.ID(900000 + tag*100 + 6)
	seedID := idgen.ID(900000 + tag*100 + 7)
	drawID := idgen.ID(900000 + tag*100 + 8)
	accID := idgen.ID(900000 + tag*100 + 9)

	exec := func(q string, args ...any) {
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("seed failed:\n%s\nerr=%v", q, err)
		}
	}

	exec(`INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en'), 'th', 'LOCAL_CURRENCY', 1, 'sys:test', 'sys:test')`)
	exec(`INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by)
		VALUES (920001, 'TH', 'THB', 920001, 34000000, 35000000, ?, 'sys:test', 'sys:test')`, now)
	exec(`INSERT INTO br_treasury_solvency (site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd, unprocured_futures_exposure_micro_usd, hold_payables_micro_usd, create_by, update_by)
		VALUES ('TH', 5000000000, 50000000, 20000000, 0, 'sys:test', 'sys:test')
		ON DUPLICATE KEY UPDATE unencumbered_reserve_micro_usd = unencumbered_reserve_micro_usd + 5000000000, eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd + 50000000, unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd + 20000000`)
	exec(`INSERT INTO br_rail_cover_buckets (site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, create_by, update_by)
		VALUES ('TH', 'FIAT', 5000000000, 50000000, 'sys:test', 'sys:test')
		ON DUPLICATE KEY UPDATE unencumbered_reserve_micro_usd = unencumbered_reserve_micro_usd + 5000000000, committed_liability_micro_usd = committed_liability_micro_usd + 50000000`)

	exec(`INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled, create_by, update_by) VALUES (?, ?, 'BKK', 'TH', 'Asia/Bangkok', 1, 'sys:test', 'sys:test')`, whID, fmt.Sprintf("WH_FUL_%d", tag))
	exec(`INSERT INTO cnf_site_warehouses (site_code, warehouse_id, is_default, is_enabled, create_by, update_by) VALUES ('TH', ?, 1, 1, 'sys:test', 'sys:test')`, whID)
	exec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, create_by, update_by) VALUES (?, ?, 'TH', 'THB', 0, 1, 'sys:test', 'sys:test')`, userID, fmt.Sprintf("LPFUL%d", tag))
	exec(`INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by) VALUES (?, 'TH', 'THB', 0, 0, 0, 'sys:test', 'sys:test')`, userID)
	exec(`INSERT INTO bd_user_payout_accounts (id, site_code, user_id, rail, channel_code, bank_code, masked_label, dest_hmac, provider_token_ref, is_default, status, create_by, update_by)
		VALUES (?, 'TH', ?, 'FIAT', 'TH_BANK', 'KBANK', 'KBANK ****9999', ?, 'ptok_test', 1, 'ACTIVE', 'sys:test', 'sys:test')`,
		accID, userID, fmt.Sprintf("%064x", tag+9000))

	exec(`INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by) VALUES (?, ?, 'Pokemon', JSON_OBJECT('en','Pokemon'), 'sys:test', 'sys:test')`, ipID, fmt.Sprintf("PKMF%d", tag))
	exec(`INSERT INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, card_render_mode, grade_entity, grade_score, grade_label, shipping_billing_mode, slot_units, attributes_json, create_by, update_by)
		VALUES (?, ?, ?, 'TH', ?, ?, 'GRADED_CARD', 'FIXED', 'Charizard PSA 10', JSON_OBJECT('en','Charizard PSA 10'), 'AUTO_SLAB', 'PSA', 100, 'Standard', 'SLOT_BOX', 5, JSON_OBJECT(), 'sys:test', 'sys:test')`,
		skuID, fmt.Sprintf("SKU-FUL-%d", tag), fmt.Sprintf("pub_ful_%d", tag), ipID, fmt.Sprintf("PKMF%d", tag))
	// Higher live FMV (15000 > frozen 10000) to verify max(frozen, live) compensation!
	exec(`INSERT INTO bd_sku_site_prices (sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd, pricing_status, valid_until, create_by, update_by)
		VALUES (?, 'TH', 'THB', 15000, 428571, 'APPROVED', ?, 'sys:test', 'sys:test')`, skuID, now.Add(24*time.Hour))
	exec(`INSERT INTO br_inv_sku_supply_state (warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision, create_by, update_by) VALUES (?, ?, 'PREORDER_QUOTA', 1, 1, 'sys:test', 'sys:test')`, whID, skuID)
	exec(`INSERT INTO br_inv_supply_ledger (warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available, order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, create_by, update_by) VALUES (?, ?, 5, 0, 2, 0, 3, 0, 'sys:test', 'sys:test')`, whID, skuID)
	exec(`INSERT INTO br_inv_futures_quota_ledger (warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key, quota_total, quota_reserved, quota_granted, quota_fulfilled, budget_currency, max_budget_minor, budget_precision, status, create_by, update_by) VALUES (?, ?, 1, ?, ?, 10, 0, 5, 0, 'THB', 10000, 2, 'ACTIVE', 'sys:test', 'sys:test')`, whID, skuID, fmt.Sprintf("QREF_%d", tag), fmt.Sprintf("QIDEM_%d", tag))

	exec(`INSERT INTO bd_packs (id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json, base_price_micro_usd, status, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'VENDING', 'Ful Pack', JSON_OBJECT('en','Ful Pack'), 'FOIL_POUCH', 'TPL-001', '', JSON_OBJECT(), JSON_OBJECT(), 5000000, 'PUBLISHED', 'sys:test', 'sys:test')`,
		packID, fmt.Sprintf("PACK-FUL-%d", tag), ipID, fmt.Sprintf("PKMF%d", tag))
	exec(`INSERT INTO bd_pool_versions (id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd, margin_proof_json, tier_summary_json, create_by, update_by)
		VALUES (?, ?, 1, 'VENDING', ?, 'ACTIVE', 100000000, 4000000, JSON_OBJECT(), JSON_ARRAY(), 'sys:test', 'sys:test')`,
		poolID, packID, fmt.Sprintf("%064d", tag+5000))
	exec(`INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status, create_by, update_by)
		VALUES (?, ?, 'TH', 0x010203, ?, 'cli', 10, 'ACTIVE', 'sys:test', 'sys:test')`,
		seedID, userID, fmt.Sprintf("%064x", tag+5000))
	exec(`INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'PACK', 'Ful Pack', ?, 1, ?, ?, 1, 'THB', 10000, 10000, 285714, 10000, 285714, 'PAID', ?, 'cli', 0, ?, 'sys:test', 'sys:test')`,
		drawID, fmt.Sprintf("DRWFUL%d", tag), userID, packID, poolID, fmt.Sprintf("%064d", tag+5000), seedID, fmt.Sprintf("%064x", tag+5000), fmt.Sprintf("idem_drw_ful_%d", tag))

	insertVault := func(id idgen.ID, nonce uint64, src string) {
		hp, hq, qr := 1, 0, 0
		if src == "PREORDER_QUOTA" {
			hp, hq, qr = 0, 1, 1
		}
		exec(`INSERT INTO br_vault_items (
			id, item_no, site_code, owner_user_id, sku_id, warehouse_id, sku_code, sku_name, ip_code, sku_type,
			source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
			supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
			status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
			currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
			compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd, item_snapshot_json, create_by, update_by
		) VALUES (?, ?, 'TH', ?, ?, ?, 'SKU-FUL', 'Charizard PSA 10', 'PKM', 'GRADED_CARD',
			?, ?, ?, 'GRAIL', 1, ?, ?, ?, ?, ?, 'KEPT', 'PAID', 1, ?, 0, 'THB', 10000, 9000, 9300, 257142, 285714,
			JSON_OBJECT('shipping_billing_mode','SLOT_BOX','slot_units',5,'front_image_url','perm/c.webp'), 'sys:test', 'sys:test')`,
			id, fmt.Sprintf("VLTFUL%d", id), userID, skuID, whID, drawID, poolID, seedID, nonce, src, qr, hp, hq, now.Add(7*24*time.Hour))
	}

	gen, _ := idgen.NewGenerator(4)
	cryptoBox, _ := shipping.NewCryptoBox("local", "", "", "")
	vd := vaultdisp.NewService()
	shipSvc := shipping.NewService(db, stubCfg{}, stubPayinHub{}, vd, cryptoBox, gen, clk)
	logiStub := &stubBlindLogistics{}
	fulSvc := fulfillment.NewService(db, stubCfg{}, logiStub, vd, gen, clk)

	boxFee := int64(4500)
	_, err := shipSvc.SaveShippingZones(ctx, "TH", shipping.SaveZonesRequest{
		WarehouseID: whID,
		Zones: []shipping.ZoneSaveItem{{
			ZoneCode: "BKK", ZoneName: "BKK", PostalStart: "10000", PostalEnd: "12999",
			BoxSlotCapacity: 15, CardBoxFeeMinor: &boxFee, InsuranceRateBps: 150, InsuranceMinMinor: 1000, IsActive: true,
		}},
	}, "op:1")
	if err != nil {
		t.Fatal(err)
	}
	addr, err := shipSvc.CreatePlayerAddress(ctx, "TH", userID, "U1", shipping.UpsertAddressInput{
		PostalCode: "10110", Label: "Home", IsDefault: true,
		Payload: shipping.AddressPayload{RecipientName: "Ful P1", Phone: "+66822223333", AddressLine1: "88 Rama IX", City: "BKK", StateProvince: "BKK", CountryCode: "TH"},
	})
	if err != nil {
		t.Fatal(err)
	}

	// === Scenario 1: Parcel with 2 PREORDER items -> 1st arrives (parcel MUST stay AWAITING_PROCUREMENT) -> 2nd arrives (unlocks UNREDEEMED) -> Redeem -> Ship ===
	v1, v2 := idgen.ID(950000+tag*10+1), idgen.ID(950000+tag*10+2)
	insertVault(v1, 1, "PREORDER_QUOTA")
	insertVault(v2, 2, "PREORDER_QUOTA")

	q1, err := shipSvc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{v1, v2}, AddressID: addr.ID})
	if err != nil {
		t.Fatal(err)
	}
	p1, err := shipSvc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_p1_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs: []idgen.ID{v1, v2}, AddressID: addr.ID, ExpectedQuoteDigest: q1.QuoteDigest, ChannelCode: "TH_PROMPTPAY",
	})
	if err != nil {
		t.Fatal(err)
	}
	// Simulate shipping payment settled
	if _, err := shipSvc.ProcessShippingPaymentCallback(ctx, cashier.PaymentAttempt{
		ID: *p1.Parcel.PaymentAttemptID, AttemptNo: p1.AttemptNo, SiteCode: "TH", UserID: userID, Purpose: cashier.PurposeShippingFee,
	}, cashier.PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: fmt.Sprintf("TX_P1_%d", tag), AttemptNo: p1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY", WireCurrency: "THB", WireAmountMinor: p1.Parcel.PayableFeeMinor, Status: "SUCCEEDED",
	}, now); err != nil {
		t.Fatalf("ProcessShippingPaymentCallback failed: %v", err)
	}

	tasks, err := fulSvc.ListProcurementTasks(ctx, "TH", "active", 50)
	if err != nil {
		t.Fatal(err)
	}
	var p1Tasks []fulfillment.ProcurementTask
	for _, tk := range tasks {
		if tk.ParcelID == p1.Parcel.ID {
			p1Tasks = append(p1Tasks, tk)
		}
	}
	if len(p1Tasks) != 2 {
		t.Fatalf("expected 2 procurement tasks for p1, got %d", len(p1Tasks))
	}

	// Buy & arrive task 1 -> parcel MUST STILL be AWAITING_PROCUREMENT!
	if _, err := fulSvc.ConfirmTaskBought(ctx, "TH", p1Tasks[0].ID, fulfillment.ConfirmBoughtRequest{ActualPurchaseMinor: 9500}, "op:1"); err != nil {
		t.Fatal(err)
	}
	cert1 := fmt.Sprintf("99%06d", tag%1000000)
	if _, err := fulSvc.ConfirmTaskArrival(ctx, "TH", p1Tasks[0].ID, fulfillment.ConfirmArrivalRequest{VerifiedCertNo: cert1, VerifiedCheck: true}, "op:1"); err != nil {
		t.Fatal(err)
	}
	p1After1, _ := shipSvc.GetParcelSummaryByID(ctx, userID, p1.Parcel.ID)
	if p1After1.Status != shipping.ParcelAwaitingProcurement {
		t.Fatalf("parcel unlocked prematurely after only 1/2 items arrived: %s", p1After1.Status)
	}

	// Buy task 2 -> duplicate cert MUST be rejected -> unique cert unlocks parcel to UNREDEEMED
	if _, err := fulSvc.ConfirmTaskBought(ctx, "TH", p1Tasks[1].ID, fulfillment.ConfirmBoughtRequest{ActualPurchaseMinor: 9600}, "op:1"); err != nil {
		t.Fatal(err)
	}
	if _, err := fulSvc.ConfirmTaskArrival(ctx, "TH", p1Tasks[1].ID, fulfillment.ConfirmArrivalRequest{VerifiedCertNo: cert1, VerifiedCheck: true}, "op:1"); !errors.Is(err, fulfillment.ErrDuplicateCertNo) {
		t.Fatalf("expected ErrDuplicateCertNo, got %v", err)
	}
	cert2 := fmt.Sprintf("88%06d", tag%1000000)
	if _, err := fulSvc.ConfirmTaskArrival(ctx, "TH", p1Tasks[1].ID, fulfillment.ConfirmArrivalRequest{VerifiedCertNo: cert2, VerifiedCheck: true}, "op:1"); err != nil {
		t.Fatal(err)
	}
	p1Ready, _ := shipSvc.GetParcelSummaryByID(ctx, userID, p1.Parcel.ID)
	if p1Ready.Status != shipping.ParcelUnredeemed {
		t.Fatalf("expected parcel UNREDEEMED after 2/2 arrived, got %s", p1Ready.Status)
	}

	// Redeem blind-3PL twice (idempotent) -> Confirm Shipped -> PARCEL_SHIPPED outbox
	r1, err := fulSvc.DispatchBlind3PLRedeem(ctx, "TH", p1.Parcel.ID, "op:1")
	if err != nil || r1.ClaimStatus != "REDEEMED" {
		t.Fatalf("redeem failed: err=%v res=%+v", err, r1)
	}
	if _, err := fulSvc.DispatchBlind3PLRedeem(ctx, "TH", p1.Parcel.ID, "op:1"); err != nil {
		t.Fatalf("idempotent second redeem failed: %v", err)
	}
	shipped, err := fulSvc.ConfirmParcelShipped(ctx, "TH", p1.Parcel.ID, fulfillment.ConfirmShippedRequest{
		TrackingNo: "THFLASH123456789", CarrierCode: "TH_FLASH", ActualCarrierCostMinor: 4200, CarrierCostCurrency: "THB",
	}, "op:1")
	if err != nil || shipped.Status != shipping.ParcelShipped || shipped.TrackingNo != "THFLASH123456789" {
		t.Fatalf("ConfirmParcelShipped failed: err=%v p=%+v", err, shipped)
	}
	var outboxCnt int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_outbox_events WHERE event_type = 'PARCEL_SHIPPED' AND aggregate_id = ?`, p1.Parcel.ParcelRef).Scan(&outboxCnt); err != nil || outboxCnt != 1 {
		t.Fatalf("expected 1 PARCEL_SHIPPED outbox event, got cnt=%d err=%v", outboxCnt, err)
	}

	// === Scenario 2: Shortage -> Player chooses CREDIT (T0-1 wallet first, fresh_paid stays 0, max(frozen,live)=15000) ===
	v3 := idgen.ID(950000 + tag*10 + 3)
	insertVault(v3, 3, "PREORDER_QUOTA")
	q2, err := shipSvc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{v3}, AddressID: addr.ID})
	if err != nil {
		t.Fatal(err)
	}
	p2, err := shipSvc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_p2_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs: []idgen.ID{v3}, AddressID: addr.ID, ExpectedQuoteDigest: q2.QuoteDigest, ChannelCode: "TH_PROMPTPAY",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := shipSvc.ProcessShippingPaymentCallback(ctx, cashier.PaymentAttempt{
		ID: *p2.Parcel.PaymentAttemptID, AttemptNo: p2.AttemptNo, SiteCode: "TH", UserID: userID, Purpose: cashier.PurposeShippingFee,
	}, cashier.PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: fmt.Sprintf("TX_P2_%d", tag), AttemptNo: p2.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY", WireCurrency: "THB", WireAmountMinor: p2.Parcel.PayableFeeMinor, Status: "SUCCEEDED",
	}, now); err != nil {
		t.Fatal(err)
	}
	var p2TaskID idgen.ID
	if err := db.QueryRowContext(ctx, `SELECT id FROM br_procurement_tasks WHERE parcel_id = ? LIMIT 1`, p2.Parcel.ID).Scan(&p2TaskID); err != nil {
		t.Fatal(err)
	}
	payable2, err := fulSvc.ReportTaskShortage(ctx, "TH", p2TaskID, fulfillment.ReportShortageRequest{Reason: "MARKET_OOS"}, "op:1")
	if err != nil {
		t.Fatalf("ReportTaskShortage failed: %v", err)
	}
	if payable2.AmountMinor != 15000 {
		t.Fatalf("expected max(frozen 10000, live 15000) = 15000, got %d", payable2.AmountMinor)
	}
	creditRes, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p2.Parcel.ID, "U1", fmt.Sprintf("idem_c2_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable2.ID, Choice: fulfillment.ChoiceCredit,
	})
	if err != nil {
		t.Fatalf("SubmitShortageChoice(CREDIT) failed: %v", err)
	}
	if !creditRes.ParcelCancelled || creditRes.CreditedMinor != 15000 || creditRes.Payable.FreightRefundMinor+creditRes.Payable.InsuranceRefundMinor != p2.Parcel.PayableFeeMinor {
		t.Fatalf("unexpected CREDIT shortage result: %+v", creditRes)
	}
	var paidBal, freshPaid int64
	if err := db.QueryRowContext(ctx, `SELECT paid_balance_minor, fresh_paid_remaining_minor FROM br_wallet_accounts WHERE user_id = ?`, userID).Scan(&paidBal, &freshPaid); err != nil {
		t.Fatal(err)
	}
	if paidBal != 15000 || freshPaid != 0 {
		t.Fatalf("expected paid=15000 and fresh_paid=0 (never increments fresh_paid!), got paid=%d fresh=%d", paidBal, freshPaid)
	}

	// === Scenario 3: Shortage -> Player chooses CASH -> links br_buyback_orders.payable_id -> cashout callback marks PAID ===
	v4 := idgen.ID(950000 + tag*10 + 4)
	insertVault(v4, 4, "PREORDER_QUOTA")
	q3, _ := shipSvc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{v4}, AddressID: addr.ID})
	p3, _ := shipSvc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_p3_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs: []idgen.ID{v4}, AddressID: addr.ID, ExpectedQuoteDigest: q3.QuoteDigest, ChannelCode: "TH_PROMPTPAY",
	})
	_, _ = shipSvc.ProcessShippingPaymentCallback(ctx, cashier.PaymentAttempt{
		ID: *p3.Parcel.PaymentAttemptID, AttemptNo: p3.AttemptNo, SiteCode: "TH", UserID: userID, Purpose: cashier.PurposeShippingFee,
	}, cashier.PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: fmt.Sprintf("TX_P3_%d", tag), AttemptNo: p3.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY", WireCurrency: "THB", WireAmountMinor: p3.Parcel.PayableFeeMinor, Status: "SUCCEEDED",
	}, now)
	var p3TaskID idgen.ID
	_ = db.QueryRowContext(ctx, `SELECT id FROM br_procurement_tasks WHERE parcel_id = ? LIMIT 1`, p3.Parcel.ID).Scan(&p3TaskID)
	payable3, err := fulSvc.ReportTaskShortage(ctx, "TH", p3TaskID, fulfillment.ReportShortageRequest{Reason: "OOS_CASH"}, "op:1")
	if err != nil {
		t.Fatal(err)
	}
	cashRes, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p3.Parcel.ID, "U1", fmt.Sprintf("idem_c3_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable3.ID, Choice: fulfillment.ChoiceCash, PayoutAccountID: &accID,
	})
	if err != nil {
		t.Fatalf("SubmitShortageChoice(CASH) failed: %v", err)
	}
	if cashRes.PayoutOrderNo == "" || cashRes.Payable.PayoutOrderID == nil {
		t.Fatalf("expected linked 0-fee buyback order, got %+v", cashRes)
	}
	// Verify cashout terminal callback settles payable to PAID & deducts hold_payables_micro_usd without double stock release
	var legID idgen.ID
	var legNo string
	_ = db.QueryRowContext(ctx, `SELECT id, leg_no FROM br_payout_legs WHERE order_id = ?`, *cashRes.Payable.PayoutOrderID).Scan(&legID, &legNo)
	// Move order/leg into settling & prepare attempt, then apply callback through cashout MySQLRepository
	exec(`UPDATE br_buyback_orders SET status = 'CASHOUT_SETTLING', first_dispatched_at = ? WHERE id = ?`, now, *cashRes.Payable.PayoutOrderID)
	exec(`UPDATE br_payout_legs SET status = 'READY_DISPATCH' WHERE id = ?`, legID)
	coRepo := cashout.NewMySQLRepository(db, vd)
	prep, ok, err := coRepo.PrepareLegDispatchTx(ctx, *cashRes.Payable.PayoutOrderID, legID, false, "MOCK_PAYOUT", gen.NextID, "sys:test", now)
	if err != nil || !ok {
		t.Fatalf("PrepareLegDispatchTx for shortage cash payout failed: ok=%v err=%v", ok, err)
	}
	cbRes, err := coRepo.ApplyAttemptCallbackTx(ctx, cashout.PayoutCallbackMessage{
		ProviderCode:      "MOCK_PAYOUT",
		ProviderRequestNo: prep.ProviderRequestNo,
		ProviderTxID:      fmt.Sprintf("TX_COMP_%d", tag),
		SiteCode:          "TH",
		Rail:              "FIAT",
		WireCurrency:      "THB",
		WireAmountMinor:   15000,
		Status:            "SUCCEEDED",
	}, gen.NextID, "sys:test", now)
	if err != nil || cbRes.OrderStatus != cashout.OrderCompleted {
		t.Fatalf("ApplyAttemptCallbackTx for shortage cash payout failed: err=%v res=%+v", err, cbRes)
	}
	var finalPaySt string
	if err := db.QueryRowContext(ctx, `SELECT status FROM br_compensation_payables WHERE id = ?`, payable3.ID).Scan(&finalPaySt); err != nil || finalPaySt != "PAID" {
		t.Fatalf("expected br_compensation_payables status PAID after cashout callback, got %q err=%v", finalPaySt, err)
	}

	// === Scenario 4: Shortage CASH rejected when FIAT rail cover < 110% (503 SOLVENCY_GUARD_HOLD) + clean rollback ===
	v5 := idgen.ID(950000 + tag*10 + 5)
	insertVault(v5, 5, "PREORDER_QUOTA")
	exec(`UPDATE br_inv_futures_quota_ledger SET quota_granted = quota_granted + 2 WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = 1`, whID, skuID)
	q4, err := shipSvc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{v5}, AddressID: addr.ID})
	if err != nil {
		t.Fatal(err)
	}
	p4, err := shipSvc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_p4_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs: []idgen.ID{v5}, AddressID: addr.ID, ExpectedQuoteDigest: q4.QuoteDigest, ChannelCode: "TH_PROMPTPAY",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := shipSvc.ProcessShippingPaymentCallback(ctx, cashier.PaymentAttempt{
		ID: *p4.Parcel.PaymentAttemptID, AttemptNo: p4.AttemptNo, SiteCode: "TH", UserID: userID, Purpose: cashier.PurposeShippingFee,
	}, cashier.PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: fmt.Sprintf("TX_P4_%d", tag), AttemptNo: p4.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY", WireCurrency: "THB", WireAmountMinor: p4.Parcel.PayableFeeMinor, Status: "SUCCEEDED",
	}, now); err != nil {
		t.Fatal(err)
	}
	var p4TaskID idgen.ID
	if err := db.QueryRowContext(ctx, `SELECT id FROM br_procurement_tasks WHERE parcel_id = ? LIMIT 1`, p4.Parcel.ID).Scan(&p4TaskID); err != nil {
		t.Fatal(err)
	}
	payable4, err := fulSvc.ReportTaskShortage(ctx, "TH", p4TaskID, fulfillment.ReportShortageRequest{Reason: "OOS_COVER_TEST"}, "op:1")
	if err != nil {
		t.Fatal(err)
	}
	// Temporarily drop FIAT unencumbered reserve to 0 so Cover < 110%
	var origFiatRes int64
	if err := db.QueryRowContext(ctx, `SELECT unencumbered_reserve_micro_usd FROM br_rail_cover_buckets WHERE site_code = 'TH' AND rail = 'FIAT'`).Scan(&origFiatRes); err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE br_rail_cover_buckets SET unencumbered_reserve_micro_usd = 0 WHERE site_code = 'TH' AND rail = 'FIAT'`)
	if _, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p4.Parcel.ID, "U1", fmt.Sprintf("idem_c4_fail_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable4.ID, Choice: fulfillment.ChoiceCash, PayoutAccountID: &accID,
	}); !errors.Is(err, fulfillment.ErrSolvencyGuardHold) {
		exec(`UPDATE br_rail_cover_buckets SET unencumbered_reserve_micro_usd = ? WHERE site_code = 'TH' AND rail = 'FIAT'`, origFiatRes)
		t.Fatalf("expected ErrSolvencyGuardHold when FIAT reserve is 0, got %v", err)
	}
	// Restore FIAT reserve and verify rollback kept vault item SHIP_LOCKED & payable AWAITING_CHOICE
	exec(`UPDATE br_rail_cover_buckets SET unencumbered_reserve_micro_usd = ? WHERE site_code = 'TH' AND rail = 'FIAT'`, origFiatRes)
	var v5Status, p4PaySt string
	_ = db.QueryRowContext(ctx, `SELECT status FROM br_vault_items WHERE id = ?`, v5).Scan(&v5Status)
	_ = db.QueryRowContext(ctx, `SELECT status FROM br_compensation_payables WHERE id = ?`, payable4.ID).Scan(&p4PaySt)
	if v5Status != "SHIP_LOCKED" || p4PaySt != "AWAITING_CHOICE" {
		t.Fatalf("expected clean rollback after ErrSolvencyGuardHold, got vault=%s payable=%s", v5Status, p4PaySt)
	}

	// === Scenario 5: CASH choice -> cashout CancelOrderTx reverts payable to AWAITING_CHOICE without corrupting inflight_payouts -> retry CREDIT cleanly ===
	cashRes4, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p4.Parcel.ID, "U1", fmt.Sprintf("idem_c4_cash_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable4.ID, Choice: fulfillment.ChoiceCash, PayoutAccountID: &accID,
	})
	if err != nil || cashRes4.Payable.PayoutOrderID == nil {
		t.Fatalf("SubmitShortageChoice(CASH) after reserve restored failed: err=%v res=%+v", err, cashRes4)
	}
	var inflightBefore, holdBefore, railComBefore int64
	_ = db.QueryRowContext(ctx, `SELECT inflight_payouts_micro_usd, hold_payables_micro_usd FROM br_treasury_solvency WHERE site_code = 'TH'`).Scan(&inflightBefore, &holdBefore)
	_ = db.QueryRowContext(ctx, `SELECT committed_liability_micro_usd FROM br_rail_cover_buckets WHERE site_code = 'TH' AND rail = 'FIAT'`).Scan(&railComBefore)

	if _, err := coRepo.CancelOrderTx(ctx, "TH", userID, *cashRes4.Payable.PayoutOrderID, "PLAYER_CANCEL_COMP", "usr:U1", gen.NextID, now); err != nil {
		t.Fatalf("CancelOrderTx on shortage cashout order failed: %v", err)
	}
	var inflightAfter, holdAfter, railComAfter int64
	_ = db.QueryRowContext(ctx, `SELECT inflight_payouts_micro_usd, hold_payables_micro_usd FROM br_treasury_solvency WHERE site_code = 'TH'`).Scan(&inflightAfter, &holdAfter)
	_ = db.QueryRowContext(ctx, `SELECT committed_liability_micro_usd FROM br_rail_cover_buckets WHERE site_code = 'TH' AND rail = 'FIAT'`).Scan(&railComAfter)
	if inflightAfter != inflightBefore || holdAfter != holdBefore || railComAfter >= railComBefore {
		t.Fatalf("unexpected solvency after shortage cashout cancel: inflight %d->%d hold %d->%d railCom %d->%d",
			inflightBefore, inflightAfter, holdBefore, holdAfter, railComBefore, railComAfter)
	}
	var revertedSt, revertedChoice string
	_ = db.QueryRowContext(ctx, `SELECT status, choice FROM br_compensation_payables WHERE id = ?`, payable4.ID).Scan(&revertedSt, &revertedChoice)
	if revertedSt != "AWAITING_CHOICE" || revertedChoice != "PENDING" {
		t.Fatalf("expected reverted payable AWAITING_CHOICE/PENDING, got %s/%s", revertedSt, revertedChoice)
	}
	// Retry ChoiceCash first (verifies uq_buyback_payable_id is cleared on cancelled order so retrying CASH works!)
	retryCash, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p4.Parcel.ID, "U1", fmt.Sprintf("idem_c4_retry_cash_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable4.ID, Choice: fulfillment.ChoiceCash, PayoutAccountID: &accID,
	})
	if err != nil || retryCash.Payable.PayoutOrderID == nil || *retryCash.Payable.PayoutOrderID == *cashRes4.Payable.PayoutOrderID {
		t.Fatalf("retry SubmitShortageChoice(CASH) after cancel failed: err=%v res=%+v", err, retryCash)
	}
	// Cancel second CASH order too, then re-submit as CREDIT (must succeed without double-refunding parcel or double-releasing quota!)
	if _, err := coRepo.CancelOrderTx(ctx, "TH", userID, *retryCash.Payable.PayoutOrderID, "PLAYER_CANCEL_COMP_2", "usr:U1", gen.NextID, now); err != nil {
		t.Fatalf("second CancelOrderTx on shortage cashout order failed: %v", err)
	}
	retryCredit, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p4.Parcel.ID, "U1", fmt.Sprintf("idem_c4_retry_credit_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable4.ID, Choice: fulfillment.ChoiceCredit,
	})
	if err != nil || retryCredit.CreditedMinor != 15000 {
		t.Fatalf("retry SubmitShortageChoice(CREDIT) after cancel failed: err=%v res=%+v", err, retryCredit)
	}
	// Idempotent replay with same key returns clean replay
	replayCredit, err := fulSvc.SubmitShortageChoice(ctx, "TH", userID, p4.Parcel.ID, "U1", fmt.Sprintf("idem_c4_retry_credit_%d", tag), fulfillment.ShortageChoiceRequest{
		PayableID: payable4.ID, Choice: fulfillment.ChoiceCredit,
	})
	if err != nil || replayCredit.Payable.Status != fulfillment.CompCreditSettled {
		t.Fatalf("idempotent replay of SubmitShortageChoice failed: err=%v res=%+v", err, replayCredit)
	}
}
