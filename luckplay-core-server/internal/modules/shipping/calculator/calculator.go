package calculator

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	MaxItemsPerParcel      = 100
	DefaultBoxSlotCapacity = 15
	MaxInsuranceRateBps    = 2000 // 20% hard sanity bound

	BillingModeSlotBox  = "SLOT_BOX"
	BillingModePerPiece = "PER_PIECE"

	PaymentKindNotRequired = "NOT_REQUIRED"
	PaymentKindRequired    = "REQUIRED"

	ReasonPostalOutOfCoverage  = "POSTAL_OUT_OF_COVERAGE"
	ReasonPostalOverlap        = "POSTAL_ZONE_OVERLAP"
	ReasonBillingModeSupported = "BILLING_MODE_UNSUPPORTED"

	VoucherActionNone           = "NONE"
	VoucherActionRetained       = "RETAINED"
	VoucherActionReturnOriginal = "RETURN_ORIGINAL"
	VoucherActionReissue7D      = "REISSUE_7D"
)

var (
	ErrEmptySelection           = errors.New("shipping_calc: at least 1 vault item is required")
	ErrTooManyItems             = errors.New("shipping_calc: max 100 items per shipment parcel")
	ErrMultiWarehouseSplit      = errors.New("shipping_calc: items span multiple warehouses or sites")
	ErrShippingZoneUnavailable  = errors.New("shipping_calc: shipping zone unavailable")
	ErrInvalidBillingMetadata   = errors.New("shipping_calc: invalid item shipping billing metadata")
	ErrInvalidZoneConfiguration = errors.New("shipping_calc: invalid zone configuration")
)

// ZoneUnavailableError carries a machine-readable reason for HTTP 422 responses.
type ZoneUnavailableError struct {
	Reason  string
	Message string
}

func (e *ZoneUnavailableError) Error() string {
	return fmt.Sprintf("%s: %s", e.Reason, e.Message)
}

func (e *ZoneUnavailableError) Unwrap() error {
	return ErrShippingZoneUnavailable
}

// GatewayFeeConfig defines optional external shipping payment gateway fee (pure integer).
type GatewayFeeConfig struct {
	FixedMinor int64  `json:"fixed_minor"`
	RateBps    uint32 `json:"rate_bps"`
}

// ZoneRule is a matched shipping zone configuration snapshot.
type ZoneRule struct {
	ID                  idgen.ID
	SiteCode            string
	WarehouseID         idgen.ID
	ZoneCode            string
	ZoneName            string
	PostalStart         string
	PostalEnd           string
	BoxSlotCapacity     uint8
	Currency            string
	CardBoxFeeMinor     *int64
	SealedPieceFeeMinor *int64
	InsuranceRateBps    uint32
	InsuranceMinMinor   int64
	GatewayFeeConfig    *GatewayFeeConfig
	Version             uint64
	IsActive            bool
}

// QuoteItemInput represents one selected vault item for quote or shortage recalculation.
type QuoteItemInput struct {
	VaultItemID    idgen.ID
	Version        uint64
	SiteCode       string
	WarehouseID    idgen.ID
	SKUCode        string
	SKUName        string
	SKUType        string
	BillingMode    string // SLOT_BOX | PER_PIECE
	SlotUnits      uint8
	PieceUnits     uint8 // defaults to 1 when BillingMode == PER_PIECE and PieceUnits == 0
	FrozenFMVMinor int64
	SupplySource   string // IN_VAULT | PREORDER_QUOTA
}

// VoucherInput is the S7.1 shipping voucher hook (only offsets up to 1 card box fee).
type VoucherInput struct {
	VoucherID        idgen.ID
	OneBoxFree       bool
	MaxDiscountMinor int64
	ExpiresAt        *time.Time
}

type ItemAllocation struct {
	VaultItemID             idgen.ID `json:"vault_item_id"`
	AllocatedInsuranceMinor int64    `json:"allocated_insurance_minor"`
}

