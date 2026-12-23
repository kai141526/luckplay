package shipping

import (
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	MaxAddressesPerUser      = 10
	ShippingPayTTLMinutes    = 30
	ProcurementSLAHours      = 72
	DefaultParcelListLimit   = 20
	MaxParcelListLimit       = 50
	EventParcelShipped       = "PARCEL_SHIPPED"
	EventShippingLateRefund  = "SHIPPING_LATE_PAID_REFUND_REQUIRED"
	EventShortageCompensated = "SHORTAGE_COMPENSATED"
)

type ParcelStatus string

const (
	ParcelPendingPayment      ParcelStatus = "PENDING_PAYMENT"
	ParcelAwaitingProcurement ParcelStatus = "AWAITING_PROCUREMENT"
	ParcelUnredeemed          ParcelStatus = "UNREDEEMED"
	ParcelRedeemed            ParcelStatus = "REDEEMED"
	ParcelShipped             ParcelStatus = "SHIPPED"
	ParcelCancelledUnpaid     ParcelStatus = "CANCELLED_UNPAID"
	ParcelCancelledShortage   ParcelStatus = "CANCELLED_SHORTAGE"
)

type ClaimStatus string

const (
	ClaimPending    ClaimStatus = "PENDING"
	ClaimUnredeemed ClaimStatus = "UNREDEEMED"
	ClaimRedeemed   ClaimStatus = "REDEEMED"
	ClaimCancelled  ClaimStatus = "CANCELLED"
)

type ItemSupplyStatus string

const (
	ItemReadyInVault        ItemSupplyStatus = "READY_IN_VAULT"
	ItemPendingProcurement  ItemSupplyStatus = "PENDING_PROCUREMENT"
	ItemProcurementBought   ItemSupplyStatus = "PROCUREMENT_BOUGHT"
	ItemArrivedVerified     ItemSupplyStatus = "ARRIVED_VERIFIED"
	ItemShortageWaitChoice  ItemSupplyStatus = "SHORTAGE_WAIT_CHOICE"
	ItemShortageReplaced    ItemSupplyStatus = "SHORTAGE_REPLACED"
	ItemShortageCancelled   ItemSupplyStatus = "SHORTAGE_CANCELLED"
)

var (
	ErrInvalidInput            = errors.New("shipping: invalid input")
	ErrSiteUnavailable         = errors.New("shipping: site unavailable or disabled")
	ErrWarehouseUnavailable    = errors.New("shipping: warehouse not mapped or disabled for site")
	ErrZoneNotFound            = errors.New("shipping: shipping zone not found")
	ErrZoneVersionConflict     = errors.New("shipping: shipping zone version conflict")
	ErrPostalRangeOverlap      = errors.New("shipping: active postal ranges overlap within site warehouse")
	ErrAddressNotFound         = errors.New("shipping: address not found")
	ErrAddressLimitExceeded    = errors.New("shipping: max 10 addresses per user")
	ErrAccountFrozen           = errors.New("shipping: player account is frozen")
	ErrPhysicalShipPaused      = errors.New("shipping: physical shipping is paused by kill switch")
	ErrVaultItemNotShippable   = errors.New("shipping: one or more vault items are not shippable")
	ErrVaultItemShipExpired    = errors.New("shipping: one or more vault items passed ship deadline")
	ErrVaultItemLockedPromo    = errors.New("shipping: FREE_LOCKED items require first deposit unlock before shipping")
	ErrQuoteDigestMismatch     = errors.New("shipping: shipping quote changed, please review and retry")
	ErrPaymentChannelRequired  = errors.New("shipping: external payment channel_code is required for positive shipping fee")
	ErrPaymentChannelClosed    = errors.New("shipping: shipping payment channel is unavailable or closed")
	ErrFXRateUnavailable       = errors.New("shipping: active fx rate version is not configured")
	ErrIdempotencyKeyRequired   = errors.New("shipping: Idempotency-Key header is required")
	ErrIdempotencyConflict      = errors.New("shipping: idempotency key reused with conflicting payload")
	ErrIdempotencyInProgress    = errors.New("shipping: matching idempotency request is currently in progress")
	ErrParcelNotFound          = errors.New("shipping: shipment parcel not found")
	ErrParcelNotExpired        = errors.New("shipping: parcel payment window has not expired yet")
	ErrProviderUnavailable     = errors.New("shipping: external payment hub unavailable")
	ErrReconcileOnlyFreeze     = errors.New("shipping: site is in RECONCILE_ONLY freeze")
	ErrVaultItemAlreadyInParcel = errors.New("shipping: vault item is already bound to an active parcel")
)

