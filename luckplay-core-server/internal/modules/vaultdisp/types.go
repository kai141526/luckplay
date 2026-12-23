package vaultdisp

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrItemNotFound        = errors.New("vaultdisp: vault item not found")
	ErrItemNotOwned        = errors.New("vaultdisp: vault item does not belong to user")
	ErrInvalidTransition   = errors.New("vaultdisp: invalid vault item status transition")
	ErrVersionConflict     = errors.New("vaultdisp: vault item optimistic lock conflict")
	ErrFreeLockedDenied    = errors.New("vaultdisp: un-unlocked FREE_LOCKED item cannot cashout or ship (T0-2)")
	ErrShipWindowExpired   = errors.New("vaultdisp: item shipping request deadline has expired")
	ErrDualHoldInvariant   = errors.New("vaultdisp: item cannot hold both physical stock and preorder quota (T0-4)")
)

// Status models the full lifecycle of br_vault_items across S3.1 / S3.3 / S4 / S5.
type Status string

const (
	StatusKept                Status = "KEPT"
	StatusSoldBack            Status = "SOLD_BACK"
	StatusCashoutLocked       Status = "CASHOUT_LOCKED"
	StatusCashoutCompleted    Status = "CASHOUT_COMPLETED"
	StatusShipPaymentPending  Status = "SHIP_PAYMENT_PENDING"
	StatusShipLocked          Status = "SHIP_LOCKED"
	StatusShippedOut          Status = "SHIPPED_OUT"
	StatusShortageCompensated Status = "SHORTAGE_COMPENSATED"
)

// ItemSnapshot is the sanitized 0-JOIN display & shipping-slot snapshot frozen inside br_vault_items.item_snapshot_json.
// Invariant T0-6: NEVER contains internal_condition or physical cert_number.
type ItemSnapshot struct {
	DeliveryMode        catalog.DeliveryMode        `json:"delivery_mode"`
	CardRenderMode      catalog.CardRenderMode      `json:"card_render_mode"`
	FrontImageURL       string                      `json:"front_image_url"`
	BackImageURL        string                      `json:"back_image_url"`
	ShippingBillingMode catalog.ShippingBillingMode `json:"shipping_billing_mode"`
	SlotUnits           uint8                       `json:"slot_units"`
	PrintLang           string                      `json:"print_lang,omitempty"`
	SetCode             *string                     `json:"set_code,omitempty"`
	CardNo              *string                     `json:"card_no,omitempty"`
	GradeEntity         *string                     `json:"grade_entity,omitempty"`
	GradeScore          *uint16                     `json:"grade_score,omitempty"`
	GradeLabel          *string                     `json:"grade_label,omitempty"`
	Attributes          map[string]any              `json:"attributes,omitempty"`
}

// BuildItemSnapshot builds a player-safe display snapshot from a catalog SKU,
// strictly filtering out internal_condition and any private warehouse/cert fields (T0-6).
func BuildItemSnapshot(sku catalog.SKU) (ItemSnapshot, json.RawMessage, error) {
	pubAttrs := catalog.SanitizePublicAttributes(sku.AttributesJSON)
	var cleanMap map[string]any
	if len(pubAttrs) > 0 {
		_ = json.Unmarshal(pubAttrs, &cleanMap)
		delete(cleanMap, "internal_condition")
		delete(cleanMap, "cert_number")
	}

	snap := ItemSnapshot{
		DeliveryMode:        sku.DeliveryMode,
		CardRenderMode:      sku.CardRenderMode,
		FrontImageURL:       strings.TrimSpace(sku.FrontImageKey),
		BackImageURL:        strings.TrimSpace(sku.BackImageKey),
		ShippingBillingMode: sku.ShippingBillingMode,
		SlotUnits:           sku.SlotUnits,
		PrintLang:           strings.TrimSpace(sku.PrintLang),
		SetCode:             sku.SetCode,
		CardNo:              sku.CardNo,
		GradeEntity:         sku.GradeEntity,
		GradeScore:          sku.GradeScore,
		GradeLabel:          sku.GradeLabel,
		Attributes:          cleanMap,
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		return ItemSnapshot{}, nil, err
	}
	return snap, json.RawMessage(raw), nil
}

// VaultItem represents one row in br_vault_items.
type VaultItem struct {
	ID                       idgen.ID               `json:"id"`
	ItemNo                   string                 `json:"item_no"`
	SiteCode                 string                 `json:"site_code"`
	OwnerUserID              idgen.ID               `json:"owner_user_id"`
	SKUID                    idgen.ID               `json:"sku_id"`
	WarehouseID              idgen.ID               `json:"warehouse_id"`
	SKUCode                  string                 `json:"sku_code"`
	SKUName                  string                 `json:"sku_name"`
	IPCode                   string                 `json:"ip_code"`
	SKUType                  catalog.SKUType        `json:"sku_type"`
	SourceDrawID             idgen.ID               `json:"source_draw_id"`
	SourcePoolVersionID      idgen.ID               `json:"source_pool_version_id"`
	FairnessSeedID           idgen.ID               `json:"fairness_seed_id"`
	TierCode                 string                 `json:"tier_code"`
	TicketNo                 int64                  `json:"ticket_no"`
	DrawNonce                uint64                 `json:"draw_nonce"`
	SupplySource             warehouse.SupplySource `json:"supply_source"`
	QuotaRevision            uint32                 `json:"quota_revision"`
	HoldsPhysicalStock       bool                   `json:"holds_physical_stock"`
	HoldsPreorderQuota       bool                   `json:"holds_preorder_quota"`
	Status                   Status                 `json:"status"`
	OriginLineage            ledger.OriginLineage   `json:"origin_lineage"`
	ReleaseUnlocked          bool                   `json:"release_unlocked"`
	ShipDeadlineAt           time.Time              `json:"ship_deadline_at"`
	ShipExpired              bool                   `json:"ship_expired"`
	Currency                 string                 `json:"currency"`
	FrozenFMVMinor           uint64                 `json:"frozen_fmv_minor"`
	CompiledMaxCashMinor     uint64                 `json:"compiled_max_cash_minor"`
	CompiledMaxCreditMinor   uint64                 `json:"compiled_max_credit_minor"`
	CompiledMaxCashMicroUSD  int64                  `json:"compiled_max_cash_micro_usd"`
	OutOfStockCompMicroUSD   int64                  `json:"out_of_stock_comp_micro_usd"`
	ItemSnapshotJSON         json.RawMessage        `json:"item_snapshot_json"`
	DisposedRef              string                 `json:"disposed_ref,omitempty"`
	DisposedAt               *time.Time             `json:"disposed_at,omitempty"`
	Version                  uint64                 `json:"version"`
	CreateBy                 string                 `json:"create_by"`
	UpdateBy                 string                 `json:"update_by"`
	CreatedAt                time.Time              `json:"created_at"`
	UpdatedAt                time.Time              `json:"updated_at"`
}