type QuoteResult struct {
	ZoneID                  idgen.ID         `json:"zone_id"`
	SiteCode                string           `json:"site_code"`
	WarehouseID             idgen.ID         `json:"warehouse_id"`
	PostalCode              string           `json:"postal_code"`
	ZoneCode                string           `json:"zone_code"`
	ZoneName                string           `json:"zone_name"`
	ZoneVersion             uint64           `json:"zone_version"`
	Currency                string           `json:"currency"`
	BoxSlotCapacity         uint8            `json:"box_slot_capacity"`
	CardBoxFeeUnitMinor     *int64           `json:"card_box_fee_unit_minor,omitempty"`
	SealedPieceFeeUnitMinor *int64           `json:"sealed_piece_fee_unit_minor,omitempty"`
	ItemCount               int              `json:"item_count"`
	TotalSlots              int64            `json:"total_slots"`
	BoxCount                int64            `json:"box_count"`
	PieceCount              int64            `json:"piece_count"`
	PreorderCount           int              `json:"preorder_count"`
	TotalFMVMinor           int64            `json:"total_fmv_minor"`
	BoxFeeMinor             int64            `json:"box_fee_minor"`
	PieceFeeMinor           int64            `json:"piece_fee_minor"`
	InsuranceRateBps        uint32           `json:"insurance_rate_bps"`
	InsuranceMinMinor       int64            `json:"insurance_min_minor"`
	InsuranceFeeMinor       int64            `json:"insurance_fee_minor"`
	ItemAllocations         []ItemAllocation `json:"item_allocations"`
	AppliedVoucherID        *idgen.ID        `json:"applied_voucher_id,omitempty"`
	VoucherDiscountMinor    int64            `json:"voucher_discount_minor"`
	GatewayFeeMinor         int64            `json:"gateway_fee_minor"`
	PayableFeeMinor         int64            `json:"payable_fee_minor"`
	PaymentKind             string           `json:"payment_kind"`
	QuoteDigest             string           `json:"quote_digest"`
}

// MatchUniqueZone matches postalCode against active zones of the target site & warehouse.
// Postal codes are compared as trimmed strings preserving leading zeros (e.g. "01234").
func MatchUniqueZone(zones []ZoneRule, postalCode string) (ZoneRule, error) {
	p := strings.TrimSpace(postalCode)
	if p == "" {
		return ZoneRule{}, &ZoneUnavailableError{
			Reason:  ReasonPostalOutOfCoverage,
			Message: "postal code is empty",
		}
	}
	var matched []ZoneRule
	for _, z := range zones {
		if !z.IsActive {
			continue
		}
		start := strings.TrimSpace(z.PostalStart)
		end := strings.TrimSpace(z.PostalEnd)
		if start == "" || end == "" || start > end {
			continue
		}
		if p >= start && p <= end {
			matched = append(matched, z)
		}
	}
	if len(matched) == 0 {
		return ZoneRule{}, &ZoneUnavailableError{
			Reason:  ReasonPostalOutOfCoverage,
			Message: fmt.Sprintf("postal code %q is outside shipping coverage", p),
		}
	}
	if len(matched) > 1 {
		return ZoneRule{}, &ZoneUnavailableError{
			Reason:  ReasonPostalOverlap,
			Message: fmt.Sprintf("postal code %q matches %d active zones", p, len(matched)),
		}
	}
	return matched[0], nil
}

// ComputeInsuranceFee computes whole-order insurance fee using pure *big.Int arithmetic.
// Rule (S5.2 §1.4):
// - If rateBps == 0 -> fee is 0 (waives insurance_min_minor).
// - Otherwise round(totalFMV * rateBps / 10000) once at parcel level, then max(..., minMinor).
func ComputeInsuranceFee(totalFMVMinor int64, rateBps uint32, minMinor int64) int64 {
	if rateBps == 0 || totalFMVMinor <= 0 {
		return 0
	}
	num := new(big.Int).Mul(big.NewInt(totalFMVMinor), big.NewInt(int64(rateBps)))
	num.Add(num, big.NewInt(5000))
	q := new(big.Int).Quo(num, big.NewInt(10000))
	fee := q.Int64()
	if minMinor > fee {
		fee = minMinor
	}
	return fee
}

