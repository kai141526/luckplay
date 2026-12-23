package vault

import (
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrInvalidInput          = errors.New("vault: invalid request")
	ErrAccountFrozen         = errors.New("vault: player account is frozen")
	ErrItemNotFound          = errors.New("vault: vault item not found")
	ErrItemNotOwned          = errors.New("vault: vault item belongs to another player")
	ErrItemNotKept           = errors.New("vault: one or more items are no longer KEPT in vault")
	ErrSiteMismatch          = errors.New("vault: item site does not match player site")
	ErrQuoteMismatch         = errors.New("vault: expected_total_credit_minor does not match frozen sellback total")
	ErrIdempotencyConflict   = errors.New("vault: idempotency key already used with different sellback parameters")
	ErrWalletNotFound        = errors.New("vault: player wallet account not found")
	ErrReconcileOnlyFreeze   = errors.New("vault: site treasury is in reconcile-only freeze")
	ErrSolvencyInvariant     = errors.New("vault: treasury solvency underflow invariant violation")
	ErrInventoryInvariant    = errors.New("vault: inventory/quota release invariant violation")
	ErrOrderNotFound         = errors.New("vault: order not found")
	ErrInvalidOrderTab       = errors.New("vault: invalid order tab")
	ErrDuplicateItemIDs      = errors.New("vault: duplicate vault_item_ids in single sellback request")
)

const (
	MaxSellbackBatchSize = 200
	DefaultPageLimit     = 24
	MaxPageLimit         = 50
)

type MediaURLResolver interface {
	ResolvePublicURL(storageKey string) string
}

// VaultListFilter specifies single-table 0-JOIN query filters for GET /api/v1/vault/items.
type VaultListFilter struct {
	SiteCode string
	UserID   idgen.ID
	Status   string // KEPT (default), ALL, or specific vaultdisp.Status
	IPCode   string
	SKUType  string
	TierCode string
	Query    string // matches sku_name or sku_code within owner's vault
	Sort     string // newest (default), fmv_desc, fmv_asc
	Cursor   string // newest: "<id>"; fmv_desc/fmv_asc: "<fmv_minor>:<id>"
	Limit    int
}

type VaultSummaryDTO struct {
	KeptCount            int64  `json:"kept_count"`
	KeptTotalFMVMinor    int64  `json:"kept_total_fmv_minor"`
	KeptTotalCreditMinor int64  `json:"kept_total_credit_minor"`
	Currency             string `json:"currency"`
	DisplayDecimals      int    `json:"display_decimals"`
	DisplaySymbol        string `json:"display_symbol"`
}

// VaultItemDTO is a strictly player-safe representation of br_vault_items (zero PII, zero cert_number, zero internal_condition).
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
	TierCode               string                 `json:"tier_code"`
	TicketNo               int64                  `json:"ticket_no"`
	DrawNonce              uint64                 `json:"draw_nonce"`
	Status                 vaultdisp.Status       `json:"status"`
	OriginLineage          ledger.OriginLineage   `json:"origin_lineage"`
	ReleaseUnlocked        bool                   `json:"release_unlocked"`
	ShipDeadlineAt         time.Time              `json:"ship_deadline_at"`
	ShipExpired            bool                   `json:"ship_expired"`
	CanSellback            bool                   `json:"can_sellback"`
	CanCashout             bool                   `json:"can_cashout"`
	CanShip                bool                   `json:"can_ship"`
	Currency               string                 `json:"currency"`
	FrozenFMVMinor         int64                  `json:"frozen_fmv_minor"`
	CompiledMaxCashMinor   int64                  `json:"compiled_max_cash_minor"`
	CompiledMaxCreditMinor int64                  `json:"compiled_max_credit_minor"`
	ItemSnapshot           vaultdisp.ItemSnapshot `json:"item_snapshot"`
	DisposedRef            string                 `json:"disposed_ref,omitempty"`
	DisposedAt             *time.Time             `json:"disposed_at,omitempty"`
	CreatedAt              time.Time              `json:"created_at"`
}

type VaultListResponse struct {
	Items      []VaultItemDTO  `json:"items"`
	Summary    VaultSummaryDTO `json:"summary"`
	NextCursor string          `json:"next_cursor,omitempty"`
	HasMore    bool            `json:"has_more"`
}

type SellbackRequest struct {
	VaultItemIDs             []idgen.ID `json:"vault_item_ids"`
	ExpectedTotalCreditMinor int64      `json:"expected_total_credit_minor"`
}

type ExecuteSellbackInput struct {
	UserID                   idgen.ID
	UserPublicUID            string
	SiteCode                 string
	VaultItemIDs             []idgen.ID
	ExpectedTotalCreditMinor int64
	IdempotencyKey           string
}

// SellbackOrder is the DB model for br_sellback_orders.
type SellbackOrder struct {
	ID                    idgen.ID
	OrderNo               string
	SiteCode              string
	UserID                idgen.ID
	ItemCount             int
	Currency              string
	TotalFMVMinor         int64
	TotalCreditMinor      int64
	PaidCreditMinor       int64
	FreeCreditMinor       int64
	FreeLockedCreditMinor int64
	TotalCreditMicroUSD   int64
	FXRateSnapshotID      *idgen.ID
	CoverSKUName          string
	CoverFrontImageURL    string
	IdempotencyKey        string
	CreatedAt             time.Time
}

