package oraclehub

import (
	"strings"
	"time"
)

const (
	SourceYuyuTei       = "YUYUTEI"
	SourceSnkrdunk      = "SNKRDUNK"
	SourceRenaiss       = "RENAISS"
	SourcePriceCharting = "PRICECHARTING"
	SourceCollectr      = "COLLECTR"

	StatusCandidate      = "CANDIDATE"
	StatusSelected       = "SELECTED"
	StatusRejected       = "REJECTED"
	StatusIgnoredManual  = "IGNORED_MANUAL"
	StatusIgnoredNonCard = "IGNORED_NON_CARD"

	MaxQuoteAge = 48 * time.Hour
)

type SKUProfile struct {
	ID              uint64
	SKUCode         string
	IPCode          string
	SKUType         string // RAW_CARD | GRADED_CARD | STANDARD_CARD | SEALED_*
	PrintLang       string // JA/JP, EN, etc.
	GradeEntity     string
	GradeScore      int
	GradeLabel      string
	PricingMode     string // MANUAL_APPROVED | ORACLE_SYNC
	BaseFMVMicroUSD int64
}

type RawQuote struct {
	SKUID              string         `json:"sku_id"`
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
	ObservedAtUTC      string         `json:"observed_at_utc"`
	RawEvidence        map[string]any `json:"raw_evidence,omitempty"`
}

type AdjudicatedObservation struct {
	Quote        RawQuote
	ObservedAt   time.Time
	Status       string
	RejectReason string
}

type AdjudicationResult struct {
	SKUID            uint64
	Resolved         bool
	ManualLocked     bool
	SelectedSource   string
	ResolvedMicroUSD int64
	Observations     []AdjudicatedObservation
}

func isCardSKU(skuType string) bool {
	u := strings.ToUpper(strings.TrimSpace(skuType))
	return u == "RAW_CARD" || u == "GRADED_CARD"
}

func isJapaneseLang(lang string) bool {
	u := strings.ToUpper(strings.TrimSpace(lang))
	return u == "JA" || u == "JP" || u == "JPN"
}

func isEnglishLang(lang string) bool {
	u := strings.ToUpper(strings.TrimSpace(lang))
	return u == "EN" || u == "ENG"
}

func isOnePieceIP(ip string) bool {
	u := strings.ToUpper(strings.TrimSpace(ip))
	return u == "OP" || u == "ONE_PIECE" || u == "ONEPIECE"
}

func normalizeLabel(s string) string {
	return strings.ToUpper(strings.TrimSpace(s))
}

func exactGradeMatches(sku SKUProfile, q RawQuote) bool {
	if strings.TrimSpace(q.GradeEntity) == "" || q.GradeScore <= 0 {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(sku.GradeEntity), strings.TrimSpace(q.GradeEntity)) {
		return false
	}
	if sku.GradeScore != q.GradeScore {
		return false
	}
	// Strict label equality: Black label NEVER matches Gold or Standard label.
	// Only treat "" and "STANDARD" as equivalent when the SKU itself has a standard/unspecified label.
	skuLbl := normalizeLabel(sku.GradeLabel)
	qLbl := normalizeLabel(q.GradeLabel)
	if (skuLbl == "" || skuLbl == "STANDARD") && (qLbl == "" || qLbl == "STANDARD") {
		return true
	}
	return skuLbl == qLbl
}

func conditionRank(cond string) int {
	switch strings.ToUpper(strings.TrimSpace(cond)) {
	case "A", "RAW_A", "NM":
		return 1
	case "B", "RAW_B", "LP":
		return 2
	case "C", "RAW_C", "MP":
		return 3
	case "D", "RAW_D", "HP":
		return 4
	default:
		return 99
	}
}