// AllocateInsuranceLargestRemainder distributes totalInsuranceMinor across items deterministically
// so SUM(allocated) == totalInsuranceMinor strictly holds with zero floating point math.
func AllocateInsuranceLargestRemainder(items []QuoteItemInput, totalInsuranceMinor int64) []ItemAllocation {
	out := make([]ItemAllocation, len(items))
	if len(items) == 0 {
		return out
	}
	if totalInsuranceMinor <= 0 {
		for i, it := range items {
			out[i] = ItemAllocation{VaultItemID: it.VaultItemID, AllocatedInsuranceMinor: 0}
		}
		return out
	}

	totalFMV := big.NewInt(0)
	for _, it := range items {
		totalFMV.Add(totalFMV, big.NewInt(it.FrozenFMVMinor))
	}
	if totalFMV.Sign() <= 0 {
		for i, it := range items {
			out[i] = ItemAllocation{VaultItemID: it.VaultItemID, AllocatedInsuranceMinor: 0}
		}
		return out
	}

	type remEntry struct {
		idx       int
		vaultID   idgen.ID
		remainder *big.Int
	}
	insBig := big.NewInt(totalInsuranceMinor)
	entries := make([]remEntry, len(items))
	var sumBase int64

	for i, it := range items {
		num := new(big.Int).Mul(insBig, big.NewInt(it.FrozenFMVMinor))
		q := new(big.Int)
		r := new(big.Int)
		q.QuoRem(num, totalFMV, r)
		base := q.Int64()
		out[i] = ItemAllocation{
			VaultItemID:             it.VaultItemID,
			AllocatedInsuranceMinor: base,
		}
		sumBase += base
		entries[i] = remEntry{
			idx:       i,
			vaultID:   it.VaultItemID,
			remainder: r,
		}
	}

	leftover := totalInsuranceMinor - sumBase
	if leftover > 0 {
		sort.Slice(entries, func(i, j int) bool {
			cmp := entries[i].remainder.Cmp(entries[j].remainder)
			if cmp != 0 {
				return cmp > 0 // larger remainder first
			}
			return entries[i].vaultID < entries[j].vaultID // deterministic tie-break
		})
		for k := int64(0); k < leftover && int(k) < len(entries); k++ {
			out[entries[k].idx].AllocatedInsuranceMinor++
		}
	}
	return out
}

// ComputeGatewayFee computes optional external shipping payment gateway fee using pure *big.Int.
// When subtotal <= 0 (0-payable免付), gateway fee is strictly 0.
func ComputeGatewayFee(subtotalMinor int64, cfg *GatewayFeeConfig) int64 {
	if subtotalMinor <= 0 || cfg == nil {
		return 0
	}
	fee := cfg.FixedMinor
	if fee < 0 {
		fee = 0
	}
	if cfg.RateBps > 0 {
		num := new(big.Int).Mul(big.NewInt(subtotalMinor), big.NewInt(int64(cfg.RateBps)))
		num.Add(num, big.NewInt(5000))
		q := new(big.Int).Quo(num, big.NewInt(10000))
		fee += q.Int64()
	}
	return fee
}