type ShippingZone struct {
	ID                  idgen.ID                     `json:"id"`
	SiteCode            string                       `json:"site_code"`
	WarehouseID         idgen.ID                     `json:"warehouse_id"`
	ZoneCode            string                       `json:"zone_code"`
	ZoneName            string                       `json:"zone_name"`
	ZoneNameI18n        map[string]string            `json:"zone_name_i18n"`
	PostalStart         string                       `json:"postal_start"`
	PostalEnd           string                       `json:"postal_end"`
	BoxSlotCapacity     uint8                        `json:"box_slot_capacity"`
	Currency            string                       `json:"currency"`
	CardBoxFeeMinor     *int64                       `json:"card_box_fee_minor"`
	SealedPieceFeeMinor *int64                       `json:"sealed_piece_fee_minor"`
	InsuranceRateBps    uint32                       `json:"insurance_rate_bps"`
	InsuranceMinMinor   int64                        `json:"insurance_min_minor"`
	GatewayFeeConfig    *calculator.GatewayFeeConfig `json:"gateway_fee_config,omitempty"`
	Version             uint64                       `json:"version"`
	IsActive            bool                         `json:"is_active"`
	UpdatedAt           time.Time                    `json:"updated_at"`
}

func (z ShippingZone) ToCalcRule() calculator.ZoneRule {
	return calculator.ZoneRule{
		ID:                  z.ID,
		SiteCode:            z.SiteCode,
		WarehouseID:         z.WarehouseID,
		ZoneCode:            z.ZoneCode,
		ZoneName:            z.ZoneName,
		PostalStart:         z.PostalStart,
		PostalEnd:           z.PostalEnd,
		BoxSlotCapacity:     z.BoxSlotCapacity,
		Currency:            z.Currency,
		CardBoxFeeMinor:     z.CardBoxFeeMinor,
		SealedPieceFeeMinor: z.SealedPieceFeeMinor,
		InsuranceRateBps:    z.InsuranceRateBps,
		InsuranceMinMinor:   z.InsuranceMinMinor,
		GatewayFeeConfig:    z.GatewayFeeConfig,
		Version:             z.Version,
		IsActive:            z.IsActive,
	}
}

type ZoneSaveItem struct {
	ID                  idgen.ID                     `json:"id,omitempty"`
	ZoneCode            string                       `json:"zone_code"`
	ZoneName            string                       `json:"zone_name"`
	ZoneNameI18n        map[string]string            `json:"zone_name_i18n"`
	PostalStart         string                       `json:"postal_start"`
	PostalEnd           string                       `json:"postal_end"`
	BoxSlotCapacity     uint8                        `json:"box_slot_capacity"`
	CardBoxFeeMinor     *int64                       `json:"card_box_fee_minor"`
	SealedPieceFeeMinor *int64                       `json:"sealed_piece_fee_minor"`
	InsuranceRateBps    uint32                       `json:"insurance_rate_bps"`
	InsuranceMinMinor   int64                        `json:"insurance_min_minor"`
	GatewayFeeConfig    *calculator.GatewayFeeConfig `json:"gateway_fee_config,omitempty"`
	ExpectedVersion     uint64                       `json:"expected_version,omitempty"`
	IsActive            bool                         `json:"is_active"`
	Delete              bool                         `json:"delete,omitempty"`
}

