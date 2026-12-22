package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

var (
	ErrInvalidInput       = errors.New("invalid catalog input")
	ErrNotFound           = errors.New("catalog resource not found")
	ErrConflict           = errors.New("catalog resource conflict")
	ErrVersionConflict    = errors.New("optimistic lock version conflict")
	ErrMediaNotAllowed    = errors.New("media key not found, disabled, or belongs to another site")
	ErrSiteNotFound       = errors.New("site not found or disabled")
)

type MediaStatus string

const (
	MediaStatusPending  MediaStatus = "PENDING"
	MediaStatusActive   MediaStatus = "ACTIVE"
	MediaStatusDisabled MediaStatus = "DISABLED"
)

type MediaSourceType string

const (
	MediaSourceManualUpload MediaSourceType = "MANUAL_UPLOAD"
	MediaSourceOracleFetch  MediaSourceType = "ORACLE_FETCH"
	MediaSourceSystemAsset  MediaSourceType = "SYSTEM_ASSET"
)

type PublicMedia struct {
	ID               idgen.ID             `json:"id"`
	OwnerSiteCode    string               `json:"owner_site_code"`
	MediaType        mediastore.MediaType `json:"media_type"`
	BizTag           string               `json:"biz_tag"`
	SourceType       MediaSourceType      `json:"source_type"`
	IsManualPriority bool                 `json:"is_manual_priority"`
	StorageKey       string               `json:"storage_key"`
	MimeType         string               `json:"mime_type"`
	ByteSize         int                  `json:"byte_size"`
	SHA256           string               `json:"sha256"`
	MetaJSON         json.RawMessage      `json:"meta_json"`
	Status           MediaStatus          `json:"status"`
	ExpiresAt        *time.Time           `json:"expires_at,omitempty"`
	PreviewURL       string               `json:"preview_url"`
	PublicURL        string               `json:"public_url,omitempty"`
	CreateBy         string               `json:"create_by"`
	CreatedAt        time.Time            `json:"created_at"`
}

type CatalogIP struct {
	ID                  idgen.ID        `json:"id"`
	IPCode              string          `json:"ip_code"`
	NameEN              string          `json:"name_en"`
	NameI18n            json.RawMessage `json:"name_i18n"`
	IconKey             string          `json:"icon_key"`
	IconURL             string          `json:"icon_url"`
	DefaultBackImageKey string          `json:"default_back_image_key"`
	DefaultBackImageURL string          `json:"default_back_image_url"`
	SortOrder           int             `json:"sort_order"`
	IsActive            bool            `json:"is_active"`
	CreateBy            string          `json:"create_by"`
	UpdateBy            string          `json:"update_by"`
	CreatedAt           time.Time       `json:"created_at"`
	UpdatedAt           time.Time       `json:"updated_at"`
}

type SKUType string

const (
	SKUTypeRawCard      SKUType = "RAW_CARD"
	SKUTypeGradedCard   SKUType = "GRADED_CARD"
	SKUTypeStandardCard SKUType = "STANDARD_CARD"
	SKUTypeSealedPack   SKUType = "SEALED_PACK"
	SKUTypeSealedBox    SKUType = "SEALED_BOX"
	SKUTypeSealedCase   SKUType = "SEALED_CASE"
)

type DeliveryMode string

const (
	DeliveryModeFixed  DeliveryMode = "FIXED"
	DeliveryModeRandom DeliveryMode = "RANDOM"
)

type CardRenderMode string

const (
	RenderModeAutoSlab    CardRenderMode = "AUTO_SLAB"
	RenderModeDirectPhoto CardRenderMode = "DIRECT_PHOTO"
)

type PricingMode string

const (
	PricingModeManualApproved PricingMode = "MANUAL_APPROVED"
	PricingModeOracleSync     PricingMode = "ORACLE_SYNC"
)

type ShippingBillingMode string

const (
	ShippingSlotBox  ShippingBillingMode = "SLOT_BOX"
	ShippingPerPiece ShippingBillingMode = "PER_PIECE"
)

type PricingStatus string

const (
	PricingStatusApproved   PricingStatus = "APPROVED"
	PricingStatusUnresolved PricingStatus = "UNRESOLVED"
)

type SKUSitePrice struct {
	SKUID               idgen.ID      `json:"sku_id"`
	SiteCode            string        `json:"site_code"`
	Currency            string        `json:"currency"`
	ApprovedFMVMinor    uint64        `json:"approved_fmv_minor"`
	ApprovedFMVMicroUSD uint64        `json:"approved_fmv_micro_usd"`
	PricingStatus       PricingStatus `json:"pricing_status"`
	EffectiveStatus     PricingStatus `json:"effective_status"`
	ValidUntil          time.Time     `json:"valid_until"`
	ValuationVersion    uint32        `json:"valuation_version"`
	UpdateBy            string        `json:"update_by"`
	UpdatedAt           time.Time     `json:"updated_at"`
}

