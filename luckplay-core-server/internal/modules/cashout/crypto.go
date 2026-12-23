package cashout

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"math/big"
	"regexp"
	"sort"
	"strings"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	reBankCode   = regexp.MustCompile(`^[A-Z0-9_]{2,24}$`)
	reFiatTarget = regexp.MustCompile(`^[0-9A-Z]{6,34}$`)
	reTRC20      = regexp.MustCompile(`^T[1-9A-HJ-NP-Za-km-z]{33}$`)
	reBEP20      = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
)

// NormalizeAndMaskAccount validates raw payout account target, returns canonical normalized key,
// zero-PII masked label, and canonical bank/network values. Plaintext is never persisted (T0-6).
func NormalizeAndMaskAccount(rail ledger.Rail, channelCode, bankCode, network, rawTarget string) (canonicalTarget, maskedLabel, normBank, normNet string, err error) {
	ch := strings.ToUpper(strings.TrimSpace(channelCode))
	if ch == "" {
		return "", "", "", "", fmt.Errorf("%w: channel_code is required", ErrInvalidInput)
	}
	target := strings.TrimSpace(rawTarget)
	switch rail {
	case ledger.RailFiat:
		if strings.TrimSpace(network) != "" {
			return "", "", "", "", fmt.Errorf("%w: FIAT account must not specify network", ErrInvalidInput)
		}
		nb := strings.ToUpper(strings.TrimSpace(bankCode))
		if !reBankCode.MatchString(nb) {
			return "", "", "", "", fmt.Errorf("%w: bank_code must be 2..24 uppercase alphanumeric chars", ErrInvalidInput)
		}
		cleaned := strings.ToUpper(strings.NewReplacer(" ", "", "-", "", "+", "").Replace(target))
		if !reFiatTarget.MatchString(cleaned) {
			return "", "", "", "", fmt.Errorf("%w: FIAT account target must be 6..34 digits/letters", ErrInvalidInput)
		}
		last4 := cleaned[len(cleaned)-4:]
		masked := fmt.Sprintf("%s ****%s", nb, last4)
		canonical := fmt.Sprintf("FIAT:%s:%s:%s", ch, nb, cleaned)
		return canonical, masked, nb, "", nil

	case ledger.RailCryptoUSDT:
		nn := strings.ToUpper(strings.TrimSpace(network))
		switch nn {
		case "TRC20":
			if !reTRC20.MatchString(target) {
				return "", "", "", "", fmt.Errorf("%w: invalid TRC20 USDT address (expected T + 33 Base58 chars)", ErrInvalidInput)
			}
			masked := fmt.Sprintf("TRC20 %s***%s", target[:4], target[len(target)-4:])
			canonical := fmt.Sprintf("CRYPTO_USDT:TRC20:%s", target)
			return canonical, masked, "", nn, nil
		case "BEP20":
			if !reBEP20.MatchString(target) {
				return "", "", "", "", fmt.Errorf("%w: invalid BEP20 USDT address (expected 0x + 40 hex chars)", ErrInvalidInput)
			}
			lower := strings.ToLower(target)
			masked := fmt.Sprintf("BEP20 %s***%s", target[:6], target[len(target)-4:])
			canonical := fmt.Sprintf("CRYPTO_USDT:BEP20:%s", lower)
			return canonical, masked, "", nn, nil
		default:
			return "", "", "", "", fmt.Errorf("%w: unsupported CRYPTO_USDT network %q", ErrInvalidInput, network)
		}
	default:
		return "", "", "", "", fmt.Errorf("%w: invalid rail %q", ErrInvalidInput, rail)
	}
}

// ComputeDestHMAC derives a deterministic 64-hex global anti-sybil digest for a canonical payout destination.
func ComputeDestHMAC(hmacKey []byte, canonicalTarget string) string {
	mac := hmac.New(sha256.New, hmacKey)
	mac.Write([]byte("luckplay:payout_dest:v1:"))
	mac.Write([]byte(canonicalTarget))
	return hex.EncodeToString(mac.Sum(nil))
}

