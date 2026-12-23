package vault

import (
	"context"
	"time"

	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

type SellbackTxParams struct {
	Input            ExecuteSellbackInput
	SortedItemIDs    []idgen.ID
	OrderID          idgen.ID
	OrderNo          string
	OrderItemIDs     []idgen.ID
	WalletLotIDs     [3]idgen.ID
	OutboxEventID    idgen.ID
	SiteMeta         SiteDisplayMeta
	FXRate           *FXSnapshot
	NowUTC           time.Time
}

type SellbackTxResult struct {
	Order                 SellbackOrder
	ItemIDs               []idgen.ID
	PlayableBalanceMinor  int64
	ReleasedPhysicalCount int
	ReleasedPreorderCount int
	ExpiredNoReleaseCount int
}

type Repository interface {
	LoadSiteDisplayMeta(ctx context.Context, siteCode string) (SiteDisplayMeta, error)
	LoadEffectiveFX(ctx context.Context, siteCode string, nowUTC time.Time) (*FXSnapshot, error)

	ListVaultItems(ctx context.Context, filter VaultListFilter) ([]vaultdisp.VaultItem, string, bool, error)
	GetVaultKeptSummary(ctx context.Context, siteCode string, userID idgen.ID) (count int64, totalFMV int64, totalCredit int64, err error)

	FindSellbackByIdem(ctx context.Context, userID idgen.ID, idempotencyKey string) (SellbackTxResult, bool, error)
	ExecuteSellbackTx(ctx context.Context, params SellbackTxParams) (SellbackTxResult, error)

	ListSellbackOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]SellbackOrder, string, bool, error)
	GetSellbackOrder(ctx context.Context, siteCode string, userID, orderID idgen.ID) (SellbackOrder, error)
	ListSellbackOrderItems(ctx context.Context, orderID idgen.ID, afterID idgen.ID, limit int) ([]SellbackOrderItem, string, bool, error)

	ListTopupOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]TopupOrderRowDTO, string, bool, error)
	ListPullOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]PullOrderRowDTO, string, bool, error)
}
