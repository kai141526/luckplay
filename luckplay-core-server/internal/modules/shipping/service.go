package shipping

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"luckplay-core-server/internal/platform/deadline"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

type SiteContext struct {
	SiteCode        string
	Currency        string
	DisplaySymbol   string
	DisplayDecimals uint8
	IANATimezone    string
}

type ConfigProvider interface {
	GetActiveSite(ctx context.Context, siteCode string) (SiteContext, error)
	GetActiveTopupPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.TopupPolicyConfig, bool, error)
	GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.FXSnapshot, bool, error)
}

type Service struct {
	db          *sql.DB
	cfg         ConfigProvider
	hub         cashier.PayinHubClient
	vaultDisp   *vaultdisp.Service
	crypto      *CryptoBox
	idGen       *idgen.Generator
	clock       func() time.Time
	benefitPort mktport.ShippingBenefitPort
}

func (s *Service) SetBenefitPort(p mktport.ShippingBenefitPort) {
	s.benefitPort = p
}

func NewService(db *sql.DB, cfg ConfigProvider, hub cashier.PayinHubClient, vd *vaultdisp.Service, crypto *CryptoBox, idGen *idgen.Generator, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if vd == nil {
		vd = vaultdisp.NewService()
	}
	return &Service{
		db:        db,
		cfg:       cfg,
		hub:       hub,
		vaultDisp: vd,
		crypto:    crypto,
		idGen:     idGen,
		clock:     clock,
	}
}

func (s *Service) Crypto() *CryptoBox { return s.crypto }

type parsedItemSnapshot struct {
	ShippingBillingMode string `json:"shipping_billing_mode"`
	SlotUnits           uint8  `json:"slot_units"`
	PieceUnits          uint8  `json:"piece_units"`
	FrontImageURL       string `json:"front_image_url"`
}

func parseVaultItemCalcInput(it vaultdisp.VaultItem) (calculator.QuoteItemInput, string) {
	var snap parsedItemSnapshot
	_ = json.Unmarshal(it.ItemSnapshotJSON, &snap)

	mode := strings.ToUpper(strings.TrimSpace(snap.ShippingBillingMode))
	slots := snap.SlotUnits
	pieces := snap.PieceUnits
	if mode == "" {
		switch string(it.SKUType) {
		case "SEALED_BOX", "SEALED_CASE":
			mode = calculator.BillingModePerPiece
			if pieces == 0 {
				pieces = 1
			}
		case "GRADED_CARD", "SEALED_PACK":
			mode = calculator.BillingModeSlotBox
			if slots == 0 {
				slots = 5
			}
		default:
			mode = calculator.BillingModeSlotBox
			if slots == 0 {
				slots = 1
			}
		}
	}
	if mode == calculator.BillingModePerPiece {
		slots = 0
		if pieces == 0 {
			pieces = 1
		}
	} else {
		pieces = 0
		if slots == 0 {
			if string(it.SKUType) == "GRADED_CARD" || string(it.SKUType) == "SEALED_PACK" {
				slots = 5
			} else {
				slots = 1
			}
		}
	}

	return calculator.QuoteItemInput{
		VaultItemID:    it.ID,
		Version:        it.Version,
		SiteCode:       it.SiteCode,
		WarehouseID:    it.WarehouseID,
		SKUCode:        it.SKUCode,
		SKUName:        it.SKUName,
		SKUType:        string(it.SKUType),
		BillingMode:    mode,
		SlotUnits:      slots,
		PieceUnits:     pieces,
		FrozenFMVMinor: int64(it.FrozenFMVMinor),
		SupplySource:   string(it.SupplySource),
	}, snap.FrontImageURL
}

func dedupeSortIDs(ids []idgen.ID) []idgen.ID {
	if len(ids) == 0 {
		return nil
	}
	cp := make([]idgen.ID, 0, len(ids))
	seen := make(map[idgen.ID]struct{}, len(ids))
	for _, id := range ids {
		if id == 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		cp = append(cp, id)
	}
	sort.Slice(cp, func(i, j int) bool { return cp[i] < cp[j] })
	return cp
}

func checkPhysicalShipKillSwitchTx(ctx context.Context, tx *sql.Tx, siteCode string) error {
	rows, err := tx.QueryContext(ctx, `
		SELECT switch_key, is_tripped
		FROM sys_kill_switches
		WHERE site_code IN ('GLOBAL', ?) AND switch_key IN ('GLOBAL_WRITE', 'PHYSICAL_SHIP') AND is_delete = 0`,
		siteCode)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var k string
		var tripped uint8
		if err := rows.Scan(&k, &tripped); err != nil {
			return err
		}
		if tripped == 1 && (k == "GLOBAL_WRITE" || k == "PHYSICAL_SHIP") {
			return ErrPhysicalShipPaused
		}
	}
	return rows.Err()
}

func generateRef(prefix string, nowUTC time.Time) (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%s%s", prefix, nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

// QuoteShipping (S5.2) computes an authoritative shipping quote for selected vault items and saved address.
func (s *Service) QuoteShipping(ctx context.Context, siteCode string, userID idgen.ID, req QuoteRequest) (calculator.QuoteResult, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	itemIDs := dedupeSortIDs(req.VaultItemIDs)
	if len(itemIDs) == 0 {
		return calculator.QuoteResult{}, calculator.ErrEmptySelection
	}
	if len(itemIDs) > calculator.MaxItemsPerParcel {
		return calculator.QuoteResult{}, calculator.ErrTooManyItems
	}
	if req.AddressID == 0 {
		return calculator.QuoteResult{}, fmt.Errorf("%w: address_id is required", ErrInvalidInput)
	}
	now := s.clock().UTC()

	// Load address
	var postalCode string
	if err := s.db.QueryRowContext(ctx, `
		SELECT postal_code FROM bd_user_addresses
		WHERE id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`,
		req.AddressID, userID, siteCode).Scan(&postalCode); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return calculator.QuoteResult{}, ErrAddressNotFound
		}
		return calculator.QuoteResult{}, err
	}

	// Load vault items (read-only)
	items, err := s.loadVaultItemsReadOnly(ctx, siteCode, userID, itemIDs)
	if err != nil {
		return calculator.QuoteResult{}, err
	}
	if len(items) != len(itemIDs) {
		return calculator.QuoteResult{}, ErrVaultItemNotShippable
	}

	calcItems := make([]calculator.QuoteItemInput, 0, len(items))
	whID := items[0].WarehouseID
	for _, it := range items {
		if err := validateItemShippable(it, now); err != nil {
			return calculator.QuoteResult{}, err
		}
		if it.WarehouseID != whID || !strings.EqualFold(it.SiteCode, siteCode) {
			return calculator.QuoteResult{}, calculator.ErrMultiWarehouseSplit
		}
		ci, _ := parseVaultItemCalcInput(it)
		calcItems = append(calcItems, ci)
	}

	zones, _, _, err := s.ListShippingZones(ctx, siteCode, whID, false)
	if err != nil {
		return calculator.QuoteResult{}, err
	}
	rules := make([]calculator.ZoneRule, len(zones))
	for i, z := range zones {
		rules[i] = z.ToCalcRule()
	}
	matchedZone, err := calculator.MatchUniqueZone(rules, postalCode)
	if err != nil {
		return calculator.QuoteResult{}, err
	}
	var vIn *calculator.VoucherInput
	if req.VoucherID != nil && *req.VoucherID != 0 {
		if s.benefitPort == nil {
			return calculator.QuoteResult{}, fmt.Errorf("%w: shipping voucher service unavailable", ErrInvalidInput)
		}
		baseQuote, err := calculator.ComputeQuote(postalCode, matchedZone, calcItems, nil)
		if err != nil {
			return calculator.QuoteResult{}, err
		}
		var boxFeeUnit int64
		if baseQuote.CardBoxFeeUnitMinor != nil {
			boxFeeUnit = *baseQuote.CardBoxFeeUnitMinor
		}
		pv, err := s.benefitPort.PreviewShippingVoucher(ctx, siteCode, userID, *req.VoucherID, int(baseQuote.BoxCount), boxFeeUnit, now)
		if err != nil {
			return calculator.QuoteResult{}, err
		}
		exp := pv.ExpiresAtUTC
		vIn = &calculator.VoucherInput{
			VoucherID:        pv.VoucherID,
			OneBoxFree:       pv.OneBoxFree,
			MaxDiscountMinor: pv.MaxCapMinor,
			ExpiresAt:        &exp,
		}
	}
	return calculator.ComputeQuote(postalCode, matchedZone, calcItems, vIn)
}