// SealProviderTokenRef encrypts a canonical payout reference with AES-256-GCM so Zone 2 DB never holds plaintext PII.
func SealProviderTokenRef(encKey32 []byte, canonicalTarget string) (string, error) {
	key := deriveAES256Key(encKey32)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ct := gcm.Seal(nonce, nonce, []byte(canonicalTarget), []byte("luckplay:payout_ref:v1"))
	return "ptok_v1_" + base64.RawURLEncoding.EncodeToString(ct), nil
}

func deriveAES256Key(secret []byte) []byte {
	sum := sha256.Sum256(append([]byte("luckplay:payout_enc_key:v1:"), secret...))
	return sum[:]
}

// Pow10Big returns 10^decimals as *big.Int.
func Pow10Big(decimals uint8) *big.Int {
	return new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil)
}

// ConvertMicroUSDToLocalMinorCeil converts a micro_usd amount (e.g., USDT chain fee) into site local currency minor
// using the FX sell rate (1 USD = sell_rate_micro / 1e6 local major units), rounding UP conservatively so the platform
// never under-collects external chain fees (T0-2 zero floats).
//
// Formula: local_minor = ceil(micro_usd * sell_rate_micro * 10^display_decimals / 10^12)
func ConvertMicroUSDToLocalMinorCeil(microUSD, sellRateMicro int64, displayDecimals uint8) (int64, error) {
	if microUSD < 0 || sellRateMicro <= 0 {
		return 0, ErrInvalidInput
	}
	if microUSD == 0 {
		return 0, nil
	}
	num := new(big.Int).Mul(big.NewInt(microUSD), big.NewInt(sellRateMicro))
	num.Mul(num, Pow10Big(displayDecimals))
	den := big.NewInt(1_000_000_000_000) // 1e6 (micro_usd) * 1e6 (sell_rate_micro)
	// ceil(num / den) = (num + den - 1) / den
	num.Add(num, new(big.Int).Sub(den, big.NewInt(1)))
	q := new(big.Int).Quo(num, den)
	if !q.IsInt64() {
		return 0, ErrInvalidInput
	}
	return q.Int64(), nil
}

// ConvertLocalMinorToMicroUSDFloor converts site local currency minor (e.g., net USDT leg payout) into micro_usd
// using the FX sell rate, rounding DOWN conservatively (T0-2 zero floats).
//
// Formula: micro_usd = floor(local_minor * 10^12 / (sell_rate_micro * 10^display_decimals))
func ConvertLocalMinorToMicroUSDFloor(localMinor, sellRateMicro int64, displayDecimals uint8) (int64, error) {
	if localMinor < 0 || sellRateMicro <= 0 {
		return 0, ErrInvalidInput
	}
	if localMinor == 0 {
		return 0, nil
	}
	num := new(big.Int).Mul(big.NewInt(localMinor), big.NewInt(1_000_000_000_000))
	den := new(big.Int).Mul(big.NewInt(sellRateMicro), Pow10Big(displayDecimals))
	q := new(big.Int).Quo(num, den)
	if !q.IsInt64() {
		return 0, ErrInvalidInput
	}
	return q.Int64(), nil
}

// ComputeChannelFeeMinor returns the exact site-currency minor fee for a leg's channel & network.
func ComputeChannelFeeMinor(rail ledger.Rail, network string, fx FXSnapshot, displayDecimals uint8) (int64, error) {
	switch rail {
	case ledger.RailFiat:
		if fx.FiatPayoutFeeMinor < 0 {
			return 0, ErrFXUnavailable
		}
		return fx.FiatPayoutFeeMinor, nil
	case ledger.RailCryptoUSDT:
		switch strings.ToUpper(strings.TrimSpace(network)) {
		case "TRC20":
			return ConvertMicroUSDToLocalMinorCeil(fx.USDTTRC20FeeMicroUSD, fx.SellRateMicro, displayDecimals)
		case "BEP20":
			return ConvertMicroUSDToLocalMinorCeil(fx.USDTBEP20FeeMicroUSD, fx.SellRateMicro, displayDecimals)
		default:
			return 0, ErrInvalidInput
		}
	default:
		return 0, ErrInvalidInput
	}
}