type SKU struct {
	ID                     idgen.ID            `json:"id"`
	SKUCode                string              `json:"sku_code"`
	PublicID               string              `json:"public_id"`
	OwnerSiteCode          string              `json:"owner_site_code"`
	IPID                   idgen.ID            `json:"ip_id"`
	IPCode                 string              `json:"ip_code"`
	SKUType                SKUType             `json:"sku_type"`
	DeliveryMode           DeliveryMode        `json:"delivery_mode"`
	PrintLang              string              `json:"print_lang"`
	DisplayName            string              `json:"display_name"`
	DisplayNameI18n        json.RawMessage     `json:"display_name_i18n"`
	FrontImageKey          string              `json:"front_image_key"`
	FrontImageURL          string              `json:"front_image_url"`
	BackImageKey           string              `json:"back_image_key"`
	BackImageURL           string              `json:"back_image_url"`
	CardRenderMode         CardRenderMode      `json:"card_render_mode"`
	SetCode                *string             `json:"set_code"`
	CardNo                 *string             `json:"card_no"`
	GradeEntity            *string             `json:"grade_entity"`
	GradeScore             *uint16             `json:"grade_score"`
	GradeLabel             *string             `json:"grade_label"`
	PricingMode            PricingMode         `json:"pricing_mode"`
	BaseFMVMicroUSD        uint64              `json:"base_fmv_micro_usd"`
	ShippingBillingMode    ShippingBillingMode `json:"shipping_billing_mode"`
	SlotUnits              uint8               `json:"slot_units"`
	DisabledForGacha       bool                `json:"disabled_for_gacha"`
	AttributesJSON         json.RawMessage     `json:"attributes_json"`
	Revision               uint32              `json:"revision"`
	SitePrice              *SKUSitePrice       `json:"site_price,omitempty"`
	EffectivePricingStatus PricingStatus       `json:"effective_pricing_status"`
	CreateBy               string              `json:"create_by"`
	UpdateBy               string              `json:"update_by"`
	CreatedAt              time.Time           `json:"created_at"`
	UpdatedAt              time.Time           `json:"updated_at"`
	// S2.5 Pack Studio picker convenience fields (populated on paged/picker queries)
	ApprovedFMVMinor       *uint64             `json:"approved_fmv_minor,omitempty"`
	PricingStatus          PricingStatus       `json:"pricing_status,omitempty"`
	GachaEligible          *bool               `json:"gacha_eligible,omitempty"`
	IneligibleReason       string              `json:"ineligible_reason,omitempty"`
	SelectedSupplySource   string              `json:"selected_supply_source,omitempty"`
	SupplyAvailableQty     *int64              `json:"supply_available_qty,omitempty"`
}

// SKUSupplySnapshot summarizes warehouse supply readiness for a SKU (used by S2.5 picker).
type SKUSupplySnapshot struct {
	SelectedSource string
	AvailableQty   int64
	Ready          bool
	BlockReason    string
}

// SKUSupplyLookup allows wiring S2.2 warehouse readiness checks into S2.5 SKU picker responses.
type SKUSupplyLookup interface {
	LookupSKUSupplyBatch(ctx context.Context, siteCode string, warehouseID idgen.ID, skuIDs []idgen.ID) (map[idgen.ID]SKUSupplySnapshot, error)
}

// PublicSKU is the player-safe projection with internal_condition stripped and empty back_image_url when absent.
type PublicSKU struct {
	PublicID        string          `json:"public_id"`
	IPCode          string          `json:"ip_code"`
	SKUType         SKUType         `json:"sku_type"`
	DeliveryMode    DeliveryMode    `json:"delivery_mode"`
	PrintLang       string          `json:"print_lang"`
	DisplayName     string          `json:"display_name"`
	DisplayNameI18n json.RawMessage `json:"display_name_i18n"`
	FrontImageURL   string          `json:"front_image_url"`
	BackImageURL    string          `json:"back_image_url"`
	CardRenderMode  CardRenderMode  `json:"card_render_mode"`
	SetCode         *string         `json:"set_code,omitempty"`
	CardNo          *string         `json:"card_no,omitempty"`
	GradeEntity     *string         `json:"grade_entity,omitempty"`
	GradeScore      *uint16         `json:"grade_score,omitempty"`
	GradeLabel      *string         `json:"grade_label,omitempty"`
	AttributesJSON  json.RawMessage `json:"attributes_json"`
}

