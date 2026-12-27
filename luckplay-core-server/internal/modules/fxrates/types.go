package fxrates

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	// RateScale = 1,000,000 (1 USD = rate_micro / 1,000,000 local major currency units).
	RateScale int64 = 1_000_000

	ActionFXRatePublish = "FX_RATE_PUBLISH"
	SwingWindow         = 24 * time.Hour
)

var (
	ErrInvalidSpread    = errors.New("fxrates: buy_rate_micro must be > 0 and sell_rate_micro >= buy_rate_micro")
	ErrInvalidFee       = errors.New("fxrates: channel fees must be >= 0")
	ErrVersionConflict  = errors.New("fxrates: expected_version does not match current active version (409)")
	ErrCoSignRequired   = errors.New("fxrates: rate swing > 5% (single or 24h cumulative) requires valid 2/2 maker-checker approval")
	ErrInvalidCoSign    = errors.New("fxrates: maker-checker approval invalid, expired, consumed, or target_digest mismatch")
	ErrSiteNotFound     = errors.New("fxrates: site not found")
	ErrInvalidEffective = errors.New("fxrates: invalid effective_at_local datetime")
)

type RateVersion struct {
	ID                   idgen.ID  `json:"id"`
	SiteCode             string    `json:"site_code"`
	Currency             string    `json:"currency"`
	Version              uint64    `json:"version"`
	BuyRateMicro         int64     `json:"buy_rate_micro"`
	SellRateMicro        int64     `json:"sell_rate_micro"`
	FiatPayoutFeeMinor   int64     `json:"fiat_payout_fee_minor"`
	USDTTRC20FeeMicroUSD int64     `json:"usdt_trc20_fee_micro_usd"`
	USDTBEP20FeeMicroUSD int64     `json:"usdt_bep20_fee_micro_usd"`
	ApprovalID           *idgen.ID `json:"approval_id,omitempty"`
	EffectiveAt          time.Time `json:"effective_at"`
	CreateBy             string    `json:"create_by"`
	CreatedAt            time.Time `json:"created_at"`
}

type PublishRateRequest struct {
	ExpectedVersion      uint64    `json:"expected_version"`
	BuyRateMicro         int64     `json:"buy_rate_micro"`
	SellRateMicro        int64     `json:"sell_rate_micro"`
	FiatPayoutFeeMinor   int64     `json:"fiat_payout_fee_minor"`
	USDTTRC20FeeMicroUSD int64     `json:"usdt_trc20_fee_micro_usd"`
	USDTBEP20FeeMicroUSD int64     `json:"usdt_bep20_fee_micro_usd"`
	EffectiveAtLocal     string    `json:"effective_at_local,omitempty"`
	ApprovalID           *idgen.ID `json:"approval_id,omitempty"`
}

// PublishRateReceipt returns BOTH submitted_version and active_version so clients verify zero drift (FX01 fix).
type PublishRateReceipt struct {
	SubmittedVersion uint64      `json:"submitted_version"`
	ActiveVersion    uint64      `json:"active_version"`
	CoSignUsed       bool        `json:"cosign_used"`
	Rate             RateVersion `json:"rate"`
}

// ExceedsFivePercentSwing checks |newRate - baseRate| / baseRate > 5% using pure *big.Int (zero float).
// Equivalent exact inequality: 100 * |newRate - baseRate| > 5 * baseRate.
func ExceedsFivePercentSwing(baseRate, newRate int64) bool {
	if baseRate <= 0 || newRate <= 0 {
		return true
	}
	diff := newRate - baseRate
	if diff < 0 {
		diff = -diff
	}
	lhs := new(big.Int).Mul(big.NewInt(100), big.NewInt(diff))
	rhs := new(big.Int).Mul(big.NewInt(5), big.NewInt(baseRate))
	return lhs.Cmp(rhs) > 0
}

// NeedsCoSign checks single-step and rolling 24h cumulative swing > 5% on either buy or sell rate.
func NeedsCoSign(baselines []RateVersion, newBuy, newSell int64) bool {
	for _, b := range baselines {
		if ExceedsFivePercentSwing(b.BuyRateMicro, newBuy) || ExceedsFivePercentSwing(b.SellRateMicro, newSell) {
			return true
		}
	}
	return false
}

// BuildFXCoSignTarget deterministically binds every FX rate, fee, and effective_at mode into a kernel CoSignTarget.
// When req.EffectiveAtLocal is empty (immediate publish), binds "IMMEDIATE" so multi-minute maker/checker review
// does not fail from clock drift; when explicit EffectiveAtLocal is provided, binds its exact UTC microsecond timestamp.
func BuildFXCoSignTarget(siteCode, currency string, nextVersion uint64, req PublishRateRequest, effectiveAtUTC time.Time) killswitch.CoSignTarget {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	cur := strings.ToUpper(strings.TrimSpace(currency))
	effToken := "IMMEDIATE"
	if strings.TrimSpace(req.EffectiveAtLocal) != "" {
		effToken = fmt.Sprintf("%d", effectiveAtUTC.UTC().Truncate(time.Microsecond).UnixMicro())
	}
	payload := fmt.Sprintf("fx:v1|%s|%s|v=%d|buy=%d|sell=%d|fiat_fee=%d|trc20=%d|bep20=%d|eff=%s",
		site, cur, nextVersion,
		req.BuyRateMicro, req.SellRateMicro,
		req.FiatPayoutFeeMinor, req.USDTTRC20FeeMicroUSD, req.USDTBEP20FeeMicroUSD,
		effToken,
	)
	sum := sha256.Sum256([]byte(payload))
	return killswitch.CoSignTarget{
		SiteCode:    site,
		ActionType:  ActionFXRatePublish,
		OrderID:     fmt.Sprintf("fx:%s:v%d", site, nextVersion),
		AmountMinor: req.SellRateMicro,
		Currency:    cur,
		DestHash:    hex.EncodeToString(sum[:]),
	}
}

type Repository interface {
	GetRateAt(ctx context.Context, siteCode string, at time.Time) (RateVersion, bool, error)
	GetActiveRate(ctx context.Context, siteCode string) (RateVersion, bool, error)
	ListRateHistory(ctx context.Context, siteCode string, limit int) ([]RateVersion, error)
	// PublishVersion atomically verifies expectedVersion, checks 24h swing baselines under lock,
	// consumes approvalID (when swing > 5%) inside the same transaction, and inserts an immutable FX version.
	PublishVersion(
		ctx context.Context,
		rate RateVersion,
		expectedVersion uint64,
		target killswitch.CoSignTarget,
		targetDigest string,
		nowUTC time.Time,
		actor string,
	) (RateVersion, bool, error)
}
