package draw

import (
	"errors"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	MinDrawQuantity   = 1
	MaxDrawQuantity   = 5
	MaxClientSeedLen  = 64
	MaxSeedHistoryLen = 30
)

var (
	ErrSeedChanged         = errors.New("draw: active seed changed")
	ErrInvalidInput        = errors.New("draw: invalid draw or fairness input")
	ErrAccountFrozen       = errors.New("draw: player account is frozen")
	ErrSiteMismatch        = errors.New("draw: site mismatch")
	ErrSiteUnavailable     = errors.New("draw: site disabled or unconfigured (T0-6)")
	ErrPackNotFound        = errors.New("draw: pack or listing not found")
	ErrDrawNotFound        = errors.New("draw: draw order not found")
	ErrPoolVersionMismatch = errors.New("draw: expected_pool_version does not match active or graced version")
	ErrPoolHalted          = errors.New("draw: pool version is halted, unpublished, or grace window expired")
	ErrPriceChanged        = errors.New("draw: expected_unit_price_minor does not match live site listing price")
	ErrPoolOutOfStock      = errors.New("draw: winning item out of stock; order rolled back and pool halted")
	ErrFreeLockedNoMix     = errors.New("draw: FREE_LOCKED cannot be mixed with PAID/FREE in one draw order (T0-2)")
	ErrInsufficientBalance = errors.New("draw: insufficient playable wallet balance")
	ErrIdempotencyConflict = errors.New("draw: idempotency key already used with different request parameters")
	ErrSolvencyGuardHold   = errors.New("draw: site or target rail cash cover below 110% threshold (T0-2)")
	ErrReconcileOnlyFreeze = errors.New("draw: site treasury is in RECONCILE_ONLY freeze")
)

type SeedStatus string

const (
	SeedStatusActive   SeedStatus = "ACTIVE"
	SeedStatusRevealed SeedStatus = "REVEALED"
)

// FairnessSeed mirrors bd_user_fairness_seeds. ServerSeedCipher is NEVER serialized to JSON.
type FairnessSeed struct {
	ID               idgen.ID   `json:"id"`
	UserID           idgen.ID   `json:"user_id"`
	SiteCode         string     `json:"site_code"`
	ServerSeedCipher []byte     `json:"-"`
	ServerSeedHash   string     `json:"server_seed_hash"`
	ServerSeedPlain  string     `json:"server_seed_plain,omitempty"`
	ClientSeed       string     `json:"client_seed"`
	NextNonce        uint64     `json:"next_nonce"`
	Status           SeedStatus `json:"status"`
	RevealedAt       *time.Time `json:"revealed_at,omitempty"`
	Version          uint64     `json:"version"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

// SeedSummaryDTO is the player-safe DTO returned by GET /api/v1/fairness/seeds.
// Invariant T0-5: Active seed ALWAYS omits server_seed_plain.
type SeedSummaryDTO struct {
	ID              idgen.ID   `json:"id"`
	ServerSeedHash  string     `json:"server_seed_hash"`
	ServerSeedPlain string     `json:"server_seed_plain,omitempty"`
	ClientSeed      string     `json:"client_seed"`
	NextNonce       uint64     `json:"next_nonce"`
	Status          SeedStatus `json:"status"`
	RevealedAt      *time.Time `json:"revealed_at,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
}

func ToSeedSummaryDTO(s FairnessSeed) SeedSummaryDTO {
	plain := ""
	if s.Status == SeedStatusRevealed {
		plain = s.ServerSeedPlain
	}
	return SeedSummaryDTO{
		ID:              s.ID,
		ServerSeedHash:  s.ServerSeedHash,
		ServerSeedPlain: plain,
		ClientSeed:      s.ClientSeed,
		NextNonce:       s.NextNonce,
		Status:          s.Status,
		RevealedAt:      s.RevealedAt,
		CreatedAt:       s.CreatedAt.UTC(),
	}
}

type SeedsResponse struct {
	AlgoID  string           `json:"algo_id"`
	Active  SeedSummaryDTO   `json:"active"`
	History []SeedSummaryDTO `json:"history"`
}

type RotateSeedResponse struct {
	AlgoID   string         `json:"algo_id"`
	Revealed SeedSummaryDTO `json:"revealed"`
	Active   SeedSummaryDTO `json:"active"`
}