// ComputeQuote runs the authoritative S5.2 shipping fee engine.
func ComputeQuote(postalCode string, zone ZoneRule, rawItems []QuoteItemInput, voucher *VoucherInput) (QuoteResult, error) {
	if len(rawItems) == 0 {
		return QuoteResult{}, ErrEmptySelection
	}
	if len(rawItems) > MaxItemsPerParcel {
		return QuoteResult{}, ErrTooManyItems
	}
	if !zone.IsActive || zone.BoxSlotCapacity == 0 || zone.InsuranceRateBps > MaxInsuranceRateBps || zone.InsuranceMinMinor < 0 {
		return QuoteResult{}, ErrInvalidZoneConfiguration
	}

	// Copy and sort deterministically by VaultItemID ASC for canonical quote_digest & allocation.
	items := make([]QuoteItemInput, len(rawItems))
	copy(items, rawItems)
	sort.Slice(items, func(i, j int) bool { return items[i].VaultItemID < items[j].VaultItemID })

	siteCode := strings.ToUpper(strings.TrimSpace(items[0].SiteCode))
	whID := items[0].WarehouseID
	if siteCode == "" || whID == 0 {
		return QuoteResult{}, ErrMultiWarehouseSplit
	}
	if !strings.EqualFold(zone.SiteCode, siteCode) || zone.WarehouseID != whID {
		return QuoteResult{}, ErrMultiWarehouseSplit
	}

	var totalSlots int64
	var totalPieces int64
	var totalFMV int64
	var preorderCount int
	seen := make(map[idgen.ID]struct{}, len(items))

	for idx, it := range items {
		if _, dup := seen[it.VaultItemID]; dup {
			return QuoteResult{}, ErrInvalidBillingMetadata
		}
		seen[it.VaultItemID] = struct{}{}
		if !strings.EqualFold(strings.TrimSpace(it.SiteCode), siteCode) || it.WarehouseID != whID {
			return QuoteResult{}, ErrMultiWarehouseSplit
		}
		if it.FrozenFMVMinor <= 0 {
			return QuoteResult{}, ErrInvalidBillingMetadata
		}
		totalFMV += it.FrozenFMVMinor
		if strings.EqualFold(strings.TrimSpace(it.SupplySource), "PREORDER_QUOTA") {
			preorderCount++
		}

		mode := strings.ToUpper(strings.TrimSpace(it.BillingMode))
		switch mode {
		case BillingModeSlotBox:
			if it.SlotUnits == 0 {
				return QuoteResult{}, ErrInvalidBillingMetadata
			}
			totalSlots += int64(it.SlotUnits)
			items[idx].BillingMode = BillingModeSlotBox
			items[idx].PieceUnits = 0
		case BillingModePerPiece:
			pu := it.PieceUnits
			if pu == 0 {
				pu = 1
			}
			totalPieces += int64(pu)
			items[idx].BillingMode = BillingModePerPiece
			items[idx].SlotUnits = 0
			items[idx].PieceUnits = pu
		default:
			return QuoteResult{}, ErrInvalidBillingMetadata
		}
	}

	capPerBox := int64(zone.BoxSlotCapacity)
	var boxCount int64
	if totalSlots > 0 {
		boxCount = (totalSlots + capPerBox - 1) / capPerBox
	}

	// Only validate fee tiers actually required by this parcel (S5.2 §1.3).
	var boxFeeMinor int64
	if boxCount > 0 {
		if zone.CardBoxFeeMinor == nil {
			return QuoteResult{}, &ZoneUnavailableError{
				Reason:  ReasonBillingModeSupported,
				Message: fmt.Sprintf("zone %s does not configure card_box_fee_minor", zone.ZoneCode),
			}
		}
		if *zone.CardBoxFeeMinor < 0 {
			return QuoteResult{}, ErrInvalidZoneConfiguration
		}
		boxFeeMinor = boxCount * (*zone.CardBoxFeeMinor)
	}

	var pieceFeeMinor int64
	if totalPieces > 0 {
		if zone.SealedPieceFeeMinor == nil {
			return QuoteResult{}, &ZoneUnavailableError{
				Reason:  ReasonBillingModeSupported,
				Message: fmt.Sprintf("zone %s does not configure sealed_piece_fee_minor", zone.ZoneCode),
			}
		}
		if *zone.SealedPieceFeeMinor < 0 {
			return QuoteResult{}, ErrInvalidZoneConfiguration
		}
		pieceFeeMinor = totalPieces * (*zone.SealedPieceFeeMinor)
	}

	// Voucher discount hook (S7.1): strictly applies only when boxCount >= 1, capped at 1 box fee.
	var voucherDiscount int64
	var appliedVoucherID *idgen.ID
	if voucher != nil && voucher.VoucherID != 0 && boxCount >= 1 && zone.CardBoxFeeMinor != nil {
		oneBox := *zone.CardBoxFeeMinor
		if voucher.OneBoxFree {
			voucherDiscount = oneBox
		} else if voucher.MaxDiscountMinor > 0 {
			voucherDiscount = voucher.MaxDiscountMinor
			if voucherDiscount > oneBox {
				voucherDiscount = oneBox
			}
		}
		if voucherDiscount > boxFeeMinor {
			voucherDiscount = boxFeeMinor
		}
		if voucherDiscount > 0 {
			vid := voucher.VoucherID
			appliedVoucherID = &vid
		}
	}

	insuranceFee := ComputeInsuranceFee(totalFMV, zone.InsuranceRateBps, zone.InsuranceMinMinor)
	allocations := AllocateInsuranceLargestRemainder(items, insuranceFee)

	subtotal := (boxFeeMinor - voucherDiscount) + pieceFeeMinor + insuranceFee
	if subtotal < 0 {
		subtotal = 0
	}
	gatewayFee := ComputeGatewayFee(subtotal, zone.GatewayFeeConfig)
	payable := subtotal + gatewayFee

	paymentKind := PaymentKindRequired
	if payable == 0 {
		paymentKind = PaymentKindNotRequired
		gatewayFee = 0
	}

	var unitBoxCopy, unitPieceCopy *int64
	if zone.CardBoxFeeMinor != nil {
		v := *zone.CardBoxFeeMinor
		unitBoxCopy = &v
	}
	if zone.SealedPieceFeeMinor != nil {
		v := *zone.SealedPieceFeeMinor
		unitPieceCopy = &v
	}

	res := QuoteResult{
		ZoneID:                  zone.ID,
		SiteCode:                siteCode,
		WarehouseID:             whID,
		PostalCode:              strings.TrimSpace(postalCode),
		ZoneCode:                zone.ZoneCode,
		ZoneName:                zone.ZoneName,
		ZoneVersion:             zone.Version,
		Currency:                zone.Currency,
		BoxSlotCapacity:         zone.BoxSlotCapacity,
		CardBoxFeeUnitMinor:     unitBoxCopy,
		SealedPieceFeeUnitMinor: unitPieceCopy,
		ItemCount:               len(items),
		TotalSlots:              totalSlots,
		BoxCount:                boxCount,
		PieceCount:              totalPieces,
		PreorderCount:           preorderCount,
		TotalFMVMinor:           totalFMV,
		BoxFeeMinor:             boxFeeMinor,
		PieceFeeMinor:           pieceFeeMinor,
		InsuranceRateBps:        zone.InsuranceRateBps,
		InsuranceMinMinor:       zone.InsuranceMinMinor,
		InsuranceFeeMinor:       insuranceFee,
		ItemAllocations:         allocations,
		AppliedVoucherID:        appliedVoucherID,
		VoucherDiscountMinor:    voucherDiscount,
		GatewayFeeMinor:         gatewayFee,
		PayableFeeMinor:         payable,
		PaymentKind:             paymentKind,
	}
	res.QuoteDigest = buildQuoteDigest(res, items)
	return res, nil
}