func validateItemShippable(it vaultdisp.VaultItem, nowUTC time.Time) error {
	if it.Status != vaultdisp.StatusKept {
		return ErrVaultItemNotShippable
	}
	if err := vaultdisp.ValidateDispositionAction(it, vaultdisp.StatusShipLocked, nowUTC); err != nil {
		if errors.Is(err, vaultdisp.ErrFreeLockedDenied) {
			return ErrVaultItemLockedPromo
		}
		if errors.Is(err, vaultdisp.ErrShipWindowExpired) {
			return ErrVaultItemShipExpired
		}
		return ErrVaultItemNotShippable
	}
	return nil
}

func (s *Service) loadVaultItemsReadOnly(ctx context.Context, siteCode string, userID idgen.ID, sortedIDs []idgen.ID) ([]vaultdisp.VaultItem, error) {
	placeholders := make([]string, len(sortedIDs))
	args := make([]any, 0, len(sortedIDs)+2)
	args = append(args, siteCode, userID)
	for i, id := range sortedIDs {
		placeholders[i] = "?"
		args = append(args, id)
	}
	query := `
		SELECT id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
		       sku_code, sku_name, ip_code, sku_type,
		       source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
		       supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
		       status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
		       currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
		       compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
		       item_snapshot_json, disposed_ref, disposed_at, version,
		       create_by, update_by, created_at, updated_at
		FROM br_vault_items
		WHERE site_code = ? AND owner_user_id = ? AND is_delete = 0 AND id IN (` + strings.Join(placeholders, ",") + `)
		ORDER BY id ASC`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]vaultdisp.VaultItem, 0, len(sortedIDs))
	for rows.Next() {
		it, err := vaultdisp.ScanVaultItem(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// CreateParcel (S5.3) atomically locks vault items, verifies authoritative shipping quote_digest,
// seals the warehouse X25519 blind envelope, and either:
// - transitions 0-payable parcels directly to UNREDEEMED / AWAITING_PROCUREMENT (+ procurement tasks), or
// - initiates an external cash SHIPPING_FEE payment attempt via external-hub (:18712) using §5.10 3-phase lock-free flow.
func (s *Service) CreateParcel(ctx context.Context, siteCode string, userID idgen.ID, publicUID, idempotencyKey string, req CreateParcelRequest) (CreateParcelResponse, error) {
	idem := strings.TrimSpace(idempotencyKey)
	if idem == "" {
		return CreateParcelResponse{}, ErrIdempotencyKeyRequired
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	itemIDs := dedupeSortIDs(req.VaultItemIDs)
	if len(itemIDs) == 0 {
		return CreateParcelResponse{}, calculator.ErrEmptySelection
	}
	if len(itemIDs) > calculator.MaxItemsPerParcel {
		return CreateParcelResponse{}, calculator.ErrTooManyItems
	}
	if req.AddressID == 0 || strings.TrimSpace(req.ExpectedQuoteDigest) == "" {
		return CreateParcelResponse{}, fmt.Errorf("%w: address_id and expected_quote_digest are required", ErrInvalidInput)
	}

	// Fast idempotency replay check before locking (P2-1: verify payload match & in-progress guard)
	if existing, ok, err := s.findParcelByIdempotency(ctx, userID, idem, itemIDs); err != nil {
		return CreateParcelResponse{}, err
	} else if ok {
		return CreateParcelResponse{
			Parcel:     existing,
			CashierURL: existing.CashierURL,
			AttemptNo:  existing.PaymentAttemptNo,
		}, nil
	}

	now := s.clock().UTC()
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return CreateParcelResponse{}, ErrSiteUnavailable
	}

	// Pre-read topup policy & FX rate for optional positive external cash payment (never touches wallet balances!)
	topupPol, topupOK, err := s.cfg.GetActiveTopupPolicy(ctx, siteCode, now)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	fxSnap, fxOK, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return CreateParcelResponse{}, err
	}

	// Pre-read warehouseID to lock zones cleanly in T0-1 Layer 2 BEFORE Layer 3 vault items
	preItems, err := s.loadVaultItemsReadOnly(ctx, siteCode, userID, itemIDs)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	if len(preItems) != len(itemIDs) {
		return CreateParcelResponse{}, ErrVaultItemNotShippable
	}
	whID := preItems[0].WarehouseID
	for _, it := range preItems {
		if it.WarehouseID != whID || !strings.EqualFold(it.SiteCode, siteCode) {
			return CreateParcelResponse{}, calculator.ErrMultiWarehouseSplit
		}
	}

	actor := "usr:" + strings.TrimSpace(publicUID)

	// Phase 1: Atomic DB transaction in strict T0-1 lock order
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return CreateParcelResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := checkPhysicalShipKillSwitchTx(ctx, tx, siteCode); err != nil {
		return CreateParcelResponse{}, err
	}

	// [T0-1 Layer 1] Lock bd_users(id)
	var isFrozen uint8
	var userSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code, is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&userSite, &isFrozen); err != nil {
		return CreateParcelResponse{}, err
	}
	if isFrozen == 1 {
		return CreateParcelResponse{}, ErrAccountFrozen
	}
	if !strings.EqualFold(userSite, siteCode) {
		return CreateParcelResponse{}, ErrSiteUnavailable
	}

	// Re-check idempotency inside lock (P2-1: check payload conflict & INITIATED in-progress)
	var dupParcelID idgen.ID
	if err := tx.QueryRowContext(ctx, `SELECT id FROM br_shipment_parcels WHERE user_id = ? AND idempotency_key = ? AND is_delete = 0 LIMIT 1`, userID, idem).Scan(&dupParcelID); err == nil {
		_ = tx.Rollback()
		p, ok, err := s.findParcelByIdempotency(ctx, userID, idem, itemIDs)
		if err != nil {
			return CreateParcelResponse{}, err
		}
		if ok {
			return CreateParcelResponse{Parcel: p, CashierURL: p.CashierURL, AttemptNo: p.PaymentAttemptNo}, nil
		}
		return CreateParcelResponse{}, ErrIdempotencyConflict
	} else if !errors.Is(err, sql.ErrNoRows) {
		return CreateParcelResponse{}, err
	}

	// [T0-1 Layer 2] Lock address & active shipping zones for (site_code, warehouse_id) in id ASC
	var postalCode string
	var addrBlob []byte
	if err := tx.QueryRowContext(ctx, `
		SELECT postal_code, cipher_blob FROM bd_user_addresses
		WHERE id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
		req.AddressID, userID, siteCode).Scan(&postalCode, &addrBlob); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CreateParcelResponse{}, ErrAddressNotFound
		}
		return CreateParcelResponse{}, err
	}
	addrPayload, err := s.crypto.DecryptAddress(siteCode, userID, addrBlob)
	if err != nil {
		return CreateParcelResponse{}, err
	}

	zRows, err := tx.QueryContext(ctx, `
		SELECT id, site_code, warehouse_id, zone_code, zone_name, zone_name_i18n,
		       postal_start, postal_end, box_slot_capacity, currency,
		       card_box_fee_minor, sealed_piece_fee_minor, insurance_rate_bps, insurance_min_minor,
		       gateway_fee_config_json, version, is_active, updated_at
		FROM cnf_shipping_zones
		WHERE site_code = ? AND warehouse_id = ? AND is_active = 1 AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, siteCode, whID)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	zoneRules := make([]calculator.ZoneRule, 0, 8)
	for zRows.Next() {
		z, err := scanShippingZone(zRows)
		if err != nil {
			_ = zRows.Close()
			return CreateParcelResponse{}, err
		}
		zoneRules = append(zoneRules, z.ToCalcRule())
	}
	_ = zRows.Close()

	matchedZone, err := calculator.MatchUniqueZone(zoneRules, postalCode)
	if err != nil {
		return CreateParcelResponse{}, err
	}

	// [T0-1 Layer 3] Lock br_vault_items(id ASC) via vaultdisp
	lockedItems, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, itemIDs)
	if err != nil {
		return CreateParcelResponse{}, ErrVaultItemNotShippable
	}
	if len(lockedItems) != len(itemIDs) {
		return CreateParcelResponse{}, ErrVaultItemNotShippable
	}

	calcItems := make([]calculator.QuoteItemInput, 0, len(lockedItems))
	frontURLs := make([]string, len(lockedItems))
	hasPreorder := false
	for i, it := range lockedItems {
		if it.WarehouseID != whID || !strings.EqualFold(it.SiteCode, siteCode) {
			return CreateParcelResponse{}, calculator.ErrMultiWarehouseSplit
		}
		if err := validateItemShippable(it, now); err != nil {
			return CreateParcelResponse{}, err
		}
		ci, frontURL := parseVaultItemCalcInput(it)
		calcItems = append(calcItems, ci)
		frontURLs[i] = frontURL
		if string(it.SupplySource) == "PREORDER_QUOTA" {
			hasPreorder = true
		}
	}

	// [T0-1 Layer 5] Check br_treasury_solvency.reconcile_only
	var reconcileOnly uint8
	err = tx.QueryRowContext(ctx, `SELECT reconcile_only FROM br_treasury_solvency WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, siteCode).Scan(&reconcileOnly)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return CreateParcelResponse{}, err
	}
	if reconcileOnly == 1 {
		return CreateParcelResponse{}, ErrReconcileOnlyFreeze
	}

	// Authoritative server-side recalculation inside lock (defeats client tampering & zone/item drift)
	var vIn *calculator.VoucherInput
	if req.VoucherID != nil && *req.VoucherID != 0 {
		if s.benefitPort == nil {
			return CreateParcelResponse{}, fmt.Errorf("%w: shipping voucher service unavailable", ErrInvalidInput)
		}
		baseQuote, err := calculator.ComputeQuote(postalCode, matchedZone, calcItems, nil)
		if err != nil {
			return CreateParcelResponse{}, err
		}
		var boxFeeUnit int64
		if baseQuote.CardBoxFeeUnitMinor != nil {
			boxFeeUnit = *baseQuote.CardBoxFeeUnitMinor
		}
		pv, err := s.benefitPort.PreviewShippingVoucherTx(ctx, tx, siteCode, userID, *req.VoucherID, int(baseQuote.BoxCount), boxFeeUnit, now)
		if err != nil {
			return CreateParcelResponse{}, err
		}
		exp := pv.ExpiresAtUTC
		vIn = &calculator.VoucherInput{
			VoucherID:        pv.VoucherID,
			OneBoxFree:       pv.OneBoxFree,
			MaxDiscountMinor: pv.MaxCapMinor,
			ExpiresAt:        &exp,
		}
	}
	quote, err := calculator.ComputeQuote(postalCode, matchedZone, calcItems, vIn)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	if !strings.EqualFold(strings.TrimSpace(req.ExpectedQuoteDigest), quote.QuoteDigest) {
		return CreateParcelResponse{}, ErrQuoteDigestMismatch
	}

	parcelID, err := s.idGen.NextID()
	if err != nil {
		return CreateParcelResponse{}, err
	}
	parcelRef, err := generateRef("SHP", now)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	_, claimHint, claimHMAC, err := s.crypto.GenerateClaimToken()
	if err != nil {
		return CreateParcelResponse{}, err
	}
	blindBlob, err := s.crypto.SealBlindEnvelope(BlindEnvelopePayload{
		ParcelRef:  parcelRef,
		SiteCode:   siteCode,
		PostalCode: postalCode,
		Recipient:  addrPayload,
		ItemCount:  quote.ItemCount,
		BoxCount:   quote.BoxCount,
		PieceCount: quote.PieceCount,
	})
	if err != nil {
		return CreateParcelResponse{}, err
	}

	allocMap := make(map[idgen.ID]int64, len(quote.ItemAllocations))
	for _, a := range quote.ItemAllocations {
		allocMap[a.VaultItemID] = a.AllocatedInsuranceMinor
	}

	// Determine target status & optional external payment attempt (0-fee vs positive fee)
	var targetVaultStatus vaultdisp.Status
	var parcelStatus ParcelStatus
	var claimStatus ClaimStatus
	var payExpiresAt *time.Time
	var payAttemptID *idgen.ID
	var payAttemptNo string
	var shipChannelCode string
	var hubCreateReq *cashier.HubCreatePayinRequest

	if quote.PaymentKind == calculator.PaymentKindNotRequired {
		if !req.ZeroFeeConfirmed {
			return CreateParcelResponse{}, fmt.Errorf("%w: zero_fee_confirmed must be true for 0-payable shipment", ErrInvalidInput)
		}
		targetVaultStatus = vaultdisp.StatusShipLocked
		if hasPreorder {
			parcelStatus = ParcelAwaitingProcurement
			claimStatus = ClaimPending
		} else {
			parcelStatus = ParcelUnredeemed
			claimStatus = ClaimUnredeemed
		}
	} else {
		chCode := strings.ToUpper(strings.TrimSpace(req.ChannelCode))
		if chCode == "" {
			return CreateParcelResponse{}, ErrPaymentChannelRequired
		}
		if !topupOK || !topupPol.Enabled {
			return CreateParcelResponse{}, ErrPaymentChannelClosed
		}
		var selCh *cashier.TopupChannelConfig
		for i := range topupPol.Channels {
			if strings.EqualFold(strings.TrimSpace(topupPol.Channels[i].ChannelCode), chCode) && topupPol.Channels[i].Enabled {
				selCh = &topupPol.Channels[i]
				break
			}
		}
		if selCh == nil {
			return CreateParcelResponse{}, ErrPaymentChannelClosed
		}
		if !fxOK {
			return CreateParcelResponse{}, ErrFXRateUnavailable
		}
		wireMinor, frozenMicroUSD, err := cashier.ComputeQuoteAmounts(selCh.Rail, site.Currency, site.DisplayDecimals, selCh.WireCurrency, quote.PayableFeeMinor, fxSnap)
		if err != nil {
			return CreateParcelResponse{}, err
		}

		attID, err := s.idGen.NextID()
		if err != nil {
			return CreateParcelResponse{}, err
		}
		attNo, err := generateRef("SHPPAY", now)
		if err != nil {
			return CreateParcelResponse{}, err
		}
		exp := now.Add(ShippingPayTTLMinutes * time.Minute).Truncate(time.Microsecond)
		payExpiresAt = &exp
		payAttemptID = &attID
		payAttemptNo = attNo
		shipChannelCode = chCode

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_payment_attempts (
				id, attempt_no, site_code, user_id, purpose, rail, channel_code,
				provider_code, provider_order_no, provider_tx_id, idempotency_key, fx_rate_snapshot_id,
				wire_currency, wire_amount_minor, credit_currency, credit_amount_minor, frozen_micro_usd,
				fee_minor, status, cashier_url, pay_expires_at, failure_reason,
				version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, 'SHIPPING_FEE', ?, ?, '', '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'INITIATED', '', ?, '', 1, 0, ?, ?, ?, ?)`,
			attID, attNo, siteCode, userID, string(selCh.Rail), chCode,
			"ship:"+idem, fxSnap.ID,
			strings.ToUpper(strings.TrimSpace(selCh.WireCurrency)), wireMinor, site.Currency, quote.PayableFeeMinor, frozenMicroUSD,
			quote.GatewayFeeMinor, exp, actor, actor, now, now); err != nil {
			return CreateParcelResponse{}, err
		}

		hubCreateReq = &cashier.HubCreatePayinRequest{
			AttemptNo:       attNo,
			SiteCode:        siteCode,
			Purpose:         cashier.PurposeShippingFee,
			Rail:            string(selCh.Rail),
			ChannelCode:     chCode,
			WireCurrency:    strings.ToUpper(strings.TrimSpace(selCh.WireCurrency)),
			WireAmountMinor: wireMinor,
			PayExpiresAtUTC: exp.UTC().Format(time.RFC3339),
		}
		targetVaultStatus = vaultdisp.StatusShipPaymentPending
		parcelStatus = ParcelPendingPayment
		claimStatus = ClaimPending
	}

	// Build preview_items_json (first 3 items for 0-JOIN Orders Shipping list)
	previews := make([]PreviewItem, 0, 3)
	for i, it := range lockedItems {
		if i >= 3 {
			break
		}
		supSt := ItemReadyInVault
		if string(it.SupplySource) == "PREORDER_QUOTA" {
			supSt = ItemPendingProcurement
		}
		previews = append(previews, PreviewItem{
			VaultItemID:   it.ID,
			SKUName:       it.SKUName,
			SKUType:       string(it.SKUType),
			FrontImageURL: frontURLs[i],
			SupplyStatus:  string(supSt),
		})
	}
	previewJSON, err := json.Marshal(previews)
	if err != nil {
		return CreateParcelResponse{}, err
	}

	var unitBoxArg, unitPieceArg, attIDArg, payExpArg, appVoucherArg any
	if quote.CardBoxFeeUnitMinor != nil {
		unitBoxArg = *quote.CardBoxFeeUnitMinor
	}
	if quote.SealedPieceFeeUnitMinor != nil {
		unitPieceArg = *quote.SealedPieceFeeUnitMinor
	}
	if payAttemptID != nil {
		attIDArg = *payAttemptID
	}
	if payExpiresAt != nil {
		payExpArg = *payExpiresAt
	}
	if quote.AppliedVoucherID != nil && *quote.AppliedVoucherID != 0 {
		appVoucherArg = *quote.AppliedVoucherID
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_shipment_parcels (
			id, parcel_ref, site_code, user_id, warehouse_id, postal_code, zone_code, zone_version,
			item_count, slot_units_total, box_count, piece_count, box_slot_capacity,
			card_box_fee_unit_minor, sealed_piece_fee_unit_minor, currency,
			box_fee_minor, piece_fee_minor, insurance_rate_bps, insurance_min_minor, insurance_fee_minor,
			applied_voucher_id, voucher_discount_minor, gateway_fee_minor, payable_fee_minor,
			refunded_freight_minor, refunded_insurance_minor, payment_kind, shipping_channel_code,
			payment_attempt_id, pay_expires_at, claim_token_hmac, claim_token_hint, claim_status,
			recipient_cipher_blob, preview_items_json, tracking_no, carrier_code,
			actual_carrier_cost_minor, carrier_cost_currency, shipped_at, status, idempotency_key,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 0, '', NULL, ?, ?, 1, 0, ?, ?, ?, ?)`,
		parcelID, parcelRef, siteCode, userID, whID, postalCode, quote.ZoneCode, quote.ZoneVersion,
		quote.ItemCount, quote.TotalSlots, quote.BoxCount, quote.PieceCount, quote.BoxSlotCapacity,
		unitBoxArg, unitPieceArg, quote.Currency,
		quote.BoxFeeMinor, quote.PieceFeeMinor, quote.InsuranceRateBps, quote.InsuranceMinMinor, quote.InsuranceFeeMinor,
		appVoucherArg, quote.VoucherDiscountMinor, quote.GatewayFeeMinor, quote.PayableFeeMinor,
		quote.PaymentKind, shipChannelCode,
		attIDArg, payExpArg, claimHMAC, claimHint, string(claimStatus),
		blindBlob, previewJSON, string(parcelStatus), idem,
		actor, actor, now, now); err != nil {
		return CreateParcelResponse{}, err
	}

	// [T0-1 Layer 5d -> 5e] Lock (or immediately consume for 0-fee bypass) shipping voucher
	if quote.AppliedVoucherID != nil && *quote.AppliedVoucherID != 0 && s.benefitPort != nil {
		consumeNow := quote.PaymentKind == calculator.PaymentKindNotRequired
		discountMicro := int64(0)
		if quote.VoucherDiscountMinor > 0 && fxOK && fxSnap.SellRateMicro > 0 {
			_, m, cErr := cashier.ComputeQuoteAmounts("FIAT", site.Currency, site.DisplayDecimals, site.Currency, quote.VoucherDiscountMinor, fxSnap)
			if cErr == nil {
				discountMicro = m
			}
		}
		if err := s.benefitPort.LockOrConsumeShippingVoucherTx(ctx, tx, siteCode, userID, *quote.AppliedVoucherID, parcelID, int(quote.BoxCount), quote.VoucherDiscountMinor, discountMicro, consumeNow, actor, now); err != nil {
			return CreateParcelResponse{}, err
		}
	}

	// Lock vault items & insert parcel items (+ procurement tasks if 0-fee & preorder)
	disposedRef := fmt.Sprintf("SHIP:%d", parcelID)
	for i, it := range lockedItems {
		if _, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, it, targetVaultStatus, disposedRef, actor, now); err != nil {
			return CreateParcelResponse{}, ErrVaultItemNotShippable
		}

		piID, err := s.idGen.NextID()
		if err != nil {
			return CreateParcelResponse{}, err
		}
		ci := calcItems[i]
		supSt := ItemReadyInVault
		if string(it.SupplySource) == "PREORDER_QUOTA" {
			supSt = ItemPendingProcurement
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_shipment_parcel_items (
				id, parcel_id, site_code, user_id, vault_item_id, item_active,
				supply_source, supply_status, allocated_insurance_minor, shortage_refunded,
				sku_id, sku_code, sku_name, sku_type, shipping_billing_mode, slot_units, piece_units,
				currency, frozen_fmv_minor, front_image_url, item_snapshot_json,
				version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			piID, parcelID, siteCode, userID, it.ID,
			string(it.SupplySource), string(supSt), allocMap[it.ID],
			it.SKUID, it.SKUCode, it.SKUName, string(it.SKUType), ci.BillingMode, ci.SlotUnits, ci.PieceUnits,
			it.Currency, it.FrozenFMVMinor, frontURLs[i], []byte(it.ItemSnapshotJSON),
			actor, actor, now, now); err != nil {
			if strings.Contains(strings.ToLower(err.Error()), "duplicate") {
				return CreateParcelResponse{}, ErrVaultItemAlreadyInParcel
			}
			return CreateParcelResponse{}, err
		}

		// For 0-payable shipments, create procurement tasks immediately for PREORDER_QUOTA items
		if quote.PaymentKind == calculator.PaymentKindNotRequired && string(it.SupplySource) == "PREORDER_QUOTA" {
			if err := s.insertProcurementTaskTx(ctx, tx, parcelID, piID, it, now, actor); err != nil {
				return CreateParcelResponse{}, err
			}
		}
	}

	// If a pending parcel is cancelled, re-arm the original item deadline on return.
	for _, it := range lockedItems {
		if err := deadline.Cancel(ctx, tx, deadline.Vault, siteCode, it.ID, actor); err != nil {
			return CreateParcelResponse{}, err
		}
	}
	if payExpiresAt != nil {
		if err := deadline.Schedule(ctx, tx, s.idGen, deadline.Shipping, siteCode, parcelID, *payExpiresAt, actor); err != nil {
			return CreateParcelResponse{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return CreateParcelResponse{}, err
	}

	// Phase 2 & 3: If positive external payment required, call external-hub lock-free
	var cashierURL string
	if hubCreateReq != nil {
		if s.hub == nil {
			_ = s.abortFailedPayinInit(ctx, parcelID, *payAttemptID, userID, siteCode, itemIDs, "HUB_CLIENT_UNCONFIGURED")
			return CreateParcelResponse{}, ErrProviderUnavailable
		}
		hubResp, hubErr := s.hub.CreatePayin(ctx, *hubCreateReq)
		if hubErr != nil {
			_ = s.abortFailedPayinInit(ctx, parcelID, *payAttemptID, userID, siteCode, itemIDs, "HUB_CREATE_FAILED")
			return CreateParcelResponse{}, fmt.Errorf("%w: %v", ErrProviderUnavailable, hubErr)
		}
		cashierURL = hubResp.CashierURL
		if _, err := s.db.ExecContext(ctx, `
			UPDATE br_payment_attempts
			SET provider_code = ?, provider_order_no = ?, cashier_url = ?, status = 'PENDING_PAY',
			    version = version + 1, update_by = 'sys:shipping', updated_at = ?
			WHERE id = ? AND status = 'INITIATED'`,
			hubResp.ProviderCode, hubResp.ProviderOrderNo, hubResp.CashierURL, s.clock().UTC(), *payAttemptID); err != nil {
			return CreateParcelResponse{}, err
		}
	}

	summary, err := s.GetParcelSummaryByID(ctx, userID, parcelID)
	if err != nil {
		return CreateParcelResponse{}, err
	}
	return CreateParcelResponse{
		Parcel:     summary,
		CashierURL: cashierURL,
		AttemptNo:  payAttemptNo,
	}, nil
}

func (s *Service) insertProcurementTaskTx(ctx context.Context, tx *sql.Tx, parcelID, parcelItemID idgen.ID, it vaultdisp.VaultItem, now time.Time, actor string) error {
	taskID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	taskNo, err := generateRef("PRC", now)
	if err != nil {
		return err
	}
	sla := now.Add(ProcurementSLAHours * time.Hour)
	_, err = tx.ExecContext(ctx, `
		INSERT INTO br_procurement_tasks (
			id, task_no, parcel_id, parcel_item_id, vault_item_id, sku_id, sku_code, sku_name, sku_type,
			site_code, warehouse_id, budget_currency, max_budget_minor, actual_purchase_minor, verified_cert_no,
			sla_deadline_at, bought_at, arrived_at, shortage_reason, status,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, '', 'TO_BUY', 1, 0, ?, ?, ?, ?)`,
		taskID, taskNo, parcelID, parcelItemID, it.ID, it.SKUID, it.SKUCode, it.SKUName, string(it.SKUType),
		it.SiteCode, it.WarehouseID, it.Currency, it.FrozenFMVMinor, sla,
		actor, actor, now, now)
	return err
}

func (s *Service) abortFailedPayinInit(ctx context.Context, parcelID, attemptID, userID idgen.ID, siteCode string, itemIDs []idgen.ID, reason string) error {
	now := s.clock().UTC()
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// P2-4 fix: Strict T0-1 lock order and check EVERY SQL error (never commit partial rollback!)
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? FOR UPDATE`, userID).Scan(&dummy); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE br_payment_attempts SET status = 'FAILED', failure_reason = ?, version = version + 1, updated_at = ? WHERE id = ? AND status = 'INITIATED'`, reason, now, attemptID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE br_shipment_parcels SET status = 'CANCELLED_UNPAID', claim_status = 'CANCELLED', version = version + 1, updated_at = ? WHERE id = ? AND status = 'PENDING_PAYMENT'`, now, parcelID); err != nil {
		return err
	}
	piRows, err := tx.QueryContext(ctx, `SELECT id FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
	if err != nil {
		return err
	}
	for piRows.Next() {
	}
	if err := piRows.Close(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE br_shipment_parcel_items SET item_active = 0, version = version + 1, updated_at = ? WHERE parcel_id = ?`, now, parcelID); err != nil {
		return err
	}
	locked, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, itemIDs)
	if err != nil {
		return err
	}
	for _, it := range locked {
		if it.Status == vaultdisp.StatusShipPaymentPending {
			if _, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusKept, "", "sys:shipping_abort", now); err != nil {
				return err
			}
			if err := deadline.Schedule(ctx, tx, s.idGen, deadline.Vault, it.SiteCode, it.ID, it.ShipDeadlineAt, deadline.Actor); err != nil {
				return err
			}
		}
	}
	if s.benefitPort != nil {
		if err := s.benefitPort.ReleaseLockedShippingVoucherTx(ctx, tx, parcelID, "sys:shipping_abort", now); err != nil {
			return err
		}
	}
	if err := deadline.Cancel(ctx, tx, deadline.Shipping, siteCode, parcelID, deadline.Actor); err != nil {
		return err
	}
	return tx.Commit()
}

