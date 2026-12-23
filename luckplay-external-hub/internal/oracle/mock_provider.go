package oracle

import (
	"context"
	"hash/fnv"
	"math/big"
	"strings"
	"time"
)

// UnauthorizedStubProvider guarantees zero outbound HTTP requests for any source without live credentials/authorization.
type UnauthorizedStubProvider struct {
	code string
}

func NewUnauthorizedStubProvider(code string) *UnauthorizedStubProvider {
	return &UnauthorizedStubProvider{code: NormalizeSourceCode(code)}
}

func (p *UnauthorizedStubProvider) SourceCode() string { return p.code }
func (p *UnauthorizedStubProvider) Mode() string       { return ModeDisabled }
func (p *UnauthorizedStubProvider) IsAuthorized() bool { return false }
func (p *UnauthorizedStubProvider) FetchBatch(_ context.Context, _ []FetchItem) ([]RawQuote, error) {
	return nil, ErrSourceNotAuthorized
}

// MockReplayProvider deterministically synthesizes realistic integer quotes for local dev / offline replay
// without making any external network call.
type MockReplayProvider struct {
	code  string
	clock func() time.Time
}

func NewMockReplayProvider(code string, clock func() time.Time) *MockReplayProvider {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MockReplayProvider{code: NormalizeSourceCode(code), clock: clock}
}

func (p *MockReplayProvider) SourceCode() string { return p.code }
func (p *MockReplayProvider) Mode() string       { return ModeMockReplay }
func (p *MockReplayProvider) IsAuthorized() bool { return true }

// deterministicBasisMicro computes a pure-integer deterministic quote near base_fmv_micro_usd (within ±4%)
// so local mock runs exercise realistic normal-band pricing without floats.
func deterministicBasisMicro(sourceCode, skuID string, baseMicro int64) int64 {
	if baseMicro <= 0 {
		baseMicro = 25_000_000 // $25.00 default synthetic base
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(sourceCode + ":" + skuID))
	// Offset in [-350, +350] bps (±3.5%)
	deltaBps := int64(h.Sum32()%701) - 350
	num := new(big.Int).Mul(big.NewInt(baseMicro), big.NewInt(10000+deltaBps))
	q := new(big.Int).Quo(num, big.NewInt(10000))
	if q.Sign() <= 0 {
		return 1_000_000
	}
	return q.Int64()
}

func (p *MockReplayProvider) FetchBatch(_ context.Context, items []FetchItem) ([]RawQuote, error) {
	nowStr := p.clock().UTC().Format(time.RFC3339Nano)
	out := make([]RawQuote, 0, len(items))
	for _, it := range items {
		normMicro := deterministicBasisMicro(p.code, it.SKUID, it.BaseFMVMicroUSD)
		q := RawQuote{
			SKUID:              it.SKUID,
			SourceCode:         p.code,
			QuoteCurrency:      "USD",
			FXRateMicro:        1_000_000,
			NormalizedMicroUSD: normMicro,
			GradeEntity:        strings.ToUpper(strings.TrimSpace(it.GradeEntity)),
			GradeScore:         it.GradeScore,
			GradeLabel:         strings.TrimSpace(it.GradeLabel),
			ListingCount:       3,
			InStock:            true,
			ConfidenceTier:     "HIGH",
			ObservedAtUTC:      nowStr,
			RawEvidence: map[string]any{
				"mode":         ModeMockReplay,
				"external_key": it.ExternalKey,
				"sku_code":     it.SKUCode,
			},
		}
		switch p.code {
		case SourceYuyuTei:
			// JPY integer quote using fixed mock rate 150 JPY/USD (fx_rate_micro = 150_000_000)
			q.QuoteCurrency = "JPY"
			q.FXRateMicro = 150_000_000
			jpy := new(big.Int).Mul(big.NewInt(normMicro), big.NewInt(150))
			q.RawPriceMinor = new(big.Int).Quo(jpy, big.NewInt(1_000_000)).Int64()
			q.ConditionGrade = "A"
		case SourceSnkrdunk:
			q.QuoteCurrency = "JPY"
			q.FXRateMicro = 150_000_000
			jpy := new(big.Int).Mul(big.NewInt(normMicro), big.NewInt(150))
			q.RawPriceMinor = new(big.Int).Quo(jpy, big.NewInt(1_000_000)).Int64()
			q.ListingCount = 4
		case SourceRenaiss:
			// USD cents
			q.RawPriceMinor = normMicro / 10_000
			if strings.EqualFold(it.SKUType, "RAW_CARD") {
				q.ConditionGrade = "A"
			}
		default:
			// PriceCharting / Collectr in USD cents
			q.RawPriceMinor = normMicro / 10_000
		}
		out = append(out, q)
	}
	return out, nil
}