// VaultItemDTO is the player-safe HTTP representation with resolved public image URLs.
type VaultItemDTO struct {
	ID                     idgen.ID               `json:"id"`
	ItemNo                 string                 `json:"item_no"`
	SiteCode               string                 `json:"site_code"`
	SKUID                  idgen.ID               `json:"sku_id"`
	SKUCode                string                 `json:"sku_code"`
	SKUName                string                 `json:"sku_name"`
	IPCode                 string                 `json:"ip_code"`
	SKUType                catalog.SKUType        `json:"sku_type"`
	SourceDrawID           idgen.ID               `json:"source_draw_id"`
	SourcePoolVersionID    idgen.ID               `json:"source_pool_version_id"`
	TierCode               string                 `json:"tier_code"`
	TicketNo               int64                  `json:"ticket_no"`
	DrawNonce              uint64                 `json:"draw_nonce"`
	SupplySource           warehouse.SupplySource `json:"supply_source"`
	Status                 Status                 `json:"status"`
	OriginLineage          ledger.OriginLineage   `json:"origin_lineage"`
	ReleaseUnlocked        bool                   `json:"release_unlocked"`
	ShipDeadlineAt         time.Time              `json:"ship_deadline_at"`
	ShipExpired            bool                   `json:"ship_expired"`
	Currency               string                 `json:"currency"`
	FrozenFMVMinor         uint64                 `json:"frozen_fmv_minor"`
	CompiledMaxCashMinor   uint64                 `json:"compiled_max_cash_minor"`
	CompiledMaxCreditMinor uint64                 `json:"compiled_max_credit_minor"`
	Snapshot               ItemSnapshot           `json:"snapshot"`
	CreatedAt              time.Time              `json:"created_at"`
}

// ToPlayerDTO converts a stored VaultItem into a player-safe DTO with resolved public media URLs.
func ToPlayerDTO(it VaultItem, resolveURL func(storageKey string) string) VaultItemDTO {
	var snap ItemSnapshot
	if len(it.ItemSnapshotJSON) > 0 {
		_ = json.Unmarshal(it.ItemSnapshotJSON, &snap)
	}
	if resolveURL != nil {
		if snap.FrontImageURL != "" {
			snap.FrontImageURL = resolveURL(snap.FrontImageURL)
		}
		if snap.BackImageURL != "" {
			snap.BackImageURL = resolveURL(snap.BackImageURL)
		}
	}
	// Defensive strip in case legacy JSON ever carried restricted keys
	if snap.Attributes != nil {
		delete(snap.Attributes, "internal_condition")
		delete(snap.Attributes, "cert_number")
	}
	return VaultItemDTO{
		ID:                     it.ID,
		ItemNo:                 it.ItemNo,
		SiteCode:               it.SiteCode,
		SKUID:                  it.SKUID,
		SKUCode:                it.SKUCode,
		SKUName:                it.SKUName,
		IPCode:                 it.IPCode,
		SKUType:                it.SKUType,
		SourceDrawID:           it.SourceDrawID,
		SourcePoolVersionID:    it.SourcePoolVersionID,
		TierCode:               it.TierCode,
		TicketNo:               it.TicketNo,
		DrawNonce:              it.DrawNonce,
		SupplySource:           it.SupplySource,
		Status:                 it.Status,
		OriginLineage:          it.OriginLineage,
		ReleaseUnlocked:        it.ReleaseUnlocked,
		ShipDeadlineAt:         it.ShipDeadlineAt.UTC(),
		ShipExpired:            it.ShipExpired,
		Currency:               it.Currency,
		FrozenFMVMinor:         it.FrozenFMVMinor,
		CompiledMaxCashMinor:   it.CompiledMaxCashMinor,
		CompiledMaxCreditMinor: it.CompiledMaxCreditMinor,
		Snapshot:               snap,
		CreatedAt:              it.CreatedAt.UTC(),
	}
}

// ReleaseDelta reports whether TransitionAndReleaseOnce / MarkShipExpiredAndReleaseOnce atomically
// flipped a hold bit 1 -> 0 so the caller can return exactly 1 unit to warehouse ledger in T0-1 order.
type ReleaseDelta struct {
	ReleasedPhysicalStock bool
	ReleasedPreorderQuota bool
	WarehouseID           idgen.ID
	SKUID                 idgen.ID
	QuotaRevision         uint32
}

// UnlockResult summarizes FREE_LOCKED vault items unlocked upon a user's first qualifying paid deposit.
type UnlockResult struct {
	UnlockedCount         int
	ShiftedCeilingMicroUSD int64
}