// ProcessShippingPaymentCallback handles SHIPPING_FEE callbacks pulled from NATS JetStream (routed from cashier).
// Invariants (S5.3 / T0-2):
// - NEVER credits player wallet balances, NEVER unlocks FREE_LOCKED first deposit, NEVER increments rail net deposit watermark.
// - Late payment after pay_expires_at or CANCELLED_UNPAID marks LATE_PAID_REFUND_PENDING + Outbox and NEVER ships.
// - On-time SUCCEEDED transitions vault items SHIP_PAYMENT_PENDING -> SHIP_LOCKED and parcel -> UNREDEEMED or AWAITING_PROCUREMENT (+ procurement tasks).
func (s *Service) ProcessShippingPaymentCallback(ctx context.Context, attempt cashier.PaymentAttempt, cb cashier.PayinCallbackMessage, paidAtUTC time.Time) (cashier.SettlementOutcome, error) {
	return s.processShippingPayment(ctx, attempt, cb, paidAtUTC, nil)
}

func (s *Service) processShippingPayment(ctx context.Context, attempt cashier.PaymentAttempt, cb cashier.PayinCallbackMessage, paidAtUTC time.Time, task *deadline.Task) (cashier.SettlementOutcome, error) {
	now := s.clock().UTC()
	actor := "sys:shipping_payin_worker"

	// Pre-lookup parcel & vault item IDs (lock-free)
	var parcelID idgen.ID
	if err := s.db.QueryRowContext(ctx, `SELECT id FROM br_shipment_parcels WHERE payment_attempt_id = ? AND is_delete = 0 LIMIT 1`, attempt.ID).Scan(&parcelID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return cashier.SettlementOutcome{}, cashier.ErrAttemptNotFound
		}
		return cashier.SettlementOutcome{}, err
	}

	var itemIDs []idgen.ID
	rows, err := s.db.QueryContext(ctx, `SELECT vault_item_id FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY vault_item_id ASC`, parcelID)
	if err != nil {
		return cashier.SettlementOutcome{}, err
	}
	for rows.Next() {
		var vid idgen.ID
		if err := rows.Scan(&vid); err != nil {
			_ = rows.Close()
			return cashier.SettlementOutcome{}, err
		}
		itemIDs = append(itemIDs, vid)
	}
	_ = rows.Close()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return cashier.SettlementOutcome{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id)
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, attempt.UserID).Scan(&dummy); err != nil {
		return cashier.SettlementOutcome{}, err
	}

	// [T0-1 Layer 2] Lock br_payment_attempts -> br_shipment_parcels -> br_shipment_parcel_items
	var attStatus, attWireCur, attRail, attCh string
	var attWireAmt int64
	var attPayExp time.Time
	var attProvTx sql.NullString
	if err := tx.QueryRowContext(ctx, `
		SELECT status, wire_currency, wire_amount_minor, rail, channel_code, pay_expires_at, provider_tx_id
		FROM br_payment_attempts WHERE id = ? AND is_delete = 0 FOR UPDATE`, attempt.ID).Scan(
		&attStatus, &attWireCur, &attWireAmt, &attRail, &attCh, &attPayExp, &attProvTx); err != nil {
		return cashier.SettlementOutcome{}, err
	}

	// Terminal idempotency guard
	if attStatus == cashier.StatusSettled || attStatus == cashier.StatusLatePaidRefundPending || attStatus == cashier.StatusAmountMismatchHold {
		if attProvTx.Valid && cb.ProviderTxID != "" && attProvTx.String != cb.ProviderTxID {
			return cashier.SettlementOutcome{}, cashier.ErrConflictingSecondPayment
		}
		return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: attStatus, AlreadyProcessed: true}, nil
	}

	var pStatusStr, pRef string
	if err := tx.QueryRowContext(ctx, `
		SELECT status, parcel_ref FROM br_shipment_parcels WHERE id = ? AND is_delete = 0 FOR UPDATE`, parcelID).Scan(&pStatusStr, &pRef); err != nil {
		return cashier.SettlementOutcome{}, err
	}
	pStatus := ParcelStatus(pStatusStr)
	// Read the database clock after acquiring both locks, including time spent waiting.
	var dbNow time.Time
	if err := tx.QueryRowContext(ctx, "SELECT UTC_TIMESTAMP(6)").Scan(&dbNow); err != nil {
		return cashier.SettlementOutcome{}, err
	}
	if dbNow.After(now) {
		now = dbNow
	}
	if task != nil && (task.BusinessID != parcelID || task.Site != attempt.SiteCode || !attPayExp.Equal(task.At)) {
		return cashier.SettlementOutcome{}, deadline.ErrStale
	}
	commitPayment := func() error {
		if task != nil {
			if err := task.Finish(ctx, tx); err != nil {
				return err
			}
			task.Token = 0
		} else if err := deadline.Cancel(ctx, tx, deadline.Shipping, attempt.SiteCode, parcelID, actor); err != nil {
			return err
		}
		return tx.Commit()
	}

	type pItemRow struct {
		ID           idgen.ID
		VaultItemID  idgen.ID
		SupplySource string
	}
	piRows, err := tx.QueryContext(ctx, `
		SELECT id, vault_item_id, supply_source
		FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
	if err != nil {
		return cashier.SettlementOutcome{}, err
	}
	var pItems []pItemRow
	for piRows.Next() {
		var r pItemRow
		if err := piRows.Scan(&r.ID, &r.VaultItemID, &r.SupplySource); err != nil {
			_ = piRows.Close()
			return cashier.SettlementOutcome{}, err
		}
		pItems = append(pItems, r)
	}
	_ = piRows.Close()

	// [T0-1 Layer 3] Lock br_vault_items(id ASC)
	lockedVault, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, attempt.UserID, itemIDs)
	if err != nil {
		return cashier.SettlementOutcome{}, err
	}
	vaultByID := make(map[idgen.ID]vaultdisp.VaultItem, len(lockedVault))
	for _, v := range lockedVault {
		vaultByID[v.ID] = v
	}

	// [T0-1 Layer 5] Check reconcile_only
	var reconcileOnly uint8
	if err := tx.QueryRowContext(ctx, `SELECT reconcile_only FROM br_treasury_solvency WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, attempt.SiteCode).Scan(&reconcileOnly); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return cashier.SettlementOutcome{}, err
	}
	if reconcileOnly == 1 {
		return cashier.SettlementOutcome{}, cashier.ErrReconcileOnlyFreeze
	}

	// FAILED callback -> close attempt & parcel and restore vault items to KEPT (do NOT extend ship_deadline_at)
	if cb.Status == "FAILED" {
		if attStatus == cashier.StatusFailed || attStatus == cashier.StatusExpired {
			return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: attStatus, AlreadyProcessed: true}, nil
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payment_attempts
			SET status = 'FAILED', failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, strings.TrimSpace(cb.FailureReason), actor, now, attempt.ID); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		if pStatus == ParcelPendingPayment {
			if err := s.releaseUnpaidParcelInTx(ctx, tx, parcelID, lockedVault, actor, now); err != nil {
				return cashier.SettlementOutcome{}, err
			}
		}
		if err := commitPayment(); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: cashier.StatusFailed}, nil
	}

	// Cross-verify currency/amount (tamper protection)
	if !strings.EqualFold(cb.WireCurrency, attWireCur) || cb.WireAmountMinor != attWireAmt {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payment_attempts
			SET status = 'AMOUNT_MISMATCH_HOLD', provider_code = ?, provider_tx_id = ?,
			    paid_at = ?, failure_reason = 'CALLBACK_AMOUNT_OR_CURRENCY_MISMATCH',
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, cb.ProviderCode, cb.ProviderTxID, paidAtUTC, actor, now, attempt.ID); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		if err := commitPayment(); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: cashier.StatusAmountMismatchHold}, nil
	}

	// Late payment protection (S5.3): paid after 30m deadline OR parcel already closed -> NEVER ship, register original-method refund
	if !paidAtUTC.Before(attPayExp.UTC()) || !now.Before(attPayExp.UTC()) || pStatus != ParcelPendingPayment || attStatus == cashier.StatusExpired || attStatus == cashier.StatusFailed {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payment_attempts
			SET status = 'LATE_PAID_REFUND_PENDING', provider_code = ?, provider_tx_id = ?,
			    paid_at = ?, failure_reason = 'SHIPPING_LATE_PAYMENT_REFUND_REQUIRED',
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, cb.ProviderCode, cb.ProviderTxID, paidAtUTC, actor, now, attempt.ID); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		if pStatus == ParcelPendingPayment {
			if err := s.releaseUnpaidParcelInTx(ctx, tx, parcelID, lockedVault, actor, now); err != nil {
				return cashier.SettlementOutcome{}, err
			}
		}
		if err := s.insertOutboxTx(ctx, tx, attempt.SiteCode, "SHIPMENT_PARCEL", pRef, EventShippingLateRefund, fmt.Sprintf("ship_late_refund:%d:%s", attempt.ID, cb.ProviderTxID), map[string]any{
			"parcel_id":         parcelID,
			"parcel_ref":        pRef,
			"attempt_id":        attempt.ID,
			"attempt_no":        attempt.AttemptNo,
			"provider_tx_id":    cb.ProviderTxID,
			"wire_currency":     attWireCur,
			"wire_amount_minor": attWireAmt,
		}, actor, now); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		if err := commitPayment(); err != nil {
			return cashier.SettlementOutcome{}, err
		}
		return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: cashier.StatusLatePaidRefundPending}, nil
	}

	// On-time SUCCEEDED: mark attempt SETTLED (zero wallet credit, zero first-deposit unlock!)
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payment_attempts
		SET status = 'SETTLED', provider_code = ?, provider_tx_id = ?, paid_at = ?, settled_at = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, cb.ProviderCode, cb.ProviderTxID, paidAtUTC, now, actor, now, attempt.ID); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate") {
			return cashier.SettlementOutcome{}, cashier.ErrProviderTxDuplicate
		}
		return cashier.SettlementOutcome{}, err
	}

	// Transition vault items SHIP_PAYMENT_PENDING -> SHIP_LOCKED & create procurement tasks for PREORDER_QUOTA items
	hasPreorder := false
	disposedRef := fmt.Sprintf("SHIP:%d", parcelID)
	for _, pi := range pItems {
		vIt, ok := vaultByID[pi.VaultItemID]
		if !ok {
			return cashier.SettlementOutcome{}, ErrVaultItemNotShippable
		}
		if vIt.Status == vaultdisp.StatusShipPaymentPending {
			if _, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, vIt, vaultdisp.StatusShipLocked, disposedRef, actor, now); err != nil {
				return cashier.SettlementOutcome{}, err
			}
		}
		if pi.SupplySource == "PREORDER_QUOTA" {
			hasPreorder = true
			if err := s.insertProcurementTaskTx(ctx, tx, parcelID, pi.ID, vIt, now, actor); err != nil {
				return cashier.SettlementOutcome{}, err
			}
		}
	}

	nextParcelStatus := ParcelUnredeemed
	nextClaimStatus := ClaimUnredeemed
	if hasPreorder {
		nextParcelStatus = ParcelAwaitingProcurement
		nextClaimStatus = ClaimPending
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcels
		SET status = ?, claim_status = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'PENDING_PAYMENT'`,
		string(nextParcelStatus), string(nextClaimStatus), actor, now, parcelID); err != nil {
		return cashier.SettlementOutcome{}, err
	}
	if s.benefitPort != nil {
		var vDiscMinor int64
		_ = tx.QueryRowContext(ctx, `SELECT voucher_discount_minor FROM br_shipment_parcels WHERE id = ?`, parcelID).Scan(&vDiscMinor)
		var vDiscMicro int64
		if vDiscMinor > 0 && attempt.CreditAmountMinor > 0 && attempt.FrozenMicroUSD > 0 {
			num := new(big.Int).Mul(big.NewInt(vDiscMinor), big.NewInt(attempt.FrozenMicroUSD))
			q := new(big.Int).Quo(num, big.NewInt(attempt.CreditAmountMinor))
			if q.IsInt64() {
				vDiscMicro = q.Int64()
			}
			if vDiscMicro <= 0 {
				vDiscMicro = 1
			}
		}
		if err := s.benefitPort.ConsumeLockedShippingVoucherTx(ctx, tx, parcelID, vDiscMinor, vDiscMicro, actor, now); err != nil {
			return cashier.SettlementOutcome{}, err
		}
	}

	if err := commitPayment(); err != nil {
		return cashier.SettlementOutcome{}, err
	}
	return cashier.SettlementOutcome{AttemptID: attempt.ID, AttemptNo: attempt.AttemptNo, FinalStatus: cashier.StatusSettled}, nil
}

func (s *Service) releaseUnpaidParcelInTx(ctx context.Context, tx *sql.Tx, parcelID idgen.ID, lockedVault []vaultdisp.VaultItem, actor string, now time.Time) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcels
		SET status = 'CANCELLED_UNPAID', claim_status = 'CANCELLED', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'PENDING_PAYMENT'`, actor, now, parcelID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcel_items
		SET item_active = 0, version = version + 1, update_by = ?, updated_at = ?
		WHERE parcel_id = ? AND item_active = 1`, actor, now, parcelID); err != nil {
		return err
	}
	for _, it := range lockedVault {
		if it.Status == vaultdisp.StatusShipPaymentPending {
			// Preserve original ship_deadline_at & hold bits untouched!
			if _, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusKept, "", actor, now); err != nil {
				return err
			}
			if err := deadline.Schedule(ctx, tx, s.idGen, deadline.Vault, it.SiteCode, it.ID, it.ShipDeadlineAt, deadline.Actor); err != nil {
				return err
			}
		}
	}
	if s.benefitPort != nil {
		if err := s.benefitPort.ReleaseLockedShippingVoucherTx(ctx, tx, parcelID, actor, now); err != nil {
			return err
		}
	}
	return nil
}

// The provider query runs without locks. An inconclusive response must retry,
// never release a parcel solely because the payment timer reached zero.
func (s *Service) ExpirePayment(ctx context.Context, t deadline.Task) error {
	p, err := s.reconcileDeadline(ctx, t.BusinessID, deadline.Actor, &t)
	if err != nil {
		return err
	}
	if t.Token == 0 {
		return nil
	}
	if p.Status == ParcelPendingPayment {
		return ErrProviderUnavailable
	}
	return t.Complete(ctx, s.db)
}

// ReconcileExpiredParcel (S5.3 30-minute timeout guard):
// Queries external-hub lock-free FIRST; ONLY releases vault items back to KEPT (without extending ship_deadline_at)
// when provider explicitly confirms CLOSED_UNPAID or FAILED.
func (s *Service) ReconcileExpiredParcel(ctx context.Context, parcelID idgen.ID, actor string) (ParcelSummary, error) {
	return s.reconcileDeadline(ctx, parcelID, actor, nil)
}
func (s *Service) reconcileDeadline(ctx context.Context, parcelID idgen.ID, actor string, task *deadline.Task) (ParcelSummary, error) {
	var userID idgen.ID
	var siteCode, statusStr string
	var attID sql.NullInt64
	var payExp sql.NullTime
	if err := s.db.QueryRowContext(ctx, `
		SELECT user_id, site_code, status, payment_attempt_id, pay_expires_at
		FROM br_shipment_parcels WHERE id = ? AND is_delete = 0 LIMIT 1`, parcelID).Scan(&userID, &siteCode, &statusStr, &attID, &payExp); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ParcelSummary{}, ErrParcelNotFound
		}
		return ParcelSummary{}, err
	}
	if task != nil && (siteCode != task.Site || !payExp.Valid || !payExp.Time.Equal(task.At)) {
		return ParcelSummary{}, deadline.ErrStale
	}
	if ParcelStatus(statusStr) != ParcelPendingPayment || !attID.Valid {
		return s.GetParcelSummaryByID(ctx, userID, parcelID)
	}
	now := s.clock().UTC()
	if payExp.Valid && now.Before(payExp.Time.UTC()) {
		return ParcelSummary{}, ErrParcelNotExpired
	}

	var attempt cashier.PaymentAttempt
	var fxID sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `
		SELECT id, attempt_no, site_code, user_id, purpose, rail, channel_code,
		       provider_code, provider_order_no, wire_currency, wire_amount_minor,
		       credit_currency, credit_amount_minor, frozen_micro_usd, status, pay_expires_at, fx_rate_snapshot_id
		FROM br_payment_attempts WHERE id = ? AND is_delete = 0 LIMIT 1`, attID.Int64).Scan(
		&attempt.ID, &attempt.AttemptNo, &attempt.SiteCode, &attempt.UserID, &attempt.Purpose, &attempt.Rail, &attempt.ChannelCode,
		&attempt.ProviderCode, &attempt.ProviderOrderNo, &attempt.WireCurrency, &attempt.WireAmountMinor,
		&attempt.CreditCurrency, &attempt.CreditAmountMinor, &attempt.FrozenMicroUSD, &attempt.Status, &attempt.PayExpiresAt, &fxID); err != nil {
		return ParcelSummary{}, err
	}
	if fxID.Valid {
		id := idgen.ID(fxID.Int64)
		attempt.FXRateSnapshotID = &id
	}

	// Lock-free S2S query against external-hub (:18712)
	qc, ok := s.hub.(cashier.PayinQueryClient)
	if !ok || qc == nil {
		return ParcelSummary{}, ErrProviderUnavailable
	}
	qResp, err := qc.QueryPayin(ctx, attempt.AttemptNo)
	if err != nil {
		return ParcelSummary{}, fmt.Errorf("%w: %v", ErrProviderUnavailable, err)
	}

	if qResp.AttemptNo != attempt.AttemptNo {
		return ParcelSummary{}, ErrProviderUnavailable
	}
	switch strings.ToUpper(strings.TrimSpace(qResp.Status)) {
	case "PAID":
		paidAt := now
		if t, parseErr := time.Parse(time.RFC3339, qResp.PaidAtUTC); parseErr == nil {
			paidAt = t.UTC()
		}
		_, err := s.processShippingPayment(ctx, attempt, cashier.PayinCallbackMessage{
			ProviderCode:    qResp.ProviderCode,
			ProviderTxID:    qResp.ProviderTxID,
			AttemptNo:       attempt.AttemptNo,
			SiteCode:        attempt.SiteCode,
			Rail:            attempt.Rail,
			ChannelCode:     attempt.ChannelCode,
			WireCurrency:    qResp.WireCurrency,
			WireAmountMinor: qResp.WireAmountMinor,
			Status:          "SUCCEEDED",
			PaidAtUTC:       paidAt.Format(time.RFC3339),
		}, paidAt, task)
		if err != nil {
			return ParcelSummary{}, err
		}
		return s.GetParcelSummaryByID(ctx, userID, parcelID)

	case "CLOSED_UNPAID", "FAILED":
		// Confirmed unpaid by provider -> safe to release vault items back to KEPT without extending ship_deadline_at
		var itemIDs []idgen.ID
		rows, err := s.db.QueryContext(ctx, `SELECT vault_item_id FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY vault_item_id ASC`, parcelID)
		if err != nil {
			return ParcelSummary{}, err
		}
		for rows.Next() {
			var vid idgen.ID
			if err := rows.Scan(&vid); err != nil {
				_ = rows.Close()
				return ParcelSummary{}, err
			}
			itemIDs = append(itemIDs, vid)
		}
		_ = rows.Close()

		tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			return ParcelSummary{}, err
		}
		defer func() { _ = tx.Rollback() }()

		var dummy int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? FOR UPDATE`, userID).Scan(&dummy); err != nil {
			return ParcelSummary{}, err
		}
		var curAttStatus string
		if err := tx.QueryRowContext(ctx, `SELECT status FROM br_payment_attempts WHERE id = ? FOR UPDATE`, attempt.ID).Scan(&curAttStatus); err != nil {
			return ParcelSummary{}, err
		}
		var curPStatus string
		if err := tx.QueryRowContext(ctx, `SELECT status FROM br_shipment_parcels WHERE id = ? AND site_code=? AND payment_attempt_id=? AND pay_expires_at=? AND pay_expires_at<=? FOR UPDATE`, parcelID, siteCode, attempt.ID, payExp.Time, now).Scan(&curPStatus); err != nil {
			return ParcelSummary{}, err
		}
		// P1-1 fix: Strictly lock Layer 2 br_shipment_parcel_items(id ASC) BEFORE Layer 3 br_vault_items!
		piLockRows, err := tx.QueryContext(ctx, `SELECT id FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
		if err != nil {
			return ParcelSummary{}, err
		}
		for piLockRows.Next() {
		}
		if err := piLockRows.Close(); err != nil {
			return ParcelSummary{}, err
		}
		lockedVault, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, itemIDs)
		if err != nil {
			return ParcelSummary{}, err
		}
		if ParcelStatus(curPStatus) != ParcelPendingPayment || (curAttStatus != cashier.StatusPendingPay && curAttStatus != cashier.StatusInitiated) {
			return ParcelSummary{}, ErrProviderUnavailable
		}
		{
			newAtt := cashier.StatusExpired
			if strings.EqualFold(qResp.Status, "FAILED") {
				newAtt = cashier.StatusFailed
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_payment_attempts
				SET status = ?, failure_reason = 'PROVIDER_CONFIRMED_CLOSED_UNPAID', version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ?`, newAtt, actor, now, attempt.ID); err != nil {
				return ParcelSummary{}, err
			}
		}
		if ParcelStatus(curPStatus) == ParcelPendingPayment {
			if err := s.releaseUnpaidParcelInTx(ctx, tx, parcelID, lockedVault, actor, now); err != nil {
				return ParcelSummary{}, err
			}
		}
		if task != nil {
			if err := task.Finish(ctx, tx); err != nil {
				return ParcelSummary{}, err
			}
			task.Token = 0
		}
		if err := tx.Commit(); err != nil {
			return ParcelSummary{}, err
		}
		return s.GetParcelSummaryByID(ctx, userID, parcelID)

	default:
		// Provider still says PENDING -> NEVER prematurely release cards!
		return s.GetParcelSummaryByID(ctx, userID, parcelID)
	}
}

