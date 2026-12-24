package siteconfig

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrSiteNotFound     = errors.New("siteconfig: site not found")
	ErrSiteDisabled     = errors.New("siteconfig: site is disabled or not configured")
	ErrInvalidSiteInput = errors.New("siteconfig: invalid site configuration input")
	ErrInvalidPurpose   = errors.New("siteconfig: invalid policy purpose")
	ErrVersionConflict  = errors.New("siteconfig: expected_version does not match current version (409)")
)

type SettlementMode string

const (
	SettlementLocalCurrency SettlementMode = "LOCAL_CURRENCY"
	SettlementUSDBase       SettlementMode = "USD_BASE"
)

type PolicyPurpose string

const (
	PurposeTopup        PolicyPurpose = "TOPUP"
	PurposeFirstDeposit PolicyPurpose = "FIRST_DEPOSIT"
	PurposeCashout      PolicyPurpose = "CASHOUT"
	PurposeShipping     PolicyPurpose = "SHIPPING"
	PurposePackMargin   PolicyPurpose = "PACK_MARGIN"
	PurposeWriteoff     PolicyPurpose = "WRITEOFF"
	PurposeAntiAbuse    PolicyPurpose = "ANTI_ABUSE"
)

var AllPolicyPurposes = []PolicyPurpose{
	PurposeTopup,
	PurposeFirstDeposit,
	PurposeCashout,
	PurposeShipping,
	PurposePackMargin,
	PurposeWriteoff,
	PurposeAntiAbuse,
}

func ValidPurpose(p PolicyPurpose) bool {
	for _, candidate := range AllPolicyPurposes {
		if candidate == p {
			return true
		}
	}
	return false
}

type Site struct {
	SiteCode        string          `json:"site_code"`
	SiteNameI18n    json.RawMessage `json:"site_name_i18n"`
	Currency        string          `json:"currency"`
	DisplaySymbol   string          `json:"display_symbol"`
	DisplayDecimals uint8           `json:"display_decimals"`
	IANATimezone    string          `json:"iana_timezone"`
	CalendarType    string          `json:"calendar_type"`
	Languages       []string        `json:"languages"`
	DefaultLanguage string          `json:"default_language"`
	SettlementMode  SettlementMode  `json:"settlement_mode"`
	IsEnabled       bool            `json:"is_enabled"`
	Version         uint64          `json:"version"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

type SitePolicy struct {
	ID          idgen.ID        `json:"id"`
	SiteCode    string          `json:"site_code"`
	Purpose     PolicyPurpose   `json:"purpose"`
	Version     uint64          `json:"version"`
	IsActive    bool            `json:"is_active"`
	ConfigJSON  json.RawMessage `json:"config_json"`
	EffectiveAt time.Time       `json:"effective_at"`
	CreateBy    string          `json:"create_by"`
	CreatedAt   time.Time       `json:"created_at"`
}

type PublicTopupChannel struct {
	ChannelCode    string `json:"channel_code"`
	Rail           string `json:"rail"`
	WireCurrency   string `json:"wire_currency"`
	MinCreditMinor int64  `json:"min_credit_minor"`
	MaxCreditMinor int64  `json:"max_credit_minor"`
}

type PublicCashoutChannel struct {
	ChannelCode    string `json:"channel_code"`
	Rail           string `json:"rail"`
	Network        string `json:"network,omitempty"`
	MinPayoutMinor int64  `json:"min_payout_minor"`
	MaxPayoutMinor int64  `json:"max_payout_minor"`
}

type SiteBootstrap struct {
	SiteCode        string                 `json:"site_code"`
	SiteNameI18n    json.RawMessage        `json:"site_name_i18n"`
	Currency        string                 `json:"currency"`
	DisplaySymbol   string                 `json:"display_symbol"`
	DisplayDecimals uint8                  `json:"display_decimals"`
	IANATimezone    string                 `json:"iana_timezone"`
	CalendarType    string                 `json:"calendar_type"`
	Languages       []string               `json:"languages"`
	DefaultLanguage string                 `json:"default_language"`
	SettlementMode  SettlementMode         `json:"settlement_mode"`
	PurposesOpen    map[string]bool        `json:"purposes_open"`
	TopupChannels   []PublicTopupChannel   `json:"topup_channels"`
	CashoutChannels []PublicCashoutChannel `json:"cashout_channels"`
}

type Repository interface {
	ListSites(ctx context.Context) ([]Site, error)
	GetSite(ctx context.Context, siteCode string) (Site, error)
	CreateSite(ctx context.Context, site Site, actor string) (Site, error)
	UpdateSite(ctx context.Context, site Site, expectedVersion uint64, actor string) (Site, error)

	GetActivePolicy(ctx context.Context, siteCode string, purpose PolicyPurpose) (SitePolicy, bool, error)
	ListActivePolicies(ctx context.Context, siteCode string) ([]SitePolicy, error)
	ListPolicyHistory(ctx context.Context, siteCode string, purpose PolicyPurpose, limit int) ([]SitePolicy, error)
	PublishPolicy(ctx context.Context, policy SitePolicy, expectedVersion uint64, actor string) (SitePolicy, error)
}

func normalizeSiteCode(s string) string {
	return strings.ToUpper(strings.TrimSpace(s))
}

func isValidSiteCode(s string) bool {
	if len(s) < 2 || len(s) > 16 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func isValidISO4217(c string) bool {
	if len(c) != 3 {
		return false
	}
	for i := 0; i < 3; i++ {
		if c[i] < 'A' || c[i] > 'Z' {
			return false
		}
	}
	return true
}
