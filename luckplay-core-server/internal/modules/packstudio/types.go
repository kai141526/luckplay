package packstudio

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	MinTiers            = 3
	MaxTiers            = 6
	MaxCoverLayers      = 3
	MaxPoolItems        = 200
	AutofillMaxPerTier  = 30
	AutofillMaxTotal    = 60
	AutofillMaxScanSKUs = 1000
	NormalGraceWindow   = 30 * time.Second
	CustomMediaTemplate = "CUSTOM_MEDIA"
)

var (
	ErrInvalidInput      = errors.New("invalid pack studio input")
	ErrNotFound          = errors.New("pack or pool version not found")
	ErrConflict          = errors.New("pack resource conflict")
	ErrVersionConflict   = errors.New("pack optimistic lock revision conflict")
	ErrHistoryImmutable  = errors.New("pack has been published or drawn and cannot be deleted (T0-5)")
	ErrSiteNotConfigured = errors.New("target site missing enabled status, PACK_MARGIN policy, or active FX rate (T0-6)")
	ErrMarginCheckFailed = errors.New("pack failed exact 1e8 net margin check (T0-5)")
	ErrSupplyNotReady    = errors.New("SKU supply source not selected or insufficient stock/quota (T0-4)")
	ErrSKUPriceInvalid   = errors.New("SKU missing approved non-expired site FMV price")
	ErrSKUMissingImage   = errors.New("SKU missing valid front image")
	ErrPoolWeights       = errors.New("pool weights invalid or do not sum to 100,000,000 (T0-5)")
	ErrNoTargetSites     = errors.New("at least one target site listing is required to compile or publish")
	ErrPoolHalted        = errors.New("pool version is halted or unpublished (grace window revoked)")
	ErrCoSignRequired    = errors.New("2/2 maker-checker dual approval is required to unpublish a live pack")
	ErrInvalidCoSign     = errors.New("dual-sign approval missing, expired, already consumed, or target mismatch")
)

type PackMode string

const (
	PackModeVending PackMode = "VENDING"
	PackModeOripa   PackMode = "ORIPA"
)

type PackStatus string

const (
	PackStatusDraft        PackStatus = "DRAFT"
	PackStatusPublished    PackStatus = "PUBLISHED"
	PackStatusUnpublished  PackStatus = "UNPUBLISHED"
	PackStatusDisabledRisk PackStatus = "DISABLED_RISK"
)

type PoolStatus string

const (
	PoolStatusActive       PoolStatus = "ACTIVE"
	PoolStatusSuperseded   PoolStatus = "SUPERSEDED"
	PoolStatusDisabledRisk PoolStatus = "DISABLED_RISK"
	PoolStatusUnpublished  PoolStatus = "UNPUBLISHED"
)

type PricingMode string

const (
	PricingModeFixedLocal PricingMode = "FIXED_LOCAL"
	PricingModeFXFromUSD  PricingMode = "FX_FROM_USD"
)

type UnboxContainerType string

const (
	ContainerFoilPouch     UnboxContainerType = "FOIL_POUCH"
	ContainerMysteryBox    UnboxContainerType = "MYSTERY_BOX"
	ContainerTreasureCrate UnboxContainerType = "TREASURE_CRATE"
	ContainerEnvelope      UnboxContainerType = "ENVELOPE"
)

type WeightMode string

const (
	WeightModeEqualInTier  WeightMode = "EQUAL_IN_TIER"
	WeightModeInverseValue WeightMode = "INVERSE_VALUE"
	WeightModeManual       WeightMode = "MANUAL"
)

type UnpublishMode string

const (
	UnpublishEmergencyHalt   UnpublishMode = "EMERGENCY_HALT"
	UnpublishGracefulOffline UnpublishMode = "GRACEFUL_OFFLINE"
)

func ValidContainerType(t UnboxContainerType) bool {
	switch t {
	case ContainerFoilPouch, ContainerMysteryBox, ContainerTreasureCrate, ContainerEnvelope:
		return true
	default:
		return false
	}
}