// ResolveShippingRules returns the canonical (shipping_billing_mode, slot_units) for a SKU type.
func ResolveShippingRules(t SKUType) (ShippingBillingMode, uint8, error) {
	switch t {
	case SKUTypeRawCard, SKUTypeStandardCard:
		return ShippingSlotBox, 1, nil
	case SKUTypeGradedCard, SKUTypeSealedPack:
		return ShippingSlotBox, 5, nil
	case SKUTypeSealedBox, SKUTypeSealedCase:
		return ShippingPerPiece, 0, nil
	default:
		return "", 0, fmt.Errorf("%w: unsupported sku_type %q", ErrInvalidInput, t)
	}
}

var validGradingEntities = map[string]bool{
	"PSA": true, "BGS": true, "CGC": true, "SGC": true, "TAG": true, "ARS": true,
}

// ValidateGradeAndRender enforces SKU type / grade / card_render_mode invariants matching DB CHECK constraints.
func ValidateGradeAndRender(
	t SKUType,
	renderMode CardRenderMode,
	entity *string,
	score *uint16,
	label *string,
) (CardRenderMode, *string, *uint16, *string, error) {
	if t != SKUTypeGradedCard {
		if renderMode != "" && renderMode != RenderModeDirectPhoto {
			return "", nil, nil, nil, fmt.Errorf("%w: non-graded sku must use DIRECT_PHOTO", ErrInvalidInput)
		}
		if (entity != nil && strings.TrimSpace(*entity) != "") || score != nil || (label != nil && strings.TrimSpace(*label) != "") {
			return "", nil, nil, nil, fmt.Errorf("%w: non-graded sku must not set grade fields", ErrInvalidInput)
		}
		return RenderModeDirectPhoto, nil, nil, nil, nil
	}

	if renderMode == "" {
		renderMode = RenderModeAutoSlab
	}
	if renderMode != RenderModeAutoSlab && renderMode != RenderModeDirectPhoto {
		return "", nil, nil, nil, fmt.Errorf("%w: invalid card_render_mode %q", ErrInvalidInput, renderMode)
	}
	if entity == nil || score == nil {
		return "", nil, nil, nil, fmt.Errorf("%w: GRADED_CARD requires grade_entity and grade_score", ErrInvalidInput)
	}
	e := strings.ToUpper(strings.TrimSpace(*entity))
	if !validGradingEntities[e] {
		return "", nil, nil, nil, fmt.Errorf("%w: unsupported grade_entity %q", ErrInvalidInput, e)
	}
	sc := *score
	if e == "ARS" && sc == 105 {
		// ARS 10+ valid
	} else if sc < 10 || sc > 100 || sc%5 != 0 {
		return "", nil, nil, nil, fmt.Errorf("%w: invalid grade_score %d (use 100=10, 95=9.5, 105=ARS10+)", ErrInvalidInput, sc)
	}

	var normLabel *string
	if label != nil && strings.TrimSpace(*label) != "" {
		l := strings.TrimSpace(*label)
		normLabel = &l
	} else if e == "PSA" || e == "TAG" || e == "ARS" {
		def := "Standard"
		normLabel = &def
	}
	return renderMode, &e, &sc, normLabel, nil
}

// EffectivePriceStatus computes whether a site price is currently usable for pool publishing.
func EffectivePriceStatus(p *SKUSitePrice, now time.Time) PricingStatus {
	if p == nil || p.PricingStatus != PricingStatusApproved {
		return PricingStatusUnresolved
	}
	if !p.ValidUntil.After(now) {
		return PricingStatusUnresolved
	}
	return PricingStatusApproved
}

// SanitizePublicAttributes removes internal_condition (and any internal_* keys) before exposing to player endpoints.
func SanitizePublicAttributes(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(`{}`)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return json.RawMessage(`{}`)
	}
	for k := range m {
		kl := strings.ToLower(k)
		if kl == "internal_condition" || strings.HasPrefix(kl, "internal_") {
			delete(m, k)
		}
	}
	out, err := json.Marshal(m)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return out
}

// ToPublicSKU converts an internal SKU into a player-safe DTO.
func ToPublicSKU(s SKU) PublicSKU {
	return PublicSKU{
		PublicID:        s.PublicID,
		IPCode:          s.IPCode,
		SKUType:         s.SKUType,
		DeliveryMode:    s.DeliveryMode,
		PrintLang:       s.PrintLang,
		DisplayName:     s.DisplayName,
		DisplayNameI18n: s.DisplayNameI18n,
		FrontImageURL:   s.FrontImageURL,
		BackImageURL:    s.BackImageURL,
		CardRenderMode:  s.CardRenderMode,
		SetCode:         s.SetCode,
		CardNo:          s.CardNo,
		GradeEntity:     s.GradeEntity,
		GradeScore:      s.GradeScore,
		GradeLabel:      s.GradeLabel,
		AttributesJSON:  SanitizePublicAttributes(s.AttributesJSON),
	}
}
