package oracle

import (
	"context"
	"errors"
	"strings"
)

const (
	// StreamOracleQuotes is physically isolated from LUCKPLAY_PAYIN_CALLBACKS & LUCKPLAY_PAYOUT_CALLBACKS
	// so nightly bulk quote ingestion can never block or exhaust payment callback capacity.
	StreamOracleQuotes    = "LUCKPLAY_ORACLE_QUOTES"
	SubjectOraclePrefix   = "oracle.quote.v1"
	SubjectOracleWildcard = "oracle.quote.v1.>"

	SourceYuyuTei       = "YUYUTEI"
	SourceSnkrdunk      = "SNKRDUNK"
	SourceRenaiss       = "RENAISS"
	SourcePriceCharting = "PRICECHARTING"
	SourceCollectr      = "COLLECTR"

	ModeDisabled   = "DISABLED"
	ModeMockReplay = "MOCK_REPLAY"
	ModeLive       = "LIVE"
)

var (
	AllCanonicalSources = []string{
		SourceYuyuTei,
		SourceSnkrdunk,
		SourceRenaiss,
		SourcePriceCharting,
		SourceCollectr,
	}

	ErrSourceNotAuthorized = errors.New("oracle: source is not authorized (zero outbound request permitted)")
	ErrUnknownSource       = errors.New("oracle: unknown source code")
	ErrInvalidRequest      = errors.New("oracle: invalid fetch request")
)

func NormalizeSourceCode(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

func IsValidSourceCode(code string) bool {
	c := NormalizeSourceCode(code)
	if c == "" || len(c) > 32 {
		return false
	}
	for _, r := range c {
		if !((r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_') {
			return false
		}
	}
	return true
}

// SubjectForSource builds the per-source NATS subject `oracle.quote.v1.<source_code>` (lowercase).
func SubjectForSource(sourceCode string) string {
	return SubjectOraclePrefix + "." + strings.ToLower(NormalizeSourceCode(sourceCode))
}

// FetchItem describes a single card SKU to query at a specific oracle source.
type FetchItem struct {
	SKUID            string         `json:"sku_id"`
	SKUCode          string         `json:"sku_code"`
	IPCode           string         `json:"ip_code"`
	SKUType          string         `json:"sku_type"` // RAW_CARD | GRADED_CARD (non-cards are rejected)
	PrintLang        string         `json:"print_lang"`
	GradeEntity      string         `json:"grade_entity,omitempty"`
	GradeScore       int            `json:"grade_score,omitempty"`
	GradeLabel       string         `json:"grade_label,omitempty"`
	BaseFMVMicroUSD  int64          `json:"base_fmv_micro_usd,omitempty"`
	ExternalKey      string         `json:"external_key"`
	SourceMeta       map[string]any `json:"source_meta,omitempty"`
}

// RawQuote represents a normalized, pure-integer price observation from one external source.
type RawQuote struct {
	SKUID              string         `json:"sku_id"`
	SourceCode         string         `json:"source_code"`
	QuoteCurrency      string         `json:"quote_currency"`       // e.g. JPY, USD
	RawPriceMinor      int64          `json:"raw_price_minor"`      // JPY integer or USD cents
	FXRateMicro        int64          `json:"fx_rate_micro"`        // 1 USD in quote_currency * 1_000_000 (e.g. 150_000_000 for 150 JPY/USD, 1_000_000 for USD)
	NormalizedMicroUSD int64          `json:"normalized_micro_usd"` // 1 USD = 1_000_000 micro_usd
	GradeEntity        string         `json:"grade_entity,omitempty"`
	GradeScore         int            `json:"grade_score,omitempty"`
	GradeLabel         string         `json:"grade_label,omitempty"`
	ConditionGrade     string         `json:"condition_grade,omitempty"` // A/B/C/D for raw cards
	ListingCount       int            `json:"listing_count"`
	InStock            bool           `json:"in_stock"`
	ConfidenceTier     string         `json:"confidence_tier"` // HIGH | MEDIUM | LOW_MANUAL_ONLY
	ObservedAtUTC      string         `json:"observed_at_utc"`
	RawEvidence        map[string]any `json:"raw_evidence,omitempty"`
}

// QuoteBatchMessage is the payload written to LUCKPLAY_ORACLE_QUOTES (oracle.quote.v1.<source_code>).
type QuoteBatchMessage struct {
	BatchNo        string     `json:"batch_no"`
	SourceCode     string     `json:"source_code"`
	ProviderMode   string     `json:"provider_mode"`
	Quotes         []RawQuote `json:"quotes"`
	SourceError    string     `json:"source_error,omitempty"`
	PublishedAtUTC string     `json:"published_at_utc"`
}

type FetchBatchRequest struct {
	BatchNo         string               `json:"batch_no"`
	SourceScope     string               `json:"source_scope"` // ALL or specific source code
	ItemsBySource   map[string][]FetchItem `json:"items_by_source"`
	ReplayOverrides []RawQuote           `json:"replay_overrides,omitempty"` // Optional offline fixture replay (DEV_MOCK / REPLAY)
	PublishToNATS   bool                 `json:"publish_to_nats"`
}

type FetchBatchResponse struct {
	BatchNo        string            `json:"batch_no"`
	StreamName     string            `json:"stream_name"`
	PublishedCount int               `json:"published_count"`
	SkippedNonCard int               `json:"skipped_non_card"`
	Quotes         []RawQuote        `json:"quotes"`
	FailedSources  map[string]string `json:"failed_sources"`
}

type SourceStatusDTO struct {
	SourceCode string `json:"source_code"`
	Mode       string `json:"mode"`
	Authorized bool   `json:"authorized"`
	Subject    string `json:"subject"`
}

// SourceProvider is the pluggable Zone 3 adapter boundary.
// Adding a live provider later requires only 1 file implementing this interface + env activation;
// Zone 2 core-server, DB schema, NATS contract, Strategy A, and Admin require ZERO changes.
type SourceProvider interface {
	SourceCode() string
	Mode() string
	IsAuthorized() bool
	FetchBatch(ctx context.Context, items []FetchItem) ([]RawQuote, error)
}