// SellbackOrderItem is the DB model for br_sellback_order_items.
type SellbackOrderItem struct {
	ID               idgen.ID
	SellbackOrderID  idgen.ID
	VaultItemID      idgen.ID
	ItemNo           string
	SKUID            idgen.ID
	SKUName          string
	IPCode           string
	SKUType          catalog.SKUType
	TierCode         string
	OriginLineage    ledger.OriginLineage
	Currency         string
	FrozenFMVMinor   int64
	CreditMinor      int64
	ItemSnapshotJSON json.RawMessage
	CreatedAt        time.Time
}

// SellbackOrderDTO is the slim, player-safe order header returned in sellback receipts & Buyback order list (0 big JSON).
type SellbackOrderDTO struct {
	ID                 idgen.ID  `json:"id"`
	OrderNo            string    `json:"order_no"`
	SiteCode           string    `json:"site_code"`
	ItemCount          int       `json:"item_count"`
	Currency           string    `json:"currency"`
	TotalFMVMinor      int64     `json:"total_fmv_minor"`
	TotalCreditMinor   int64     `json:"total_credit_minor"`
	CoverSKUName       string    `json:"cover_sku_name"`
	CoverFrontImageURL string    `json:"cover_front_image_url"`
	CreatedAt          time.Time `json:"created_at"`
}

type SellbackOrderItemDTO struct {
	ID             idgen.ID               `json:"id"`
	VaultItemID    idgen.ID               `json:"vault_item_id"`
	ItemNo         string                 `json:"item_no"`
	SKUID          idgen.ID               `json:"sku_id"`
	SKUName        string                 `json:"sku_name"`
	IPCode         string                 `json:"ip_code"`
	SKUType        catalog.SKUType        `json:"sku_type"`
	TierCode       string                 `json:"tier_code"`
	OriginLineage  ledger.OriginLineage   `json:"origin_lineage"`
	Currency       string                 `json:"currency"`
	FrozenFMVMinor int64                  `json:"frozen_fmv_minor"`
	CreditMinor    int64                  `json:"credit_minor"`
	ItemSnapshot   vaultdisp.ItemSnapshot `json:"item_snapshot"`
	CreatedAt      time.Time              `json:"created_at"`
}

type SellbackReceiptDTO struct {
	Order                  SellbackOrderDTO `json:"order"`
	PlayableBalanceMinor   int64            `json:"playable_balance_minor"`
	SoldVaultItemIDs       []idgen.ID       `json:"sold_vault_item_ids"`
	ReleasedPhysicalCount  int              `json:"released_physical_count"`
	ReleasedPreorderCount  int              `json:"released_preorder_count"`
	ExpiredNoReleaseCount  int              `json:"expired_no_release_count"`
}

type SellbackItemsPageDTO struct {
	Order      SellbackOrderDTO       `json:"order"`
	Items      []SellbackOrderItemDTO `json:"items"`
	NextCursor string                 `json:"next_cursor,omitempty"`
	HasMore    bool                   `json:"has_more"`
}

// TopupOrderRowDTO is a slim single-table projection of br_payment_attempts for /api/v1/orders/top-up.
type TopupOrderRowDTO struct {
	ID                idgen.ID   `json:"id"`
	AttemptNo         string     `json:"attempt_no"`
	SiteCode          string     `json:"site_code"`
	Rail              string     `json:"rail"`
	ChannelCode       string     `json:"channel_code"`
	WireCurrency      string     `json:"wire_currency"`
	WireAmountMinor   int64      `json:"wire_amount_minor"`
	CreditCurrency    string     `json:"credit_currency"`
	CreditAmountMinor int64      `json:"credit_amount_minor"`
	FeeMinor          int64      `json:"fee_minor"`
	Status            string     `json:"status"`
	PayExpiresAt      time.Time  `json:"pay_expires_at"`
	SettledAt         *time.Time `json:"settled_at,omitempty"`
	CreatedAt         time.Time  `json:"created_at"`
}

// PullOrderRowDTO is a slim single-table projection of br_pack_draw_orders for /api/v1/orders/pulls.
type PullOrderRowDTO struct {
	ID              idgen.ID  `json:"id"`
	OrderNo         string    `json:"order_no"`
	SiteCode        string    `json:"site_code"`
	PackID          idgen.ID  `json:"pack_id"`
	PackCode        string    `json:"pack_code"`
	PackDisplayName string    `json:"pack_display_name"`
	PoolVersionNo   uint32    `json:"pool_version_no"`
	PoolHash        string    `json:"pool_hash"`
	Quantity        int       `json:"quantity"`
	Currency        string    `json:"currency"`
	UnitPriceMinor  int64     `json:"unit_price_minor"`
	TotalPriceMinor int64     `json:"total_price_minor"`
	GrantedLineage  string    `json:"granted_lineage"`
	ServerSeedHash  string    `json:"server_seed_hash"`
	ClientSeed      string    `json:"client_seed"`
	NonceStart      uint64    `json:"nonce_start"`
	CreatedAt       time.Time `json:"created_at"`
}

type OrdersListResponse struct {
	Tab        string `json:"tab"`
	SlotStatus string `json:"slot_status,omitempty"`
	Items      any    `json:"items"`
	NextCursor string `json:"next_cursor,omitempty"`
	HasMore    bool   `json:"has_more"`
}

type SiteDisplayMeta struct {
	SiteCode        string
	Currency        string
	DisplayDecimals int
	DisplaySymbol   string
}

type FXSnapshot struct {
	ID            idgen.ID
	BuyRateMicro  int64
	SellRateMicro int64
}