type CoverLayer struct {
	SKUID string  `json:"skuId,omitempty"`
	Img   string  `json:"img"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Scale float64 `json:"scale,omitempty"`
	Rot   float64 `json:"rot,omitempty"`
	Z     int     `json:"z,omitempty"`
}

type CoverConfig struct {
	ShowTitleOnCover bool         `json:"showTitleOnCover"`
	LightInk         bool         `json:"lightInk,omitempty"`
	Layers           []CoverLayer `json:"layers"`
}

type DraftTier struct {
	TierCode     string `json:"tier_code"`
	Label        string `json:"label"`
	Color        string `json:"color,omitempty"`
	SortOrder    int    `json:"sort_order"`
	TargetWeight int64  `json:"target_weight"` // Used when weight_mode == INVERSE_VALUE; sum of tiers == 100,000,000
}

type DraftPoolItem struct {
	SKUID          idgen.ID `json:"sku_id"`
	WarehouseID    idgen.ID `json:"warehouse_id"`
	TierCode       string   `json:"tier_code"`
	ManualWeight   int64    `json:"manual_weight,omitempty"` // Used when weight_mode == MANUAL
	// Display hints hydrated on Admin GetPack/ListPacks (stripped before DB write)
	SKUCode          string  `json:"sku_code,omitempty"`
	SKUDisplayName   string  `json:"sku_display_name,omitempty"`
	FrontImageURL    string  `json:"front_image_url,omitempty"`
	SKUType          string  `json:"sku_type,omitempty"`
	GradeEntity      *string `json:"grade_entity,omitempty"`
	GradeScore       *uint16 `json:"grade_score,omitempty"`
	ApprovedFMVMinor uint64  `json:"approved_fmv_minor,omitempty"`
}

type DraftPoolConfig struct {
	WeightMode                 WeightMode         `json:"weight_mode"`
	Tiers                      []DraftTier        `json:"tiers"`
	Items                      []DraftPoolItem    `json:"items"`
	// Staged pricing edits for PUBLISHED packs (never overwrite live bd_pack_site_listings until Relist passes CompileAndProve)
	StagedBasePriceMicroUSD    uint64             `json:"staged_base_price_micro_usd,omitempty"`
	StagedTargetMarginPermille uint16             `json:"staged_target_margin_permille,omitempty"`
	StagedListings             []SiteListingInput `json:"staged_listings,omitempty"`
}

type Pack struct {
	ID                  idgen.ID           `json:"id"`
	PackCode            string             `json:"pack_code"`
	OwnerSiteCode       string             `json:"owner_site_code"`
	IPID                idgen.ID           `json:"ip_id"`
	IPCode              string             `json:"ip_code"`
	PackMode            PackMode           `json:"pack_mode"`
	DisplayName         string             `json:"display_name"`
	DisplayNameI18n     json.RawMessage    `json:"display_name_i18n"`
	TagLabel            string             `json:"tag_label"`
	UnboxContainerType  UnboxContainerType `json:"unbox_container_type"`
	TemplateCode        string             `json:"template_code"`
	CoverImageKey       string             `json:"cover_image_key"`
	CoverImageURL       string             `json:"cover_image_url"`
	CoverConfigJSON     json.RawMessage    `json:"cover_config_json"`
	DraftPoolJSON       json.RawMessage    `json:"draft_pool_json"`
	ActivePoolVersionID *idgen.ID          `json:"active_pool_version_id,omitempty"`
	LatestVersionNo     uint32             `json:"latest_version_no"`
	BasePriceMicroUSD   uint64             `json:"base_price_micro_usd"`
	TargetMarginPermille uint16            `json:"target_margin_permille"`
	DrawCount           uint64             `json:"draw_count"`
	Status              PackStatus         `json:"status"`
	Revision            uint32             `json:"revision"`
	Listings            []PackSiteListing  `json:"listings"`
	CreateBy            string             `json:"create_by"`
	UpdateBy            string             `json:"update_by"`
	CreatedAt           time.Time          `json:"created_at"`
	UpdatedAt           time.Time          `json:"updated_at"`
}

type PackSiteListing struct {
	PackID          idgen.ID    `json:"pack_id"`
	SiteCode        string      `json:"site_code"`
	PricingMode     PricingMode `json:"pricing_mode"`
	Currency        string      `json:"currency"`
	LocalPriceMinor uint64      `json:"local_price_minor"`
	IsPublished     bool        `json:"is_published"`
	SortOrder       int         `json:"sort_order"`
	PublishedAt     *time.Time  `json:"published_at,omitempty"`
	UnpublishedAt   *time.Time  `json:"unpublished_at,omitempty"`
	UnpublishReason string      `json:"unpublish_reason,omitempty"`
	UpdateBy        string      `json:"update_by"`
	UpdatedAt       time.Time   `json:"updated_at"`
}

type TierSummary struct {
	TierCode  string `json:"tier_code"`
	Label     string `json:"label"`
	Color     string `json:"color,omitempty"`
	SortOrder int    `json:"sort_order"`
	Weight    int64  `json:"weight"`
	ItemCount int    `json:"item_count"`
}

type MarginProofSite struct {
	SiteCode                   string   `json:"site_code"`
	Currency                   string   `json:"currency"`
	PackPriceMinor             int64    `json:"pack_price_minor"`
	PackPriceMicroUSD          int64    `json:"pack_price_micro_usd"`
	MaxDepositFeeMinor         int64    `json:"max_deposit_fee_minor"`
	MaxDepositFeeMicroUSD      int64    `json:"max_deposit_fee_micro_usd"`
	ExpectedCMaxMinor          int64    `json:"expected_cmax_minor"`
	ExpectedCMaxMicroUSD       int64    `json:"expected_cmax_micro_usd"`
	RebateEnvelopePermille     int64    `json:"rebate_envelope_permille"`
	RequiredMarginPermille     int64    `json:"required_margin_permille"`
	ActualNetMarginPermille    int64    `json:"actual_net_margin_permille"`
	ActualNetMarginUSDPermille int64    `json:"actual_net_margin_usd_permille"`
	SuggestedPriceMinor        int64    `json:"suggested_price_minor"`
	SuggestedPriceMicroUSD     int64    `json:"suggested_price_micro_usd"`
	SuggestedPriceWarning      string   `json:"suggested_price_warning,omitempty"`
	PolicyVersion              uint64   `json:"policy_version"`
	FXVersionID                idgen.ID `json:"fx_version_id"`
	FXVersionNo                uint64   `json:"fx_version_no"`
}

type PoolVersion struct {
	ID                   idgen.ID          `json:"id"`
	PackID               idgen.ID          `json:"pack_id"`
	VersionNo            uint32            `json:"version_no"`
	PackMode             PackMode          `json:"pack_mode"`
	PoolHash             string            `json:"pool_hash"`
	Status               PoolStatus        `json:"status"`
	TotalWeight          int64             `json:"total_weight"`
	ExpectedCostMicroUSD int64             `json:"expected_cost_micro_usd"`
	SupersededGraceUntil *time.Time        `json:"superseded_grace_until,omitempty"`
	HaltReason           string            `json:"halt_reason,omitempty"`
	ManualResumeRequired bool              `json:"manual_resume_required"`
	MarginProofJSON      json.RawMessage   `json:"margin_proof_json"`
	TierSummaryJSON      json.RawMessage   `json:"tier_summary_json"`
	Items                []PoolVersionItem `json:"items,omitempty"`
	CreateBy             string            `json:"create_by"`
	UpdateBy             string            `json:"update_by"`
	CreatedAt            time.Time         `json:"created_at"`
	UpdatedAt            time.Time         `json:"updated_at"`
}

type PoolVersionItem struct {
	ID                        idgen.ID               `json:"id"`
	PoolVersionID             idgen.ID               `json:"pool_version_id"`
	SKUID                     idgen.ID               `json:"sku_id"`
	WarehouseID               idgen.ID               `json:"warehouse_id"`
	SupplySource              warehouse.SupplySource `json:"supply_source"`
	QuotaRevision             uint32                 `json:"quota_revision"`
	TierCode                  string                 `json:"tier_code"`
	Weight                    int64                  `json:"weight"`
	TicketStart               int64                  `json:"ticket_start"`
	TicketEnd                 int64                  `json:"ticket_end"`
	FMVSnapshotCurrency       string                 `json:"fmv_snapshot_currency"`
	FMVSnapshotMinor          uint64                 `json:"fmv_snapshot_minor"`
	ApprovedPriceVersion      uint32                 `json:"approved_price_version"`
	CMaxMicroUSD              int64                  `json:"c_max_micro_usd"`
	CompiledMaxCashMicroUSD   int64                  `json:"compiled_max_cash_micro_usd"`
	CompiledMaxCreditMicroUSD int64                  `json:"compiled_max_credit_micro_usd"`
	OutOfStockCompMicroUSD    int64                  `json:"out_of_stock_comp_micro_usd"`
	CurrencyCapsJSON          json.RawMessage        `json:"currency_caps_json"`
	// Enriched display hints for Admin preview/detail
	SKUCode        string `json:"sku_code,omitempty"`
	SKUDisplayName string `json:"sku_display_name,omitempty"`
}

type SiteListingInput struct {
	SiteCode        string      `json:"site_code"`
	PricingMode     PricingMode `json:"pricing_mode"`
	LocalPriceMinor uint64      `json:"local_price_minor"`
	SortOrder       int         `json:"sort_order"`
}

type UpsertPackRequest struct {
	PackCode             string             `json:"pack_code"`
	OwnerSiteCode        string             `json:"owner_site_code"`
	IPID                 idgen.ID           `json:"ip_id"`
	IPCode               string             `json:"ip_code"`
	PackMode             PackMode           `json:"pack_mode"`
	DisplayName          string             `json:"display_name"`
	DisplayNameI18n      json.RawMessage    `json:"display_name_i18n"`
	TagLabel             string             `json:"tag_label"`
	UnboxContainerType   UnboxContainerType `json:"unbox_container_type"`
	TemplateCode         string             `json:"template_code"`
	CoverImageURL        string             `json:"cover_image_url"`
	CoverConfigJSON      json.RawMessage    `json:"cover_config_json"`
	DraftPool            DraftPoolConfig    `json:"draft_pool"`
	BasePriceMicroUSD    uint64             `json:"base_price_micro_usd"`
	TargetMarginPermille uint16             `json:"target_margin_permille"`
	Listings             []SiteListingInput `json:"listings"`
	ExpectedRevision     uint32             `json:"expected_revision"`
}

type PreviewCompileRequest struct {
	DraftPool            *DraftPoolConfig   `json:"draft_pool,omitempty"`
	BasePriceMicroUSD    *uint64            `json:"base_price_micro_usd,omitempty"`
	TargetMarginPermille *uint16            `json:"target_margin_permille,omitempty"`
	Listings             []SiteListingInput `json:"listings,omitempty"`
	SiteCodes            []string           `json:"site_codes,omitempty"`
}

type PreviewCompileResult struct {
	VersionNo            uint32            `json:"version_no"`
	PoolHash             string            `json:"pool_hash"`
	TotalWeight          int64             `json:"total_weight"`
	ExpectedCostMicroUSD int64             `json:"expected_cost_micro_usd"`
	Tiers                []TierSummary     `json:"tiers"`
	Items                []PoolVersionItem `json:"items"`
	SiteProofs           []MarginProofSite `json:"site_proofs"`
	Eligible             bool              `json:"eligible"`
	BlockReasons         []string          `json:"block_reasons,omitempty"`
}

type PublishPackRequest struct {
	ExpectedRevision uint32   `json:"expected_revision"`
	SiteCodes        []string `json:"site_codes,omitempty"`
}

type UnpublishPackRequest struct {
	ExpectedRevision uint32        `json:"expected_revision"`
	Mode             UnpublishMode `json:"mode"`
	Reason           string        `json:"reason"`
	SiteCodes        []string      `json:"site_codes,omitempty"`
	ApprovalID       *idgen.ID     `json:"approval_id,omitempty"`
}

type RelistPackRequest struct {
	ExpectedRevision uint32   `json:"expected_revision"`
	SiteCodes        []string `json:"site_codes,omitempty"`
}

type AutofillFormFilter string

const (
	AutofillFormAll    AutofillFormFilter = "ALL"
	AutofillFormGraded AutofillFormFilter = "GRADED"
	AutofillFormRaw    AutofillFormFilter = "RAW"
)

type AutofillMode string

const (
	AutofillModeReplace AutofillMode = "REPLACE"
	AutofillModeMerge   AutofillMode = "MERGE"
)

type AutofillTierRule struct {
	TierCode    string  `json:"tier_code"`
	FMVMinMinor uint64  `json:"fmv_min_minor"`
	FMVMaxMinor *uint64 `json:"fmv_max_minor,omitempty"`
	MaxCount    int     `json:"max_count"`
}

type AutofillDraftRequest struct {
	SiteCode    string             `json:"site_code"`
	WarehouseID idgen.ID           `json:"warehouse_id"`
	FormFilter  AutofillFormFilter `json:"form_filter"`
	Mode        AutofillMode       `json:"mode"`
	TierRules   []AutofillTierRule `json:"tier_rules"`
}

type AutofillDraftItem struct {
	SKUID            idgen.ID               `json:"sku_id"`
	WarehouseID      idgen.ID               `json:"warehouse_id"`
	TierCode         string                 `json:"tier_code"`
	SKUCode          string                 `json:"sku_code"`
	SKUDisplayName   string                 `json:"sku_display_name"`
	FrontImageURL    string                 `json:"front_image_url"`
	ApprovedFMVMinor uint64                 `json:"approved_fmv_minor"`
	Currency         string                 `json:"currency"`
	GradeEntity      *string                `json:"grade_entity,omitempty"`
	GradeScore       *uint16                `json:"grade_score,omitempty"`
	SupplySource     warehouse.SupplySource `json:"supply_source"`
	AvailableQty     int64                  `json:"available_qty"`
}

type AutofillExcludedStats struct {
	DisabledForGacha    int `json:"disabled_for_gacha"`
	UnselectedSource    int `json:"unselected_source"`
	LowStockOrSingleton int `json:"low_stock_or_singleton"`
	PriceExpired        int `json:"price_expired"`
	MissingImage        int `json:"missing_image"`
}

type AutofillDraftResult struct {
	PackID        idgen.ID              `json:"pack_id"`
	IPCode        string                `json:"ip_code"`
	SiteCode      string                `json:"site_code"`
	WarehouseID   idgen.ID              `json:"warehouse_id"`
	Currency      string                `json:"currency"`
	Mode          AutofillMode          `json:"mode"`
	Items         []AutofillDraftItem   `json:"items"`
	TierCounts    map[string]int        `json:"tier_counts"`
	TierWarnings  []string              `json:"tier_warnings"`
	ExcludedStats AutofillExcludedStats `json:"excluded_stats"`
	ScannedTotal  int                   `json:"scanned_total"`
}

type PublishReceipt struct {
	Pack        Pack        `json:"pack"`
	PoolVersion PoolVersion `json:"pool_version"`
}

// PublicPackSummary is the player-safe listing DTO returned by GET /api/v1/packs.
type PublicPackSummary struct {
	ID                 idgen.ID           `json:"id"`
	PackCode           string             `json:"pack_code"`
	IPCode             string             `json:"ip_code"`
	PackMode           PackMode           `json:"pack_mode"`
	DisplayName        string             `json:"display_name"`
	DisplayNameI18n    json.RawMessage    `json:"display_name_i18n"`
	TagLabel           string             `json:"tag_label"`
	UnboxContainerType UnboxContainerType `json:"unbox_container_type"`
	TemplateCode       string             `json:"template_code"`
	CoverImageURL      string             `json:"cover_image_url"`
	CoverConfigJSON    json.RawMessage    `json:"cover_config_json"`
	SiteCode           string             `json:"site_code"`
	Currency           string             `json:"currency"`
	LocalPriceMinor    uint64             `json:"local_price_minor"`
	SortOrder          int                `json:"sort_order"`
	ActiveVersionNo    uint32             `json:"active_version_no"`
	PoolHash           string             `json:"pool_hash"`
	Tiers              []TierSummary      `json:"tiers"`
	PublishedAt        *time.Time         `json:"published_at,omitempty"`
}

// PublicPoolItem exposes exact probability & sanitized public SKU fields (zero cost/cert/internal_condition).
type PublicPoolItem struct {
	TierCode        string            `json:"tier_code"`
	Weight          int64             `json:"weight"`
	TicketStart     int64             `json:"ticket_start"`
	TicketEnd       int64             `json:"ticket_end"`
	FMVMinor        uint64            `json:"fmv_minor"`
	FMVCurrency     string            `json:"fmv_currency"`
	SKU             catalog.PublicSKU `json:"sku"`
}

type PublicPackDetail struct {
	Pack        PublicPackSummary `json:"pack"`
	TotalWeight int64             `json:"total_weight"`
	Items       []PublicPoolItem  `json:"items"`
}

// CompileSnapshot holds all DB data required to compile a pool deterministically.
type CompileSnapshot struct {
	NowUTC           time.Time
	SKUs             map[idgen.ID]catalog.SKU
	SitePrices       map[string]catalog.SKUSitePrice // key: sku_id:site_code
	SupplyStates     map[string]warehouse.SKUSupplyState
	SupplyLedgers    map[string]warehouse.SupplyLedger
	ActiveQuotas     map[string]warehouse.FuturesQuotaLedger // key: warehouse_id:sku_id
	MaxInStockCosts  map[string][]LotCostMax                 // key: warehouse_id:sku_id (grouped by currency+precision)
	Warehouses       map[idgen.ID]warehouse.Warehouse
	SiteWarehouses   map[string]bool // key: site_code:warehouse_id
	Sites            map[string]siteconfig.Site
	MarginPolicies   map[string]SiteMarginPolicySnapshot // key: site_code
	FXRates          map[string]fxrates.RateVersion      // key: site_code
}

type SiteMarginPolicySnapshot struct {
	Version uint64
	Config  siteconfig.PackMarginPolicyConfig
}

type LotCostMax struct {
	HasCost       bool
	CostCurrency  string
	UnitCostMinor uint64
	CostPrecision uint8
}

type CompileOutput struct {
	Compiled                 margin.CompiledPoolVersion
	ExpectedCostMicroUSDCeil int64
	Items                    []PoolVersionItem
	Tiers                    []TierSummary
	SiteProofs               []MarginProofSite
	TierJSON                 json.RawMessage
	ProofJSON                json.RawMessage
}

func skuSiteKey(skuID idgen.ID, siteCode string) string {
	return skuID.String() + ":" + strings.ToUpper(strings.TrimSpace(siteCode))
}

func whSKUKey(whID, skuID idgen.ID) string {
	return whID.String() + ":" + skuID.String()
}

func siteWHKey(siteCode string, whID idgen.ID) string {
	return strings.ToUpper(strings.TrimSpace(siteCode)) + ":" + whID.String()
}
