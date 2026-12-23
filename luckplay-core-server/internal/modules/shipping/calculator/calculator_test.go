package calculator

import (
	"errors"
	"testing"

	"luckplay-core-server/internal/platform/idgen"
)

func i64p(v int64) *int64 { return &v }

func makeZone(boxFee, pieceFee *int64, insBps uint32, insMin int64, ver uint64) ZoneRule {
	return ZoneRule{
		ID:                  1001,
		SiteCode:            "TH",
		WarehouseID:         2001,
		ZoneCode:            "TH_BKK",
		ZoneName:            "Bangkok Metro",
		PostalStart:         "10000",
		PostalEnd:           "12999",
		BoxSlotCapacity:     15,
		Currency:            "THB",
		CardBoxFeeMinor:     boxFee,
		SealedPieceFeeMinor: pieceFee,
		InsuranceRateBps:    insBps,
		InsuranceMinMinor:   insMin,
		Version:             ver,
		IsActive:            true,
	}
}

func TestSlotBoundaryAndMixedParcel(t *testing.T) {
	zone := makeZone(i64p(4500), i64p(6000), 150, 1000, 1)

	// 1. 1 raw card (1 slot) -> 1 box
	q1, err := ComputeQuote("10110", zone, []QuoteItemInput{
		{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
	}, nil)
	if err != nil {
		t.Fatalf("1 raw card quote failed: %v", err)
	}
	if q1.TotalSlots != 1 || q1.BoxCount != 1 || q1.BoxFeeMinor != 4500 || q1.PieceCount != 0 {
		t.Fatalf("unexpected 1-slot quote: %+v", q1)
	}
	// FMV 100.00 * 1.5% = 1.50 (150 minor) < min 10.00 (1000 minor) -> 1000 minor
	if q1.InsuranceFeeMinor != 1000 || q1.PayableFeeMinor != 5500 {
		t.Fatalf("expected min insurance 1000 & payable 5500, got ins=%d pay=%d", q1.InsuranceFeeMinor, q1.PayableFeeMinor)
	}

	// 2. 3 sealed packs (3 * 5 = 15 slots) -> exact 1 box
	q15, err := ComputeQuote("10110", zone, []QuoteItemInput{
		{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
		{VaultItemID: 2, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
		{VaultItemID: 3, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
	}, nil)
	if err != nil {
		t.Fatalf("15-slot quote failed: %v", err)
	}
	if q15.TotalSlots != 15 || q15.BoxCount != 1 || q15.BoxFeeMinor != 4500 {
		t.Fatalf("expected 15 slots = 1 box, got slots=%d boxes=%d", q15.TotalSlots, q15.BoxCount)
	}

	// 3. 16 slots (3 slabs + 1 raw) -> 2 boxes
	q16, err := ComputeQuote("10110", zone, []QuoteItemInput{
		{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
		{VaultItemID: 2, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
		{VaultItemID: 3, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 20000},
		{VaultItemID: 4, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
	}, nil)
	if err != nil {
		t.Fatalf("16-slot quote failed: %v", err)
	}
	if q16.TotalSlots != 16 || q16.BoxCount != 2 || q16.BoxFeeMinor != 9000 {
		t.Fatalf("expected 16 slots = 2 boxes, got slots=%d boxes=%d", q16.TotalSlots, q16.BoxCount)
	}

	// 4. Mixed: 1 raw (1 slot) + 1 sealed pack (5 slots) + 1 sealed box (PER_PIECE) -> 6 slots (1 box) + 1 piece
	qMix, err := ComputeQuote("10110", zone, []QuoteItemInput{
		{VaultItemID: 10, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
		{VaultItemID: 11, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 30000},
		{VaultItemID: 12, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModePerPiece, SlotUnits: 0, PieceUnits: 1, FrozenFMVMinor: 160000},
	}, nil)
	if err != nil {
		t.Fatalf("mixed quote failed: %v", err)
	}
	if qMix.TotalSlots != 6 || qMix.BoxCount != 1 || qMix.PieceCount != 1 || qMix.BoxFeeMinor != 4500 || qMix.PieceFeeMinor != 6000 {
		t.Fatalf("unexpected mixed quote: %+v", qMix)
	}
	// Total FMV = 200000 * 1.5% = 3000
	if qMix.InsuranceFeeMinor != 3000 || qMix.PayableFeeMinor != 13500 {
		t.Fatalf("expected ins 3000 & payable 13500, got ins=%d payable=%d", qMix.InsuranceFeeMinor, qMix.PayableFeeMinor)
	}

	// 5. Pure sealed boxes (0 slots, 2 pieces) with card_box_fee_minor = NULL MUST succeed
	boxOnlyZone := makeZone(nil, i64p(6000), 0, 500, 1)
	qBoxOnly, err := ComputeQuote("10110", boxOnlyZone, []QuoteItemInput{
		{VaultItemID: 20, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModePerPiece, PieceUnits: 2, FrozenFMVMinor: 100000},
	}, nil)
	if err != nil {
		t.Fatalf("pure sealed box quote failed: %v", err)
	}
	if qBoxOnly.BoxCount != 0 || qBoxOnly.PieceCount != 2 || qBoxOnly.PieceFeeMinor != 12000 || qBoxOnly.InsuranceFeeMinor != 0 {
		t.Fatalf("expected 0 boxes, 2 pieces, 0 insurance (bps=0 waives min), got %+v", qBoxOnly)
	}
}

func TestLargestRemainderConservationAndDeterminism(t *testing.T) {
	// 3 equal-value cards sharing 1000 minor insurance -> 334, 333, 333 (sum strictly == 1000)
	zone := makeZone(i64p(4500), nil, 100, 1000, 1)
	items := []QuoteItemInput{
		{VaultItemID: 303, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
		{VaultItemID: 101, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
		{VaultItemID: 202, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000},
	}
	q, err := ComputeQuote("10110", zone, items, nil)
	if err != nil {
		t.Fatalf("quote failed: %v", err)
	}
	if q.InsuranceFeeMinor != 1000 {
		t.Fatalf("expected 1000 insurance, got %d", q.InsuranceFeeMinor)
	}
	var sum int64
	for _, a := range q.ItemAllocations {
		sum += a.AllocatedInsuranceMinor
	}
	if sum != q.InsuranceFeeMinor {
		t.Fatalf("conservation violated: sum=%d != total=%d", sum, q.InsuranceFeeMinor)
	}
	// Deterministic order by VaultItemID ASC: 101 gets 334, 202 gets 333, 303 gets 333
	if q.ItemAllocations[0].VaultItemID != 101 || q.ItemAllocations[0].AllocatedInsuranceMinor != 334 ||
		q.ItemAllocations[1].VaultItemID != 202 || q.ItemAllocations[1].AllocatedInsuranceMinor != 333 ||
		q.ItemAllocations[2].VaultItemID != 303 || q.ItemAllocations[2].AllocatedInsuranceMinor != 333 {
		t.Fatalf("unexpected deterministic allocation: %+v", q.ItemAllocations)
	}
}

func TestZoneMatchingErrorsGuardsAndDigest(t *testing.T) {
	z1 := makeZone(i64p(4500), nil, 150, 0, 1)
	z1.PostalStart = "01000"
	z1.PostalEnd = "09999"

	// Leading zero match works
	matched, err := MatchUniqueZone([]ZoneRule{z1}, "01234")
	if err != nil || matched.ZoneCode != "TH_BKK" {
		t.Fatalf("expected leading zero match, got err=%v", err)
	}

	// Out of coverage -> 422 SHIPPING_ZONE_UNAVAILABLE / POSTAL_OUT_OF_COVERAGE
	_, err = MatchUniqueZone([]ZoneRule{z1}, "10110")
	var zuErr *ZoneUnavailableError
	if !errors.As(err, &zuErr) || zuErr.Reason != ReasonPostalOutOfCoverage {
		t.Fatalf("expected POSTAL_OUT_OF_COVERAGE, got %v", err)
	}

	// Overlap -> POSTAL_ZONE_OVERLAP
	z2 := z1
	z2.ID = 1002
	z2.ZoneCode = "TH_OVERLAP"
	_, err = MatchUniqueZone([]ZoneRule{z1, z2}, "05000")
	if !errors.As(err, &zuErr) || zuErr.Reason != ReasonPostalOverlap {
		t.Fatalf("expected POSTAL_ZONE_OVERLAP, got %v", err)
	}

	// Missing required tier (sealed_piece_fee_minor == nil) -> BILLING_MODE_UNSUPPORTED
	_, err = ComputeQuote("01234", z1, []QuoteItemInput{
		{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModePerPiece, PieceUnits: 1, FrozenFMVMinor: 50000},
	}, nil)
	if !errors.As(err, &zuErr) || zuErr.Reason != ReasonBillingModeSupported {
		t.Fatalf("expected BILLING_MODE_UNSUPPORTED, got %v", err)
	}

	// Over 100 items rejected
	tooMany := make([]QuoteItemInput, 101)
	for i := range tooMany {
		tooMany[i] = QuoteItemInput{VaultItemID: idgen.ID(i + 1), Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 1000}
	}
	if _, err := ComputeQuote("01234", z1, tooMany, nil); !errors.Is(err, ErrTooManyItems) {
		t.Fatalf("expected ErrTooManyItems, got %v", err)
	}

	// Cross warehouse rejected
	_, err = ComputeQuote("01234", z1, []QuoteItemInput{
		{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 1000},
		{VaultItemID: 2, Version: 1, SiteCode: "TH", WarehouseID: 2002, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 1000},
	}, nil)
	if !errors.Is(err, ErrMultiWarehouseSplit) {
		t.Fatalf("expected ErrMultiWarehouseSplit, got %v", err)
	}

	// Same price but zone upgraded to version 2 -> quote_digest MUST change
	item := []QuoteItemInput{{VaultItemID: 1, Version: 1, SiteCode: "TH", WarehouseID: 2001, BillingMode: BillingModeSlotBox, SlotUnits: 1, FrozenFMVMinor: 10000}}
	qV1, err := ComputeQuote("01234", z1, item, nil)
	if err != nil {
		t.Fatal(err)
	}
	z1v2 := z1
	z1v2.Version = 2
	qV2, err := ComputeQuote("01234", z1v2, item, nil)
	if err != nil {
		t.Fatal(err)
	}
	if qV1.QuoteDigest == qV2.QuoteDigest {
		t.Fatalf("expected quote_digest to change on zone version bump")
	}
}

func TestShortageRefundDeltaS52Spec(t *testing.T) {
	// Exact S5.2 §5.4 example:
	// Original parcel: 1 sealed pack (5 slots = 1 box ฿45, voucher -฿30) + 1 sealed box (฿60), insurance 0 -> paid ฿75 (7500 minor)
	vid := idgen.ID(9001)
	orig := OriginalParcelSnapshot{
		SiteCode:                "TH",
		WarehouseID:             2001,
		BoxSlotCapacity:         15,
		CardBoxFeeUnitMinor:     i64p(4500),
		SealedPieceFeeUnitMinor: i64p(6000),
		InsuranceRateBps:        0,
		InsuranceMinMinor:       0,
		BoxFeeMinor:             4500,
		PieceFeeMinor:           6000,
		InsuranceFeeMinor:       0,
		AppliedVoucherID:        &vid,
		VoucherDiscountMinor:    3000,
		PayableFeeMinor:         7500,
	}

	// Case A: Sealed pack unavailable, only 1 sealed box remains -> refund ฿15 (1500) + return original voucher
	resA := ComputeShortageRefundDelta(orig, []QuoteItemInput{
		{VaultItemID: 2, BillingMode: BillingModePerPiece, PieceUnits: 1, FrozenFMVMinor: 100000},
	}, false)
	if resA.ParcelCancelled || resA.FreightRefundDelta != 1500 || resA.VoucherAction != VoucherActionReturnOriginal {
		t.Fatalf("Case A mismatch: %+v", resA)
	}

	// Case A (expired voucher) -> reissue 7d voucher
	resAExp := ComputeShortageRefundDelta(orig, []QuoteItemInput{
		{VaultItemID: 2, BillingMode: BillingModePerPiece, PieceUnits: 1, FrozenFMVMinor: 100000},
	}, true)
	if resAExp.VoucherAction != VoucherActionReissue7D || resAExp.FreightRefundDelta != 1500 {
		t.Fatalf("Case A expired mismatch: %+v", resAExp)
	}

	// Case B: Sealed box unavailable, only 1 sealed pack remains -> retain voucher & refund ฿60 (6000)
	resB := ComputeShortageRefundDelta(orig, []QuoteItemInput{
		{VaultItemID: 1, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 50000},
	}, false)
	if resB.ParcelCancelled || resB.FreightRefundDelta != 6000 || resB.VoucherAction != VoucherActionRetained {
		t.Fatalf("Case B mismatch: %+v", resB)
	}

	// Case C: Repeat call after refund already recorded -> 0 delta (idempotent)
	origAfterB := orig
	origAfterB.AlreadyRefundedFreightMinor = resB.FreightRefundDelta
	resBRepeat := ComputeShortageRefundDelta(origAfterB, []QuoteItemInput{
		{VaultItemID: 1, BillingMode: BillingModeSlotBox, SlotUnits: 5, FrozenFMVMinor: 50000},
	}, false)
	if resBRepeat.TotalRefundDelta != 0 {
		t.Fatalf("expected 0 repeat refund delta, got %+v", resBRepeat)
	}

	// Case D: Remaining item also unavailable -> cancel parcel & refund final ฿15 (total 6000+1500=7500 == PayableFeeMinor)
	resAllOut := ComputeShortageRefundDelta(origAfterB, nil, false)
	if !resAllOut.ParcelCancelled || resAllOut.FreightRefundDelta != 1500 || resAllOut.VoucherAction != VoucherActionReturnOriginal {
		t.Fatalf("Case D mismatch: %+v", resAllOut)
	}
}
