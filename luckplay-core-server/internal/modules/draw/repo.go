package draw

import (
	"context"
	"time"

	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

// PoolPreload holds immutable pool version items and static SKU definitions preloaded outside the write tx.
type PoolPreload struct {
	PackID            idgen.ID
	PoolVersionID     idgen.ID
	PoolVersionNo     uint32
	PackMode          packstudio.PackMode
	PoolHash          string
	TotalWeight       int64
	Items             []packstudio.PoolVersionItem
	SKUs              map[idgen.ID]catalog.SKU
	Site              siteconfig.Site
	MarginPolicy      siteconfig.PackMarginPolicyConfig
	FXRate            *fxrates.RateVersion
}

type StoredDrawBundle struct {
	Order        DrawOrder
	Items        []vaultdisp.VaultItem
	WalletMinor  int64
	Currency     string
	DisplaySym   string
	DisplayDec   uint8
	Replayed     bool
}

type FairnessQueryData struct {
	Order      DrawOrder
	Seed       FairnessSeed
	PoolItems  []packstudio.PoolVersionItem
	SKUNames   map[idgen.ID]struct{ Code, Name string }
	VaultItems []vaultdisp.VaultItem
	TotalWeight int64
}

type ExecuteDrawTxParams struct {
	Input              ExecuteDrawInput
	Preload            PoolPreload
	OrderID            idgen.ID
	OrderNo            string
	ItemIDs            []idgen.ID
	ItemNos            []string
	FeedIDs            []idgen.ID
	WalletLotIDs       []idgen.ID
	OutboxID           idgen.ID
	AlertID            idgen.ID
	NewSeedID          idgen.ID
	NewSeedCipher      []byte
	NewSeedHash        string
	NewClientSeed      string
	SeedCipher         *SeedCipher
	NowUTC             time.Time
}

type Repository interface {
	// Seeds management
	GetOrInitActiveAndHistorySeeds(ctx context.Context, userID idgen.ID, siteCode, actor string, newSeedID idgen.ID, cipher []byte, hash, defaultClientSeed string, nowUTC time.Time) (active FairnessSeed, history []FairnessSeed, err error)
	UpdateClientSeed(ctx context.Context, userID idgen.ID, clientSeed, actor string, nowUTC time.Time) (FairnessSeed, error)
	RotateSeed(ctx context.Context, userID idgen.ID, siteCode, actor string, cipher *SeedCipher, newSeedID idgen.ID, newCipher []byte, newHash, defaultClientSeed string, nowUTC time.Time) (revealed FairnessSeed, active FairnessSeed, err error)

	// Draw execution & idempotency
	FindOrderByIdempotencyKey(ctx context.Context, userID idgen.ID, idempotencyKey string) (StoredDrawBundle, bool, error)
	PreloadPoolForDraw(ctx context.Context, packID idgen.ID, versionNo uint32, siteCode string, expectedUnitPriceMinor uint64, nowUTC time.Time) (PoolPreload, error)
	ExecuteDrawTx(ctx context.Context, p ExecuteDrawTxParams) (StoredDrawBundle, *StockOutTarget, error)
	HaltPoolsForDepletedSKU(ctx context.Context, target StockOutTarget, siteCode string, alertID idgen.ID, actor string, nowUTC time.Time) error

	// Fairness verification lookup
	GetDrawFairnessData(ctx context.Context, userID, drawID idgen.ID) (FairnessQueryData, error)
}