func (s *Service) insertOutboxTx(ctx context.Context, tx *sql.Tx, siteCode, aggType, aggID, evType, idemKey string, payload any, actor string, now time.Time) error {
	evID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT IGNORE INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
		evID, siteCode, aggType, aggID, evType, idemKey, raw, now, actor, actor, now, now)
	return err
}

// SweepExpiredParcels (P1-4) scans expired PENDING_PAYMENT parcels under a non-blocking MySQL GET_LOCK
// and reconciles each with the external payin provider before releasing any vault items.
func (s *Service) SweepExpiredParcels(ctx context.Context, limit int) (int, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	conn, err := s.db.Conn(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = conn.Close() }()

	var gotLock sql.NullInt64
	if err := conn.QueryRowContext(ctx, `SELECT GET_LOCK('lp_shipping_expiry_sweep', 0)`).Scan(&gotLock); err != nil {
		return 0, err
	}
	if !gotLock.Valid || gotLock.Int64 != 1 {
		return 0, nil
	}
	defer func() {
		_, _ = conn.ExecContext(context.Background(), `SELECT RELEASE_LOCK('lp_shipping_expiry_sweep')`)
	}()

	now := s.clock().UTC()
	rows, err := conn.QueryContext(ctx, `
		SELECT id FROM br_shipment_parcels
		WHERE status = 'PENDING_PAYMENT' AND pay_expires_at IS NOT NULL AND pay_expires_at <= ? AND is_delete = 0
		ORDER BY pay_expires_at ASC LIMIT ?`, now, limit)
	if err != nil {
		return 0, err
	}
	var ids []idgen.ID
	for rows.Next() {
		var id idgen.ID
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	_ = rows.Close()

	reconciled := 0
	for _, pid := range ids {
		if _, err := s.ReconcileExpiredParcel(ctx, pid, "sys:shipping_expiry_worker"); err == nil {
			reconciled++
		}
	}
	return reconciled, nil
}

func (s *Service) findParcelByIdempotency(ctx context.Context, userID idgen.ID, idem string, sortedItemIDs []idgen.ID) (ParcelSummary, bool, error) {
	var id idgen.ID
	var attStatus sql.NullString
	err := s.db.QueryRowContext(ctx, `
		SELECT p.id, pa.status
		FROM br_shipment_parcels p
		LEFT JOIN br_payment_attempts pa ON pa.id = p.payment_attempt_id
		WHERE p.user_id = ? AND p.idempotency_key = ? AND p.is_delete = 0 LIMIT 1`, userID, idem).Scan(&id, &attStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return ParcelSummary{}, false, nil
	}
	if err != nil {
		return ParcelSummary{}, false, err
	}
	// P2-1: Verify item set matches to prevent silent mismatch on reused idempotency key
	iRows, err := s.db.QueryContext(ctx, `SELECT vault_item_id FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY vault_item_id ASC`, id)
	if err != nil {
		return ParcelSummary{}, false, err
	}
	var existingIDs []idgen.ID
	for iRows.Next() {
		var vid idgen.ID
		if err := iRows.Scan(&vid); err != nil {
			_ = iRows.Close()
			return ParcelSummary{}, false, err
		}
		existingIDs = append(existingIDs, vid)
	}
	_ = iRows.Close()
	if len(existingIDs) != len(sortedItemIDs) {
		return ParcelSummary{}, false, ErrIdempotencyConflict
	}
	for i := range existingIDs {
		if existingIDs[i] != sortedItemIDs[i] {
			return ParcelSummary{}, false, ErrIdempotencyConflict
		}
	}
	// If Phase 2 external payin creation is still in progress (INITIATED), reject concurrent replay cleanly
	if attStatus.Valid && attStatus.String == cashier.StatusInitiated {
		return ParcelSummary{}, false, ErrIdempotencyInProgress
	}
	p, err := s.GetParcelSummaryByID(ctx, userID, id)
	return p, err == nil, err
}

const parcelSummarySelect = `
	p.id, p.parcel_ref, p.site_code, p.user_id, p.warehouse_id, p.postal_code, p.zone_code, p.zone_version,
	p.item_count, p.slot_units_total, p.box_count, p.piece_count, p.currency,
	p.box_fee_minor, p.piece_fee_minor, p.insurance_rate_bps, p.insurance_min_minor, p.insurance_fee_minor,
	p.voucher_discount_minor, p.gateway_fee_minor, p.payable_fee_minor,
	p.refunded_freight_minor, p.refunded_insurance_minor, p.payment_kind, p.shipping_channel_code,
	p.payment_attempt_id, COALESCE(pa.attempt_no, ''), IF(p.status='PENDING_PAYMENT' AND p.pay_expires_at>UTC_TIMESTAMP(6),COALESCE(pa.cashier_url, ''),''), p.pay_expires_at,
	p.claim_token_hint, p.claim_status, p.preview_items_json,
	p.tracking_no, p.carrier_code, p.actual_carrier_cost_minor, p.carrier_cost_currency,
	p.shipped_at, p.status,
	EXISTS(SELECT 1 FROM br_compensation_payables cp WHERE cp.parcel_id = p.id AND cp.status = 'AWAITING_CHOICE' AND cp.is_delete = 0) AS has_pending_shortage,
	p.created_at, p.updated_at`

func scanParcelSummary(row interface{ Scan(...any) error }) (ParcelSummary, error) {
	var p ParcelSummary
	var attID sql.NullInt64
	var payExp, shippedAt sql.NullTime
	var claimSt, statusStr string
	var prevBytes []byte
	var pendingShort uint8
	err := row.Scan(
		&p.ID, &p.ParcelRef, &p.SiteCode, &p.UserID, &p.WarehouseID, &p.PostalCode, &p.ZoneCode, &p.ZoneVersion,
		&p.ItemCount, &p.SlotUnitsTotal, &p.BoxCount, &p.PieceCount, &p.Currency,
		&p.BoxFeeMinor, &p.PieceFeeMinor, &p.InsuranceRateBps, &p.InsuranceMinMinor, &p.InsuranceFeeMinor,
		&p.VoucherDiscountMinor, &p.GatewayFeeMinor, &p.PayableFeeMinor,
		&p.RefundedFreightMinor, &p.RefundedInsuranceMinor, &p.PaymentKind, &p.ShippingChannelCode,
		&attID, &p.PaymentAttemptNo, &p.CashierURL, &payExp,
		&p.ClaimTokenHint, &claimSt, &prevBytes,
		&p.TrackingNo, &p.CarrierCode, &p.ActualCarrierCostMinor, &p.CarrierCostCurrency,
		&shippedAt, &statusStr, &pendingShort,
		&p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return ParcelSummary{}, err
	}
	if attID.Valid {
		id := idgen.ID(attID.Int64)
		p.PaymentAttemptID = &id
	}
	if payExp.Valid {
		t := payExp.Time.UTC()
		p.PayExpiresAt = &t
	}
	if shippedAt.Valid {
		t := shippedAt.Time.UTC()
		p.ShippedAt = &t
	}
	p.ClaimStatus = ClaimStatus(claimSt)
	p.Status = ParcelStatus(statusStr)
	p.HasPendingShortage = pendingShort == 1
	p.CreatedAt = p.CreatedAt.UTC()
	p.UpdatedAt = p.UpdatedAt.UTC()
	p.PreviewItems = []PreviewItem{}
	if len(prevBytes) > 0 {
		_ = json.Unmarshal(prevBytes, &p.PreviewItems)
	}
	return p, nil
}

func (s *Service) GetParcelSummaryByID(ctx context.Context, userID, parcelID idgen.ID) (ParcelSummary, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT `+parcelSummarySelect+`
		FROM br_shipment_parcels p
		LEFT JOIN br_payment_attempts pa ON pa.id = p.payment_attempt_id
		WHERE p.id = ? AND p.user_id = ? AND p.is_delete = 0 LIMIT 1`, parcelID, userID)
	p, err := scanParcelSummary(row)
	if errors.Is(err, sql.ErrNoRows) {
		return ParcelSummary{}, ErrParcelNotFound
	}
	return p, err
}

// ListPlayerParcels serves GET /api/v1/orders/shipping (cursor-paginated, preview_items <= 3).
func (s *Service) ListPlayerParcels(ctx context.Context, siteCode string, userID, cursorID idgen.ID, limit int) (ParcelListResult, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if limit <= 0 {
		limit = DefaultParcelListLimit
	}
	if limit > MaxParcelListLimit {
		limit = MaxParcelListLimit
	}
	args := []any{siteCode, userID}
	query := `
		SELECT ` + parcelSummarySelect + `
		FROM br_shipment_parcels p
		LEFT JOIN br_payment_attempts pa ON pa.id = p.payment_attempt_id
		WHERE p.site_code = ? AND p.user_id = ? AND p.is_delete = 0`
	if cursorID > 0 {
		query += ` AND p.id < ?`
		args = append(args, cursorID)
	}
	query += ` ORDER BY p.id DESC LIMIT ?`
	args = append(args, limit+1)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return ParcelListResult{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]ParcelSummary, 0, limit)
	for rows.Next() {
		p, err := scanParcelSummary(rows)
		if err != nil {
			return ParcelListResult{}, err
		}
		items = append(items, p)
	}
	if err := rows.Err(); err != nil {
		return ParcelListResult{}, err
	}

	hasMore := false
	var nextCursor string
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
		nextCursor = strconv.FormatUint(uint64(items[len(items)-1].ID), 10)
	}
	return ParcelListResult{
		Items:      items,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

// GetParcelItems serves GET /api/v1/orders/shipping/{parcel_id}/items (on-demand full snapshot list).
func (s *Service) GetParcelItems(ctx context.Context, userID, parcelID idgen.ID) ([]ParcelItemDetail, error) {
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT 1 FROM br_shipment_parcels WHERE id = ? AND user_id = ? AND is_delete = 0 LIMIT 1`, parcelID, userID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrParcelNotFound
		}
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, parcel_id, vault_item_id, item_active, supply_source, supply_status,
		       allocated_insurance_minor, sku_id, sku_code, sku_name, sku_type,
		       shipping_billing_mode, slot_units, piece_units, currency, frozen_fmv_minor,
		       front_image_url, item_snapshot_json
		FROM br_shipment_parcel_items
		WHERE parcel_id = ? AND user_id = ? AND is_delete = 0
		ORDER BY id ASC`, parcelID, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]ParcelItemDetail, 0, 8)
	for rows.Next() {
		var d ParcelItemDetail
		var active uint8
		var supSt string
		var snapBytes []byte
		if err := rows.Scan(
			&d.ID, &d.ParcelID, &d.VaultItemID, &active, &d.SupplySource, &supSt,
			&d.AllocatedInsuranceMinor, &d.SKUID, &d.SKUCode, &d.SKUName, &d.SKUType,
			&d.ShippingBillingMode, &d.SlotUnits, &d.PieceUnits, &d.Currency, &d.FrozenFMVMinor,
			&d.FrontImageURL, &snapBytes,
		); err != nil {
			return nil, err
		}
		d.ItemActive = active == 1
		d.SupplyStatus = ItemSupplyStatus(supSt)
		d.ItemSnapshotJSON = json.RawMessage(snapBytes)
		out = append(out, d)
	}
	return out, rows.Err()
}