type SaveZonesRequest struct {
	WarehouseID idgen.ID       `json:"warehouse_id"`
	Zones       []ZoneSaveItem `json:"zones"`
}

type MatchTestRequest struct {
	WarehouseID idgen.ID `json:"warehouse_id"`
	PostalCode  string   `json:"postal_code"`
	SlotUnits   uint8    `json:"slot_units"`
	PieceUnits  uint8    `json:"piece_units"`
	FMVMinor    int64    `json:"fmv_minor"`
}

type MatchTestResponse struct {
	Matched             bool         `json:"matched"`
	Reason              string       `json:"reason,omitempty"`
	Message             string       `json:"message,omitempty"`
	Zone                *ShippingZone `json:"zone,omitempty"`
	BoxCount            int64        `json:"box_count"`
	PieceCount          int64        `json:"piece_count"`
	BoxFeeMinor         int64        `json:"box_fee_minor"`
	PieceFeeMinor       int64        `json:"piece_fee_minor"`
	InsuranceFeeMinor   int64        `json:"insurance_fee_minor"`
	GatewayFeeMinor     int64        `json:"gateway_fee_minor"`
	PayableFeeMinor     int64        `json:"payable_fee_minor"`
}

// AddressPayload is encrypted inside bd_user_addresses.cipher_blob (never stored plaintext in DB).
type AddressPayload struct {
	RecipientName string `json:"recipient_name"`
	Phone         string `json:"phone"`
	AddressLine1  string `json:"address_line1"`
	AddressLine2  string `json:"address_line2,omitempty"`
	City          string `json:"city"`
	StateProvince string `json:"state_province"`
	CountryCode   string `json:"country_code"`
}

type PlayerAddress struct {
	ID                idgen.ID       `json:"id"`
	SiteCode          string         `json:"site_code"`
	PostalCode        string         `json:"postal_code"`
	Label             string         `json:"label"`
	IsDefault         bool           `json:"is_default"`
	ShippingSupported bool           `json:"shipping_supported"`
	Payload           AddressPayload `json:"payload"`
	UpdatedAt         time.Time      `json:"updated_at"`
}

type UpsertAddressInput struct {
	SiteCode   string         `json:"site_code,omitempty"`
	PostalCode string         `json:"postal_code"`
	Label      string         `json:"label"`
	IsDefault  bool           `json:"is_default"`
	Payload    AddressPayload `json:"payload"`
}

type PreviewItem struct {
	VaultItemID   idgen.ID `json:"vault_item_id"`
	SKUName       string   `json:"sku_name"`
	SKUType       string   `json:"sku_type"`
	FrontImageURL string   `json:"front_image_url"`
	SupplyStatus  string   `json:"supply_status"`
}