// ComputeWireAmount returns (wire_currency, wire_amount_minor) for a leg's net local minor.
// For FIAT: wire_currency = siteCurrency, wire_amount_minor = netMinor.
// For CRYPTO_USDT: wire_currency = "USD", wire_amount_minor = micro_usd (1 USDT = 1,000,000).
func ComputeWireAmount(rail ledger.Rail, siteCurrency string, netMinor int64, fx FXSnapshot, displayDecimals uint8) (string, int64, error) {
	if netMinor <= 0 {
		return "", 0, ErrSplitUnsatisfiable
	}
	switch rail {
	case ledger.RailFiat:
		return siteCurrency, netMinor, nil
	case ledger.RailCryptoUSDT:
		micro, err := ConvertLocalMinorToMicroUSDFloor(netMinor, fx.SellRateMicro, displayDecimals)
		if err != nil || micro <= 0 {
			return "", 0, ErrSplitUnsatisfiable
		}
		return "USD", micro, nil
	default:
		return "", 0, ErrInvalidInput
	}
}

// ComputeQuoteDigest produces an immutable SHA-256 hex digest covering every quote invariant.
func ComputeQuoteDigest(siteCode string, userID idgen.ID, currency string, fxID idgen.ID, policyVer uint64, itemIDs []idgen.ID, grossMinor, grossMicroUSD, totalFeeMinor, totalNetMinor int64, legs []QuoteLegPlan) string {
	sortedIDs := make([]idgen.ID, len(itemIDs))
	copy(sortedIDs, itemIDs)
	sort.Slice(sortedIDs, func(i, j int) bool { return sortedIDs[i] < sortedIDs[j] })

	var b strings.Builder
	fmt.Fprintf(&b, "cashout_quote:v1|site=%s|user=%s|cur=%s|fx=%s|pver=%d|gross=%d|gusd=%d|fee=%d|net=%d|items=",
		siteCode, userID.String(), currency, fxID.String(), policyVer, grossMinor, grossMicroUSD, totalFeeMinor, totalNetMinor)
	for i, id := range sortedIDs {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(id.String())
	}
	b.WriteString("|legs=")
	for i, l := range legs {
		if i > 0 {
			b.WriteByte(';')
		}
		fmt.Fprintf(&b, "%d:%s:%s:%s:%s:%s:%s:%d:%d:%d:%d:%s:%d:%d:%d",
			l.LegSeq, l.Rail, l.PrincipalRail, l.PayoutAccountID.String(), l.ChannelCode, l.Network, l.DestHMAC,
			l.GrossMinor, l.GrossMicroUSD, l.FeeMinor, l.NetMinor, l.WireCurrency, l.WireAmountMinor,
			l.WatermarkReserveMinor, l.WatermarkReserveMicroUSD)
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

// ComputeOrderCoSignDestHash hashes all leg destinations + nets for binding 2/2 maker-checker approval.
func ComputeOrderCoSignDestHash(orderNo string, legs []PayoutLeg) string {
	var b strings.Builder
	fmt.Fprintf(&b, "cashout_order_cosign:v1|order=%s|", orderNo)
	for i, l := range legs {
		if i > 0 {
			b.WriteByte(';')
		}
		fmt.Fprintf(&b, "%d:%s:%s:%s:%d:%d:%s:%d",
			l.LegSeq, l.Rail, l.ChannelCode, l.DestHMAC, l.GrossMinor, l.NetMinor, l.WireCurrency, l.WireAmountMinor)
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

// ComputeChangeDestDigest binds leg ID, new account, new fee, new net, and wire amount for user confirmation & 2/2 co-sign.
func ComputeChangeDestDigest(orderID, legID, newAccountID idgen.ID, destHMAC string, newFeeMinor, newNetMinor int64, wireCurrency string, wireAmountMinor int64) string {
	s := fmt.Sprintf("cashout_change_dest:v1|order=%s|leg=%s|acc=%s|dest=%s|fee=%d|net=%d|wcur=%s|wamt=%d",
		orderID.String(), legID.String(), newAccountID.String(), destHMAC, newFeeMinor, newNetMinor, wireCurrency, wireAmountMinor)
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}