// AdjudicateSKU applies the exact deterministic 5-source priority & eligibility rules (D-090 / D-098 / S8.1)
// using pure integer micro_usd math (zero floating-point operations):
//   - Non-card SKUs (SEALED_* / STANDARD_CARD): IGNORED_NON_CARD.
//   - JP Raw: YUYUTEI (in_stock=true) -> fallback max(PRICECHARTING, COLLECTR) [tie -> PRICECHARTING].
//   - JP Graded: SNKRDUNK (exact grade+score+label & listing_count>=2, lowest ask) -> fallback max(PC, Collectr).
//   - EN One Piece: RENAISS (Raw cascades strictly A->B->C->D first valid; Graded exact entity+score+label) -> fallback max(PC, Collectr).
//   - EN Pokemon & other cards: max(PRICECHARTING, COLLECTR) [tie -> PRICECHARTING].
//   - MANUAL_APPROVED SKUs preserve winning reference in ResolvedMicroUSD (for S8.2 C-05 crash risk check)
//     while marking observation IGNORED_MANUAL so automated FMV sync NEVER overwrites manual lock.
func AdjudicateSKU(sku SKUProfile, quotes []RawQuote, nowUTC time.Time) AdjudicationResult {
	now := nowUTC.UTC()
	res := AdjudicationResult{
		SKUID:        sku.ID,
		ManualLocked: strings.EqualFold(strings.TrimSpace(sku.PricingMode), "MANUAL_APPROVED"),
		Observations: make([]AdjudicatedObservation, len(quotes)),
	}

	if !isCardSKU(sku.SKUType) {
		for i, q := range quotes {
			ts := parseObservedTime(q.ObservedAtUTC, now)
			res.Observations[i] = AdjudicatedObservation{
				Quote:        q,
				ObservedAt:   ts,
				Status:       StatusIgnoredNonCard,
				RejectReason: "NON_CARD_EXEMPT",
			}
		}
		return res
	}

	// Step 1: validate baseline freshness, confidence, and source-specific structural rules.
	eligibleIdx := make([]int, 0, len(quotes))
	for i, q := range quotes {
		src := strings.ToUpper(strings.TrimSpace(q.SourceCode))
		q.SourceCode = src
		ts := parseObservedTime(q.ObservedAtUTC, now)
		obs := AdjudicatedObservation{
			Quote:      q,
			ObservedAt: ts,
			Status:     StatusCandidate,
		}

		if q.RawPriceMinor <= 0 || q.NormalizedMicroUSD <= 0 {
			obs.Status = StatusRejected
			obs.RejectReason = "NON_POSITIVE_PRICE"
			res.Observations[i] = obs
			continue
		}
		if strings.EqualFold(strings.TrimSpace(q.ConfidenceTier), "LOW_MANUAL_ONLY") {
			obs.Status = StatusRejected
			obs.RejectReason = "LOW_CONFIDENCE"
			res.Observations[i] = obs
			continue
		}
		if now.Sub(ts) > MaxQuoteAge || ts.Sub(now) > 10*time.Minute {
			obs.Status = StatusRejected
			obs.RejectReason = "STALE_QUOTE"
			res.Observations[i] = obs
			continue
		}

		switch src {
		case SourceYuyuTei:
			if !q.InStock {
				obs.Status = StatusRejected
				obs.RejectReason = "OUT_OF_STOCK"
				res.Observations[i] = obs
				continue
			}
		case SourceSnkrdunk:
			if strings.EqualFold(sku.SKUType, "GRADED_CARD") && !exactGradeMatches(sku, q) {
				obs.Status = StatusRejected
				obs.RejectReason = "GRADE_OR_LABEL_MISMATCH"
				res.Observations[i] = obs
				continue
			}
			if q.ListingCount < 2 {
				obs.Status = StatusRejected
				obs.RejectReason = "LISTING_LT_2"
				res.Observations[i] = obs
				continue
			}
		case SourceRenaiss:
			if strings.EqualFold(sku.SKUType, "GRADED_CARD") {
				if !exactGradeMatches(sku, q) {
					obs.Status = StatusRejected
					obs.RejectReason = "GRADE_OR_LABEL_MISMATCH"
					res.Observations[i] = obs
					continue
				}
			} else if conditionRank(q.ConditionGrade) > 4 {
				obs.Status = StatusRejected
				obs.RejectReason = "INVALID_RAW_CONDITION"
				res.Observations[i] = obs
				continue
			}
		case SourcePriceCharting, SourceCollectr:
			if strings.EqualFold(sku.SKUType, "GRADED_CARD") && !exactGradeMatches(sku, q) {
				obs.Status = StatusRejected
				obs.RejectReason = "GRADE_OR_LABEL_MISMATCH"
				res.Observations[i] = obs
				continue
			}
		}

		res.Observations[i] = obs
		eligibleIdx = append(eligibleIdx, i)
	}

	// Helper to pick best fallback among PriceCharting & Collectr (higher micro_usd wins; tie -> PRICECHARTING).
	pickFallback := func() int {
		best := -1
		for _, idx := range eligibleIdx {
			src := res.Observations[idx].Quote.SourceCode
			if src != SourcePriceCharting && src != SourceCollectr {
				continue
			}
			if best == -1 {
				best = idx
				continue
			}
			cur := res.Observations[idx].Quote.NormalizedMicroUSD
			prev := res.Observations[best].Quote.NormalizedMicroUSD
			if cur > prev || (cur == prev && src == SourcePriceCharting && res.Observations[best].Quote.SourceCode != SourcePriceCharting) {
				best = idx
			}
		}
		return best
	}

	winnerIdx := -1
	isJP := isJapaneseLang(sku.PrintLang)
	isRaw := strings.EqualFold(sku.SKUType, "RAW_CARD")
	isGraded := strings.EqualFold(sku.SKUType, "GRADED_CARD")

	switch {
	case isJP && isRaw:
		// Primary: Yuyu-tei (lowest valid in-stock quote if multiple)
		for _, idx := range eligibleIdx {
			if res.Observations[idx].Quote.SourceCode != SourceYuyuTei {
				continue
			}
			if winnerIdx == -1 || res.Observations[idx].Quote.NormalizedMicroUSD < res.Observations[winnerIdx].Quote.NormalizedMicroUSD {
				winnerIdx = idx
			}
		}
		if winnerIdx == -1 {
			winnerIdx = pickFallback()
		}

	case isJP && isGraded:
		// Primary: SNKRDUNK (minimum ask among >=2 valid listings)
		for _, idx := range eligibleIdx {
			if res.Observations[idx].Quote.SourceCode != SourceSnkrdunk {
				continue
			}
			if winnerIdx == -1 || res.Observations[idx].Quote.NormalizedMicroUSD < res.Observations[winnerIdx].Quote.NormalizedMicroUSD {
				winnerIdx = idx
			}
		}
		if winnerIdx == -1 {
			winnerIdx = pickFallback()
		}

	case isEnglishLang(sku.PrintLang) && isOnePieceIP(sku.IPCode):
		// Primary: Renaiss (Raw strictly A->B->C->D first valid even if A < B; Graded exact match lowest valid)
		bestRank := 999
		for _, idx := range eligibleIdx {
			if res.Observations[idx].Quote.SourceCode != SourceRenaiss {
				continue
			}
			if isRaw {
				r := conditionRank(res.Observations[idx].Quote.ConditionGrade)
				if r < bestRank || (r == bestRank && winnerIdx != -1 && res.Observations[idx].Quote.NormalizedMicroUSD < res.Observations[winnerIdx].Quote.NormalizedMicroUSD) {
					bestRank = r
					winnerIdx = idx
				}
			} else {
				if winnerIdx == -1 || res.Observations[idx].Quote.NormalizedMicroUSD < res.Observations[winnerIdx].Quote.NormalizedMicroUSD {
					winnerIdx = idx
				}
			}
		}
		if winnerIdx == -1 {
			winnerIdx = pickFallback()
		}

	default:
		// EN Pokemon & all other eligible cards: higher of PriceCharting vs Collectr (tie -> PriceCharting)
		winnerIdx = pickFallback()
	}

	// Step 2: finalize statuses for every candidate observation.
	for _, idx := range eligibleIdx {
		if idx == winnerIdx {
			res.Resolved = true
			res.SelectedSource = res.Observations[idx].Quote.SourceCode
			res.ResolvedMicroUSD = res.Observations[idx].Quote.NormalizedMicroUSD
			if res.ManualLocked {
				res.Observations[idx].Status = StatusIgnoredManual
				res.Observations[idx].RejectReason = "MANUAL_APPROVED_LOCKED_FMV"
			} else {
				res.Observations[idx].Status = StatusSelected
				res.Observations[idx].RejectReason = ""
			}
		} else {
			res.Observations[idx].Status = StatusRejected
			if winnerIdx == -1 {
				res.Observations[idx].RejectReason = "SOURCE_NOT_IN_ROUTE"
			} else {
				res.Observations[idx].RejectReason = "OUTRANKED_BY_" + res.Observations[winnerIdx].Quote.SourceCode
			}
		}
	}

	return res
}

func parseObservedTime(raw string, fallback time.Time) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return fallback
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.UTC()
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC()
	}
	return fallback
}