type UpdateClientSeedRequest struct {
	ClientSeed string `json:"client_seed"`
}

type DrawRequest struct {
	ExpectedPoolVersion    uint32 `json:"expected_pool_version"`
	ExpectedUnitPriceMinor uint64 `json:"expected_unit_price_minor"`
	Quantity               uint8  `json:"quantity"`
}

// DrawOrder mirrors br_pack_draw_orders.
type DrawOrder struct {
	ID                      idgen.ID             `json:"id"`
	OrderNo                 string               `json:"order_no"`
	SiteCode                string               `json:"site_code"`
	UserID                  idgen.ID             `json:"user_id"`
	PackID                  idgen.ID             `json:"pack_id"`
	PackCode                string               `json:"pack_code"`
	PackDisplayName         string               `json:"pack_display_name"`
	PoolVersionID           idgen.ID             `json:"pool_version_id"`
	PoolVersionNo           uint32               `json:"pool_version_no"`
	PoolHash                string               `json:"pool_hash"`
	FairnessSeedID          idgen.ID             `json:"fairness_seed_id"`
	Quantity                uint8                `json:"quantity"`
	Currency                string               `json:"currency"`
	UnitPriceMinor          uint64               `json:"unit_price_minor"`
	TotalPriceMinor         uint64               `json:"total_price_minor"`
	TotalPriceMicroUSD      int64                `json:"total_price_micro_usd"`
	FXRateSnapshotID        *idgen.ID            `json:"fx_rate_snapshot_id,omitempty"`
	PaidDebitMinor          uint64               `json:"paid_debit_minor"`
	PaidDebitMicroUSD       int64                `json:"paid_debit_micro_usd"`
	FreeDebitMinor          uint64               `json:"free_debit_minor"`
	FreeDebitMicroUSD       int64                `json:"free_debit_micro_usd"`
	FreeLockedDebitMinor    uint64               `json:"free_locked_debit_minor"`
	FreeLockedDebitMicroUSD int64                `json:"free_locked_debit_micro_usd"`
	FreshPaidUsedMinor      uint64               `json:"fresh_paid_used_minor"`
	GrantedLineage          ledger.OriginLineage `json:"granted_lineage"`
	ServerSeedHash          string               `json:"server_seed_hash"`
	ClientSeed              string               `json:"client_seed"`
	NonceStart              uint64               `json:"nonce_start"`
	AlgoID                  string               `json:"algo_id"`
	IdempotencyKey          string               `json:"idempotency_key"`
	CreatedAt               time.Time            `json:"created_at"`
}

// DrawOrderDTO is the player-safe projection of DrawOrder for :9999 responses (T0-2: hides internal bucket splits & micro_usd).
type DrawOrderDTO struct {
	ID              idgen.ID  `json:"id"`
	OrderNo         string    `json:"order_no"`
	SiteCode        string    `json:"site_code"`
	PackID          idgen.ID  `json:"pack_id"`
	PackCode        string    `json:"pack_code"`
	PackDisplayName string    `json:"pack_display_name"`
	PoolVersionID   idgen.ID  `json:"pool_version_id"`
	PoolVersionNo   uint32    `json:"pool_version_no"`
	PoolHash        string    `json:"pool_hash"`
	FairnessSeedID  idgen.ID  `json:"fairness_seed_id"`
	Quantity        uint8     `json:"quantity"`
	Currency        string    `json:"currency"`
	UnitPriceMinor  uint64    `json:"unit_price_minor"`
	TotalPriceMinor uint64    `json:"total_price_minor"`
	ServerSeedHash  string    `json:"server_seed_hash"`
	ClientSeed      string    `json:"client_seed"`
	NonceStart      uint64    `json:"nonce_start"`
	AlgoID          string    `json:"algo_id"`
	CreatedAt       time.Time `json:"created_at"`
}

func ToDrawOrderDTO(o DrawOrder) DrawOrderDTO {
	return DrawOrderDTO{
		ID:              o.ID,
		OrderNo:         o.OrderNo,
		SiteCode:        o.SiteCode,
		PackID:          o.PackID,
		PackCode:        o.PackCode,
		PackDisplayName: o.PackDisplayName,
		PoolVersionID:   o.PoolVersionID,
		PoolVersionNo:   o.PoolVersionNo,
		PoolHash:        o.PoolHash,
		FairnessSeedID:  o.FairnessSeedID,
		Quantity:        o.Quantity,
		Currency:        o.Currency,
		UnitPriceMinor:  o.UnitPriceMinor,
		TotalPriceMinor: o.TotalPriceMinor,
		ServerSeedHash:  o.ServerSeedHash,
		ClientSeed:      o.ClientSeed,
		NonceStart:      o.NonceStart,
		AlgoID:          o.AlgoID,
		CreatedAt:       o.CreatedAt.UTC(),
	}
}