func buildQuoteDigest(q QuoteResult, orderedItems []QuoteItemInput) string {
	var b strings.Builder
	b.WriteString("v1|")
	b.WriteString(q.SiteCode)
	b.WriteByte('|')
	fmt.Fprintf(&b, "%d|%s|%s|%d|%s|%d|", q.WarehouseID, q.PostalCode, q.ZoneCode, q.ZoneVersion, q.Currency, q.BoxSlotCapacity)
	if q.CardBoxFeeUnitMinor != nil {
		fmt.Fprintf(&b, "%d", *q.CardBoxFeeUnitMinor)
	} else {
		b.WriteString("NULL")
	}
	b.WriteByte('|')
	if q.SealedPieceFeeUnitMinor != nil {
		fmt.Fprintf(&b, "%d", *q.SealedPieceFeeUnitMinor)
	} else {
		b.WriteString("NULL")
	}
	var vid idgen.ID
	if q.AppliedVoucherID != nil {
		vid = *q.AppliedVoucherID
	}
	fmt.Fprintf(&b, "|%d|%d|%d|%d|%d|%d|%d|%d|%d|",
		q.InsuranceRateBps, q.InsuranceMinMinor,
		q.BoxFeeMinor, q.PieceFeeMinor, q.InsuranceFeeMinor,
		vid, q.VoucherDiscountMinor, q.GatewayFeeMinor, q.PayableFeeMinor)
	for _, it := range orderedItems {
		fmt.Fprintf(&b, "%d:%d:%s:%d:%d:%d;",
			it.VaultItemID, it.Version, it.BillingMode, it.SlotUnits, it.PieceUnits, it.FrozenFMVMinor)
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

// OriginalParcelSnapshot carries the frozen fee terms of a parcel for shortage recalculation.
type OriginalParcelSnapshot struct {
	SiteCode                      string
	WarehouseID                   idgen.ID
	BoxSlotCapacity               uint8
	CardBoxFeeUnitMinor           *int64
	SealedPieceFeeUnitMinor       *int64
	InsuranceRateBps              uint32
	InsuranceMinMinor             int64
	BoxFeeMinor                   int64
	PieceFeeMinor                 int64
	InsuranceFeeMinor             int64
	AppliedVoucherID              *idgen.ID
	VoucherOneBoxFree             bool
	VoucherDiscountMinor          int64
	GatewayFeeMinor               int64
	PayableFeeMinor               int64
	AlreadyRefundedFreightMinor   int64
	AlreadyRefundedInsuranceMinor int64
}

type ShortageRefundResult struct {
	ParcelCancelled        bool   `json:"parcel_cancelled"`
	NewBoxCount            int64  `json:"new_box_count"`
	NewPieceCount          int64  `json:"new_piece_count"`
	NewBoxFeeMinor         int64  `json:"new_box_fee_minor"`
	NewPieceFeeMinor       int64  `json:"new_piece_fee_minor"`
	NewInsuranceFeeMinor   int64  `json:"new_insurance_fee_minor"`
	NewVoucherDiscount     int64  `json:"new_voucher_discount_minor"`
	FreightRefundDelta     int64  `json:"freight_refund_delta_minor"`
	InsuranceRefundDelta   int64  `json:"insurance_refund_delta_minor"`
	TotalRefundDelta       int64  `json:"total_refund_delta_minor"`
	VoucherAction          string `json:"voucher_action"`
}

// ComputeShortageRefundDelta recalculates parcel freight & insurance after one or more items become unavailable.
// Guarantees:
// - Cumulative refunded freight + insurance NEVER exceeds original PayableFeeMinor.
// - If last card box disappears (newBoxCount == 0) while a voucher was used, voucher is returned/reissued (7d if expired)
//   and freight delta reflects loss of voucher discount (matching S5.2 §5.4).
// - Repeated calls after cumulative refund already recorded return 0 delta (idempotent).
func ComputeShortageRefundDelta(orig OriginalParcelSnapshot, remaining []QuoteItemInput, voucherExpired bool) ShortageRefundResult {
	origPaidIns := orig.InsuranceFeeMinor
	if origPaidIns > orig.PayableFeeMinor {
		origPaidIns = orig.PayableFeeMinor
	}
	if origPaidIns < 0 {
		origPaidIns = 0
	}
	origPaidFreight := orig.PayableFeeMinor - origPaidIns
	if origPaidFreight < 0 {
		origPaidFreight = 0
	}

	hasVoucher := orig.AppliedVoucherID != nil && *orig.AppliedVoucherID != 0 && orig.VoucherDiscountMinor > 0
	voucherReturnAction := func() string {
		if !hasVoucher {
			return VoucherActionNone
		}
		if voucherExpired {
			return VoucherActionReissue7D
		}
		return VoucherActionReturnOriginal
	}

	// Case 1: All items cancelled -> cancel entire parcel and refund all remaining paid freight & insurance.
	if len(remaining) == 0 {
		fDelta := origPaidFreight - orig.AlreadyRefundedFreightMinor
		if fDelta < 0 {
			fDelta = 0
		}
		iDelta := origPaidIns - orig.AlreadyRefundedInsuranceMinor
		if iDelta < 0 {
			iDelta = 0
		}
		fDelta, iDelta = clampToPaidCap(orig, fDelta, iDelta)
		return ShortageRefundResult{
			ParcelCancelled:      true,
			FreightRefundDelta:   fDelta,
			InsuranceRefundDelta: iDelta,
			TotalRefundDelta:     fDelta + iDelta,
			VoucherAction:        voucherReturnAction(),
		}
	}

	capPerBox := int64(orig.BoxSlotCapacity)
	if capPerBox <= 0 {
		capPerBox = DefaultBoxSlotCapacity
	}
	var newSlots, newPieces, newFMV int64
	for _, it := range remaining {
		newFMV += it.FrozenFMVMinor
		if strings.EqualFold(it.BillingMode, BillingModePerPiece) {
			pu := int64(it.PieceUnits)
			if pu <= 0 {
				pu = 1
			}
			newPieces += pu
		} else {
			newSlots += int64(it.SlotUnits)
		}
	}
	var newBoxCount int64
	if newSlots > 0 {
		newBoxCount = (newSlots + capPerBox - 1) / capPerBox
	}
	var newBoxFee int64
	if newBoxCount > 0 && orig.CardBoxFeeUnitMinor != nil {
		newBoxFee = newBoxCount * (*orig.CardBoxFeeUnitMinor)
	}
	var newPieceFee int64
	if newPieces > 0 && orig.SealedPieceFeeUnitMinor != nil {
		newPieceFee = newPieces * (*orig.SealedPieceFeeUnitMinor)
	}

	voucherAction := VoucherActionNone
	var newVoucherDiscount int64
	if hasVoucher {
		if newBoxCount == 0 {
			// Last card box disappeared -> voucher cannot apply to sealed pieces; return/reissue voucher
			voucherAction = voucherReturnAction()
			newVoucherDiscount = 0
		} else {
			voucherAction = VoucherActionRetained
			newVoucherDiscount = orig.VoucherDiscountMinor
			if newVoucherDiscount > newBoxFee {
				newVoucherDiscount = newBoxFee
			}
		}
	}

	newNetFreight := (newBoxFee - newVoucherDiscount) + newPieceFee
	if newNetFreight < 0 {
		newNetFreight = 0
	}
	newIns := ComputeInsuranceFee(newFMV, orig.InsuranceRateBps, orig.InsuranceMinMinor)

	// Gateway fee on original order is non-refundable unless parcel is fully cancelled (or exceeds paid cap);
	// compare against original freight component excluding gateway fee first, capped by origPaidFreight.
	origNetFreightExclGW := (orig.BoxFeeMinor - orig.VoucherDiscountMinor) + orig.PieceFeeMinor
	if origNetFreightExclGW < 0 {
		origNetFreightExclGW = 0
	}
	if origNetFreightExclGW > origPaidFreight {
		origNetFreightExclGW = origPaidFreight
	}
	targetFreightRefund := origNetFreightExclGW - newNetFreight
	if targetFreightRefund < 0 {
		targetFreightRefund = 0
	}
	fDelta := targetFreightRefund - orig.AlreadyRefundedFreightMinor
	if fDelta < 0 {
		fDelta = 0
	}

	targetInsRefund := origPaidIns - newIns
	if targetInsRefund < 0 {
		targetInsRefund = 0
	}
	iDelta := targetInsRefund - orig.AlreadyRefundedInsuranceMinor
	if iDelta < 0 {
		iDelta = 0
	}

	fDelta, iDelta = clampToPaidCap(orig, fDelta, iDelta)
	return ShortageRefundResult{
		ParcelCancelled:      false,
		NewBoxCount:          newBoxCount,
		NewPieceCount:        newPieces,
		NewBoxFeeMinor:       newBoxFee,
		NewPieceFeeMinor:     newPieceFee,
		NewInsuranceFeeMinor: newIns,
		NewVoucherDiscount:   newVoucherDiscount,
		FreightRefundDelta:   fDelta,
		InsuranceRefundDelta: iDelta,
		TotalRefundDelta:     fDelta + iDelta,
		VoucherAction:        voucherAction,
	}
}

func clampToPaidCap(orig OriginalParcelSnapshot, fDelta, iDelta int64) (int64, int64) {
	already := orig.AlreadyRefundedFreightMinor + orig.AlreadyRefundedInsuranceMinor
	rem := orig.PayableFeeMinor - already
	if rem <= 0 {
		return 0, 0
	}
	if fDelta+iDelta <= rem {
		return fDelta, iDelta
	}
	if fDelta >= rem {
		return rem, 0
	}
	return fDelta, rem - fDelta
}