type ParcelSummary struct {
	ID                      idgen.ID      `json:"id"`
	ParcelRef               string        `json:"parcel_ref"`
	SiteCode                string        `json:"site_code"`
	UserID                  idgen.ID      `json:"user_id"`
	WarehouseID             idgen.ID      `json:"warehouse_id"`
	PostalCode              string        `json:"postal_code"`
	ZoneCode                string        `json:"zone_code"`
	ZoneVersion             uint64        `json:"zone_version"`
	ItemCount               int           `json:"item_count"`
	SlotUnitsTotal          int           `json:"slot_units_total"`
	BoxCount                int           `json:"box_count"`
	PieceCount              int           `json:"piece_count"`
	Currency                string        `json:"currency"`
	BoxFeeMinor             int64         `json:"box_fee_minor"`
	PieceFeeMinor           int64         `json:"piece_fee_minor"`
	InsuranceRateBps        uint32        `json:"insurance_rate_bps"`
	InsuranceMinMinor       int64         `json:"insurance_min_minor"`
	InsuranceFeeMinor       int64         `json:"insurance_fee_minor"`
	VoucherDiscountMinor    int64         `json:"voucher_discount_minor"`
	GatewayFeeMinor         int64         `json:"gateway_fee_minor"`
	PayableFeeMinor         int64         `json:"payable_fee_minor"`
	RefundedFreightMinor    int64         `json:"refunded_freight_minor"`
	RefundedInsuranceMinor  int64         `json:"refunded_insurance_minor"`
	PaymentKind             string        `json:"payment_kind"`
	ShippingChannelCode     string        `json:"shipping_channel_code,omitempty"`
	PaymentAttemptID        *idgen.ID     `json:"payment_attempt_id,omitempty"`
	PaymentAttemptNo        string        `json:"payment_attempt_no,omitempty"`
	CashierURL              string        `json:"cashier_url,omitempty"`
	PayExpiresAt            *time.Time    `json:"pay_expires_at,omitempty"`
	ClaimTokenHint          string        `json:"claim_token_hint"`
	ClaimStatus             ClaimStatus   `json:"claim_status"`
	PreviewItems            []PreviewItem `json:"preview_items"`
	TrackingNo              string        `json:"tracking_no,omitempty"`
	CarrierCode             string        `json:"carrier_code,omitempty"`
	ActualCarrierCostMinor  int64         `json:"actual_carrier_cost_minor,omitempty"`
	CarrierCostCurrency     string        `json:"carrier_cost_currency,omitempty"`
	ShippedAt               *time.Time    `json:"shipped_at,omitempty"`
	Status                  ParcelStatus  `json:"status"`
	HasPendingShortage      bool          `json:"has_pending_shortage"`
	CreatedAt               time.Time     `json:"created_at"`
	UpdatedAt               time.Time     `json:"updated_at"`
}

type ParcelItemDetail struct {
	ID                      idgen.ID         `json:"id"`
	ParcelID                idgen.ID         `json:"parcel_id"`
	VaultItemID             idgen.ID         `json:"vault_item_id"`
	ItemActive              bool             `json:"item_active"`
	SupplySource            string           `json:"supply_source"`
	SupplyStatus            ItemSupplyStatus `json:"supply_status"`
	AllocatedInsuranceMinor int64            `json:"allocated_insurance_minor"`
	SKUID                   idgen.ID         `json:"sku_id"`
	SKUCode                 string           `json:"sku_code"`
	SKUName                 string           `json:"sku_name"`
	SKUType                 string           `json:"sku_type"`
	ShippingBillingMode     string           `json:"shipping_billing_mode"`
	SlotUnits               uint8            `json:"slot_units"`
	PieceUnits              uint8            `json:"piece_units"`
	Currency                string           `json:"currency"`
	FrozenFMVMinor          int64            `json:"frozen_fmv_minor"`
	FrontImageURL           string           `json:"front_image_url"`
	ItemSnapshotJSON        json.RawMessage  `json:"item_snapshot_json"`
}

type QuoteRequest struct {
	VaultItemIDs []idgen.ID `json:"vault_item_ids"`
	AddressID    idgen.ID   `json:"address_id"`
	VoucherID    *idgen.ID  `json:"voucher_id,omitempty"`
}

type CreateParcelRequest struct {
	VaultItemIDs        []idgen.ID `json:"vault_item_ids"`
	AddressID           idgen.ID   `json:"address_id"`
	VoucherID           *idgen.ID  `json:"voucher_id,omitempty"`
	ExpectedQuoteDigest string     `json:"expected_quote_digest"`
	ChannelCode         string     `json:"channel_code,omitempty"`
	ZeroFeeConfirmed    bool       `json:"zero_fee_confirmed,omitempty"`
}

type CreateParcelResponse struct {
	Parcel     ParcelSummary `json:"parcel"`
	CashierURL string        `json:"cashier_url,omitempty"`
	AttemptNo  string        `json:"attempt_no,omitempty"`
}

type ParcelListResult struct {
	Items      []ParcelSummary `json:"items"`
	NextCursor string          `json:"next_cursor,omitempty"`
	HasMore    bool            `json:"has_more"`
}