// DrawReceipt is the player-facing response of POST /api/v1/packs/{pack_id}/draw.
type DrawReceipt struct {
	Order                      DrawOrderDTO             `json:"order"`
	Items                      []vaultdisp.VaultItemDTO `json:"items"`
	WalletPlayableBalanceMinor int64                    `json:"wallet_playable_balance_minor"`
	Currency                   string                   `json:"currency"`
	DisplaySymbol              string                   `json:"display_symbol"`
	DisplayDecimals            uint8                    `json:"display_decimals"`
	Replayed                   bool                     `json:"replayed"`
}

type FairnessPoolItem struct {
	SKUID       idgen.ID `json:"sku_id"`
	SKUCode     string   `json:"sku_code"`
	SKUName     string   `json:"sku_name"`
	TierCode    string   `json:"tier_code"`
	Weight      int64    `json:"weight"`
	TicketStart int64    `json:"ticket_start"`
	TicketEnd   int64    `json:"ticket_end"`
}

type FairnessDrawHit struct {
	FrontImageURL  string   `json:"front_image_url"`
	FrozenFMVMinor uint64   `json:"frozen_fmv_minor"`
	Currency       string   `json:"currency"`
	VaultItemID    idgen.ID `json:"vault_item_id"`
	ItemNo         string   `json:"item_no"`
	DrawNonce      uint64   `json:"draw_nonce"`
	TicketNo       int64    `json:"ticket_no"`
	TierCode       string   `json:"tier_code"`
	SKUID          idgen.ID `json:"sku_id"`
	SKUCode        string   `json:"sku_code"`
	SKUName        string   `json:"sku_name"`
}

// DrawFairnessDTO is returned by GET /api/v1/draws/{draw_id}/fairness for offline WebCrypto verification.
type DrawFairnessDTO struct {
	DrawID          idgen.ID           `json:"draw_id"`
	OrderNo         string             `json:"order_no"`
	PackID          idgen.ID           `json:"pack_id"`
	PackCode        string             `json:"pack_code"`
	PackDisplayName string             `json:"pack_display_name"`
	AlgoID          string             `json:"algo_id"`
	SeedID          idgen.ID           `json:"fairness_seed_id"`
	SeedStatus      SeedStatus         `json:"seed_status"`
	ServerSeedHash  string             `json:"server_seed_hash"`
	ServerSeedPlain string             `json:"server_seed_plain,omitempty"`
	ClientSeed      string             `json:"client_seed"`
	NonceStart      uint64             `json:"nonce_start"`
	Quantity        uint8              `json:"quantity"`
	PoolVersionID   idgen.ID           `json:"pool_version_id"`
	PoolVersionNo   uint32             `json:"pool_version_no"`
	PoolHash        string             `json:"pool_hash"`
	TotalWeight     int64              `json:"total_weight"`
	PoolItems       []FairnessPoolItem `json:"pool_items"`
	Hits            []FairnessDrawHit  `json:"hits"`
	CreatedAt       time.Time          `json:"created_at"`
}

// ExecuteDrawInput carries authenticated player context and request fields into Service.DrawPack.
type ExecuteDrawInput struct {
	UserID                 idgen.ID
	UserPublicUID          string
	SiteCode               string
	PackID                 idgen.ID
	ExpectedPoolVersion    uint32
	ExpectedUnitPriceMinor uint64
	Quantity               uint8
	IdempotencyKey         string
}

// StockOutTarget captures a depleted (warehouse_id, sku_id) discovered inside a rolled-back draw tx
// so the caller can immediately hard-stop all active pools using it in an independent short tx (T0-4).
type StockOutTarget struct {
	WarehouseID  idgen.ID
	SKUID        idgen.ID
	SupplySource string
	Reason       string
}

type MediaURLResolver interface {
	ResolvePublicURL(storageKey string) string
}

type SKUInfoMap map[idgen.ID]catalog.SKU
