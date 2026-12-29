package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/adminnotif"
	"luckplay-core-server/internal/modules/antiabuse"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/cashout"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/cms"
	"luckplay-core-server/internal/modules/draw"
	"luckplay-core-server/internal/modules/eventadmin"
	"luckplay-core-server/internal/modules/fulfillment"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/jobops"
	"luckplay-core-server/internal/modules/lobbyfeed"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/modules/oraclehub"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/modules/playernotif"
	"luckplay-core-server/internal/modules/profile"
	"luckplay-core-server/internal/modules/referral"
	"luckplay-core-server/internal/modules/reporting"
	"luckplay-core-server/internal/modules/shipping"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vault"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
	"luckplay-core-server/internal/platform/signing"
)

type ServerConfig struct {
	PublicAddr         string
	AdminAddr          string
	Env                string
	Role               string // all | api | worker (Architecture §5.9)
	AllowDevDualCoSign bool
	SecureCookie       bool
	DefaultSite        string

	// Zone 2 -> Zone 3/4 one-way S2S targets (:18712, :8444) & auth controls (§5.10)
	HubInternalBaseURL         string
	HubLogisticsBaseURL        string
	BlindX25519PubHex          string
	S2SKeyID                   string
	S2SSecret                  string
	PIIHMACKey                 string
	SessionKeyEncKey           string
	CaptchaRequired            bool
	AllowedOrigins             []string
	RiskIPFallbackKey          string
	NATSURL                    string
	MediaStorageDir            string
	PublicMediaBaseURL         string
	AdminBaseURL               string
	EventBusWorkers            int
	EventBusPollInterval       time.Duration
	RequirePackUnpublishCoSign bool
	OverloadPublicMaxInFlight  int64
	OverloadAdminMaxInFlight   int64
	OverloadDBPoolTripPct      int
	OverloadMemSoftLimitMB     int
	OverloadIPRatePerSec       float64
	OverloadIPBurst            float64

	RedisClient *redis.Client
	Clock       httpx.ClockFunc
}

type AppDeps struct {
	IDGen          *idgen.Generator
	AdminAuth      *adminauth.Service
	SiteConfig     *siteconfig.Service
	FXRates        *fxrates.Service
	PlayerAuth     *auth.Service
	Cashier        *cashier.Service
	Catalog        *catalog.Service
	Warehouse      *warehouse.Service
	PackStudio     *packstudio.Service
	VaultDisp      *vaultdisp.Service
	Draw           *draw.Service
	Vault          *vault.Service
	LobbyFeed      *lobbyfeed.Service
	Cashout        *cashout.Service
	Shipping       *shipping.Service
	Fulfillment    *fulfillment.Service
	EventBus       *eventbus.Bus
	EventAdmin     *eventadmin.Service
	Reporting      *reporting.Service
	Marketing      *marketing.Service
	Referral       *referral.Service
	CMS            *cms.Service
	Profile        *profile.Service
	OracleHub      *oraclehub.Service
	JobOps         *jobops.Service
	AdminNotif     *adminnotif.Service
	PlayerNotif    *playernotif.Service
	AntiAbuse      *antiabuse.Service
	Nonces         signing.NonceStore
	PublicOverload *httpx.OverloadGuard
	AdminOverload  *httpx.OverloadGuard
}

type warehouseSupplyLookupAdapter struct {
	whRepo warehouse.Repository
}

func (a warehouseSupplyLookupAdapter) LookupSKUSupplyBatch(ctx context.Context, siteCode string, warehouseID idgen.ID, skuIDs []idgen.ID) (map[idgen.ID]catalog.SKUSupplySnapshot, error) {
	out := make(map[idgen.ID]catalog.SKUSupplySnapshot, len(skuIDs))
	if a.whRepo == nil || len(skuIDs) == 0 {
		return out, nil
	}
	targetWH := warehouseID
	if targetWH != 0 {
		wh, err := a.whRepo.GetWarehouse(ctx, targetWH)
		if err != nil {
			return nil, adminauth.ErrSiteForbidden
		}
		if !wh.IsEnabled {
			return nil, adminauth.ErrSiteForbidden
		}
		mapped := false
		for _, sw := range wh.MappedSites {
			if sw.SiteCode == siteCode && sw.IsEnabled {
				mapped = true
				break
			}
		}
		if !mapped {
			return nil, adminauth.ErrSiteForbidden
		}
	} else if siteCode != "" {
		whs, err := a.whRepo.ListWarehouses(ctx, siteCode)
		if err != nil {
			return nil, err
		}
		for _, w := range whs {
			if !w.IsEnabled {
				continue
			}
			for _, sw := range w.MappedSites {
				if sw.SiteCode == siteCode && sw.IsEnabled {
					if sw.IsDefault || targetWH == 0 {
						targetWH = w.ID
					}
				}
			}
		}
	}
	if targetWH == 0 {
		return out, nil
	}
	summaries, err := a.whRepo.ListInventorySummariesBySKUs(ctx, targetWH, skuIDs)
	if err != nil {
		return nil, err
	}
	for _, sum := range summaries {
		var src string
		var avail int64
		if sum.State.SelectedSource != nil {
			src = string(*sum.State.SelectedSource)
			switch *sum.State.SelectedSource {
			case warehouse.SupplySourceInVault:
				avail = sum.Ledger.PoolAllocatedAvailable
			case warehouse.SupplySourcePreorderQuota:
				for _, q := range sum.Quotas {
					if q.SupplyRevision == sum.State.ActiveQuotaRevision {
						avail = q.ComputeAvailable()
						break
					}
				}
			}
		}
		out[sum.SKUID] = catalog.SKUSupplySnapshot{
			SelectedSource: src,
			AvailableQty:   avail,
			Ready:          sum.PoolPublishReady,
			BlockReason:    sum.PoolPublishBlockReason,
		}
	}
	return out, nil
}

type cashierConfigAdapter struct {
	sites *siteconfig.Service
	fx    *fxrates.Service
}

func (a cashierConfigAdapter) GetActiveSite(ctx context.Context, siteCode string) (cashier.SiteContext, error) {
	boot, err := a.sites.GetPublicBootstrap(ctx, siteCode)
	if err != nil {
		return cashier.SiteContext{}, cashier.ErrSiteUnavailable
	}
	return cashier.SiteContext{
		SiteCode:        boot.SiteCode,
		Currency:        boot.Currency,
		DisplaySymbol:   boot.DisplaySymbol,
		DisplayDecimals: boot.DisplayDecimals,
		IANATimezone:    boot.IANATimezone,
	}, nil
}

func (a cashierConfigAdapter) GetActiveTopupPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.TopupPolicyConfig, bool, error) {
	pol, ok, err := a.sites.GetEffectivePolicy(ctx, siteCode, siteconfig.PurposeTopup, nowUTC)
	if err != nil || !ok {
		return cashier.TopupPolicyConfig{}, false, err
	}
	var cfg cashier.TopupPolicyConfig
	if err := json.Unmarshal(pol.ConfigJSON, &cfg); err != nil {
		return cashier.TopupPolicyConfig{}, false, nil
	}
	return cfg, true, nil
}

func (a cashierConfigAdapter) GetActiveFirstDepositPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.FirstDepositPolicyConfig, bool, error) {
	pol, ok, err := a.sites.GetEffectivePolicy(ctx, siteCode, siteconfig.PurposeFirstDeposit, nowUTC)
	if err != nil || !ok {
		return cashier.FirstDepositPolicyConfig{}, false, err
	}
	var cfg cashier.FirstDepositPolicyConfig
	if err := json.Unmarshal(pol.ConfigJSON, &cfg); err != nil {
		return cashier.FirstDepositPolicyConfig{}, false, nil
	}
	return cfg, true, nil
}

func (a cashierConfigAdapter) GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.FXSnapshot, bool, error) {
	rate, ok, err := a.fx.GetEffectiveRate(ctx, siteCode, nowUTC)
	if err != nil || !ok {
		return cashier.FXSnapshot{}, false, err
	}
	return cashier.FXSnapshot{
		ID:            rate.ID,
		Version:       rate.Version,
		BuyRateMicro:  rate.BuyRateMicro,
		SellRateMicro: rate.SellRateMicro,
	}, true, nil
}

type cashoutConfigAdapter struct {
	sites *siteconfig.Service
	fx    *fxrates.Service
}

func (a cashoutConfigAdapter) GetActiveSite(ctx context.Context, siteCode string) (cashout.SiteContext, error) {
	boot, err := a.sites.GetPublicBootstrap(ctx, siteCode)
	if err != nil {
		return cashout.SiteContext{}, cashout.ErrSiteUnavailable
	}
	return cashout.SiteContext{
		SiteCode:        boot.SiteCode,
		Currency:        boot.Currency,
		DisplaySymbol:   boot.DisplaySymbol,
		DisplayDecimals: boot.DisplayDecimals,
		IANATimezone:    boot.IANATimezone,
	}, nil
}

func (a cashoutConfigAdapter) GetActiveCashoutPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (siteconfig.CashoutPolicyConfig, uint64, bool, error) {
	pol, ok, err := a.sites.GetEffectivePolicy(ctx, siteCode, siteconfig.PurposeCashout, nowUTC)
	if err != nil || !ok {
		return siteconfig.CashoutPolicyConfig{}, 0, false, err
	}
	parsed, err := siteconfig.ParseAndValidateCashoutPolicy(pol.ConfigJSON)
	if err != nil {
		return siteconfig.CashoutPolicyConfig{}, 0, false, nil
	}
	return parsed, pol.Version, true, nil
}

func (a cashoutConfigAdapter) GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (cashout.FXSnapshot, bool, error) {
	rate, ok, err := a.fx.GetEffectiveRate(ctx, siteCode, nowUTC)
	if err != nil || !ok {
		return cashout.FXSnapshot{}, false, err
	}
	return cashout.FXSnapshot{
		ID:                   rate.ID,
		Version:              rate.Version,
		BuyRateMicro:         rate.BuyRateMicro,
		SellRateMicro:        rate.SellRateMicro,
		FiatPayoutFeeMinor:   rate.FiatPayoutFeeMinor,
		USDTTRC20FeeMicroUSD: rate.USDTTRC20FeeMicroUSD,
		USDTBEP20FeeMicroUSD: rate.USDTBEP20FeeMicroUSD,
	}, true, nil
}

type shippingConfigAdapter struct {
	sites *siteconfig.Service
	fx    *fxrates.Service
}

func (a shippingConfigAdapter) GetActiveSite(ctx context.Context, siteCode string) (shipping.SiteContext, error) {
	boot, err := a.sites.GetPublicBootstrap(ctx, siteCode)
	if err != nil {
		return shipping.SiteContext{}, shipping.ErrSiteUnavailable
	}
	return shipping.SiteContext{
		SiteCode:        boot.SiteCode,
		Currency:        boot.Currency,
		DisplaySymbol:   boot.DisplaySymbol,
		DisplayDecimals: boot.DisplayDecimals,
		IANATimezone:    boot.IANATimezone,
	}, nil
}

func (a shippingConfigAdapter) GetActiveTopupPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.TopupPolicyConfig, bool, error) {
	pol, ok, err := a.sites.GetEffectivePolicy(ctx, siteCode, siteconfig.PurposeTopup, nowUTC)
	if err != nil || !ok {
		return cashier.TopupPolicyConfig{}, false, err
	}
	var cfg cashier.TopupPolicyConfig
	if err := json.Unmarshal(pol.ConfigJSON, &cfg); err != nil {
		return cashier.TopupPolicyConfig{}, false, nil
	}
	return cfg, true, nil
}

func (a shippingConfigAdapter) GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.FXSnapshot, bool, error) {
	rate, ok, err := a.fx.GetEffectiveRate(ctx, siteCode, nowUTC)
	if err != nil || !ok {
		return cashier.FXSnapshot{}, false, err
	}
	return cashier.FXSnapshot{
		ID:            rate.ID,
		Version:       rate.Version,
		BuyRateMicro:  rate.BuyRateMicro,
		SellRateMicro: rate.SellRateMicro,
	}, true, nil
}

type siteLookupAdapter struct {
	svc *siteconfig.Service
}

func (a siteLookupAdapter) GetActiveSite(ctx context.Context, siteCode string) (auth.SiteInfo, error) {
	boot, err := a.svc.GetPublicBootstrap(ctx, siteCode)
	if err != nil {
		return auth.SiteInfo{}, auth.ErrSiteUnavailable
	}
	return auth.SiteInfo{
		SiteCode:        boot.SiteCode,
		DefaultCurrency: boot.Currency,
		IANATimezone:    boot.IANATimezone,
	}, nil
}

func NewAppDeps(dbConn *sql.DB, cfg ServerConfig) (*AppDeps, error) {
	gen, err := idgen.NewGeneratorFromEnv()
	if err != nil {
		return nil, err
	}
	clock := cfg.Clock
	if clock == nil {
		clock = defaultClock
	}

	var authRepo adminauth.Repository
	var siteRepo siteconfig.Repository
	var fxRepo fxrates.Repository
	var playerRepo auth.Repository
	var cashierRepo cashier.Repository
	var catalogRepo catalog.Repository
	var warehouseRepo warehouse.Repository
	var packRepo packstudio.Repository
	var mysqlPackRepo *packstudio.MySQLRepository
	vaultDispSvc := vaultdisp.NewService()
	var drawRepo draw.Repository
	var vaultRepo vault.Repository
	var lobbyRepo lobbyfeed.Repository
	var cashoutRepo cashout.Repository
	if dbConn != nil {
		authRepo = adminauth.NewMySQLRepository(dbConn)
		siteRepo = siteconfig.NewMySQLRepository(dbConn)
		fxRepo = fxrates.NewMySQLRepository(dbConn, cfg.AllowDevDualCoSign)
		playerRepo = auth.NewMySQLRepository(dbConn)
		mysqlCashier := cashier.NewMySQLRepository(dbConn)
		mysqlCashier.SetVaultUnlockHook(func(ctx context.Context, tx *sql.Tx, userID idgen.ID, actor string, nowUTC time.Time) (int64, error) {
			res, err := vaultDispSvc.UnlockUserFreeLockedItems(ctx, tx, userID, actor, nowUTC)
			if err != nil {
				return 0, err
			}
			return res.ShiftedCeilingMicroUSD, nil
		})
		cashierRepo = mysqlCashier
		catalogRepo = catalog.NewMySQLRepository(dbConn)
		warehouseRepo = warehouse.NewMySQLRepository(dbConn)
		mysqlPackRepo = packstudio.NewMySQLRepository(dbConn)
		packRepo = mysqlPackRepo
		drawRepo = draw.NewMySQLRepository(dbConn)
		vaultRepo = vault.NewMySQLRepository(dbConn, vaultDispSvc)
		lobbyRepo = lobbyfeed.NewMySQLRepository(dbConn)
		cashoutRepo = cashout.NewMySQLRepository(dbConn, vaultDispSvc)
	} else {
		memAuth := adminauth.NewMemoryRepository()
		authRepo = memAuth
		siteRepo = siteconfig.NewMemoryRepository()
		fxRepo = fxrates.NewMemoryRepository(memAuth, cfg.AllowDevDualCoSign)
		playerRepo = auth.NewMemoryRepository()
		cashierRepo = cashier.NewMemoryRepository()
		catalogRepo = catalog.NewMemoryRepository()
		warehouseRepo = warehouse.NewMemoryRepository(catalogRepo)
		packRepo = packstudio.NewMemoryRepository(catalogRepo, warehouseRepo, siteRepo, fxRepo)
	}

	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{
		AllowDevDualCoSign: cfg.AllowDevDualCoSign,
		Clock:              clock,
	})
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
	siteSvc.SetPhoneRedis(cfg.RedisClient)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, adminSvc, gen, clock)

	var nonceStore signing.NonceStore
	var otpStore auth.OTPStore
	var rateLimiter auth.RateLimiter
	if cfg.RedisClient != nil {
		nonceStore = signing.NewRedisNonceStore(cfg.RedisClient, "lp:core:nonce:")
		otpStore = auth.NewRedisOTPStore(cfg.RedisClient, "lp:auth:otp:")
		rateLimiter = auth.NewRedisRateLimiter(cfg.RedisClient, auth.DefaultOTPRateLimitPolicy(), "lp:auth:rl:")
	} else {
		nonceStore = signing.NewMemoryNonceStore(clock)
		otpStore = auth.NewMemoryOTPStore(clock)
		rateLimiter = auth.NewMemoryRateLimiter(auth.DefaultOTPRateLimitPolicy(), clock)
	}

	hubURL := strings.TrimSpace(cfg.HubInternalBaseURL)
	if hubURL == "" {
		hubURL = "http://127.0.0.1:18712"
	}
	s2sKeyID := strings.TrimSpace(cfg.S2SKeyID)
	if s2sKeyID == "" {
		s2sKeyID = "hub-local-v1"
	}
	s2sSecret := cfg.S2SSecret
	if s2sSecret == "" {
		s2sSecret = "local-dev-s2s-hmac-secret-32bytes-minimum"
	}
	isDevEnv := strings.EqualFold(cfg.Env, "local") || strings.EqualFold(cfg.Env, "dev") || strings.EqualFold(cfg.Env, "test") || strings.TrimSpace(cfg.Env) == ""
	piiKey := cfg.PIIHMACKey
	if piiKey == "" && isDevEnv {
		piiKey = "local-dev-pii-hmac-secret-32bytes-minimum"
	}
	encKey := cfg.SessionKeyEncKey
	if encKey == "" && isDevEnv {
		encKey = "local-dev-session-aes256-key-32b"
	}

	hubClient := auth.NewHTTPHubClient(hubURL, s2sKeyID, s2sSecret, auth.DefaultHubTimeout, clock)
	playerSvc, err := auth.NewService(playerRepo, siteLookupAdapter{svc: siteSvc}, hubClient, otpStore, rateLimiter, gen, auth.ServiceConfig{
		PIIHMACKey:      []byte(piiKey),
		SignKeyEncKey:   []byte(encKey),
		CaptchaRequired: cfg.CaptchaRequired,
		Clock:           clock,
	})
	if err != nil {
		return nil, err
	}

	payinHub := cashier.NewHTTPPayinHubClient(hubURL, s2sKeyID, s2sSecret, cashier.DefaultHubTimeout, clock)
	cashierSvc := cashier.NewService(cashierRepo, cashierConfigAdapter{sites: siteSvc, fx: fxSvc}, payinHub, gen, clock)

	mediaDir := strings.TrimSpace(cfg.MediaStorageDir)
	if mediaDir == "" {
		mediaDir = "./data/media"
	}
	objStore, err := mediastore.NewLocalFSStore(mediaDir)
	if err != nil {
		return nil, err
	}
	catalogSvc := catalog.NewService(catalogRepo, objStore, siteRepo, gen, adminSvc, cfg.PublicMediaBaseURL, clock)
	catalogSvc.SetSupplyLookup(warehouseSupplyLookupAdapter{whRepo: warehouseRepo})
	if strings.TrimSpace(cfg.HubInternalBaseURL) != "" {
		catalogSvc.SetMediaRedactor(catalog.NewHTTPMediaRedactorClient(hubURL, s2sKeyID, s2sSecret, 10*time.Second, clock))
	}
	warehouseSvc := warehouse.NewService(warehouseRepo, siteRepo, gen, adminSvc, packRepo, clock)
	packSvc := packstudio.NewService(packRepo, catalogRepo, catalogSvc, warehouseRepo, siteRepo, gen, adminSvc, clock)
	packSvc.SetUnpublishCoSign(cfg.RequirePackUnpublishCoSign, cfg.AllowDevDualCoSign)

	var drawSvc *draw.Service
	if drawRepo != nil {
		mac := hmac.New(sha256.New, []byte(encKey))
		_, _ = mac.Write([]byte("luckplay:fairness-seed-aes256-v1"))
		fairnessEncKey := mac.Sum(nil)
		drawSvc, err = draw.NewService(drawRepo, gen, fairnessEncKey, catalogSvc, clock)
		if err != nil {
			return nil, err
		}
	}

	var vaultSvc *vault.Service
	if vaultRepo != nil {
		vaultSvc = vault.NewService(vaultRepo, gen, catalogSvc, clock)
	}

	var lobbySvc *lobbyfeed.Service
	if lobbyRepo != nil {
		var lobbyCache lobbyfeed.Cache
		if cfg.RedisClient != nil {
			lobbyCache = lobbyfeed.NewRedisCache(cfg.RedisClient, "lp:lobby:")
		} else {
			lobbyCache = lobbyfeed.NewMemoryCache(clock)
		}
		lobbySvc = lobbyfeed.NewService(lobbyRepo, catalogSvc, adminSvc, lobbyCache, gen, clock)
		if drawSvc != nil {
			drawSvc.SetOnDrawCommitted(lobbySvc.InvalidateSiteFeedCache)
		}
	}

	var cashoutSvc *cashout.Service
	if cashoutRepo != nil {
		payoutHub := cashout.NewHubS2SClient(hubURL, s2sKeyID, s2sSecret, clock)
		cashoutSvc = cashout.NewService(
			cashoutRepo,
			cashoutConfigAdapter{sites: siteSvc, fx: fxSvc},
			payoutHub,
			adminSvc,
			catalogSvc,
			gen,
			cashout.ServiceConfig{
				PIIHMACKey:         piiKey,
				TokenEncKey:        encKey,
				AllowDevDualCoSign: cfg.AllowDevDualCoSign,
				Clock:              clock,
			},
		)
	}

	var shippingSvc *shipping.Service
	var fulfillmentSvc *fulfillment.Service
	var eventBus *eventbus.Bus
	var eventAdminSvc *eventadmin.Service
	var reportingSvc *reporting.Service
	var marketingSvc *marketing.Service
	var referralSvc *referral.Service
	var cmsSvc *cms.Service
	var profileSvc *profile.Service
	var oracleSvc *oraclehub.Service
	var jobOpsSvc *jobops.Service
	var adminNotifSvc *adminnotif.Service
	var playerNotifSvc *playernotif.Service
	var antiAbuseSvc *antiabuse.Service
	if dbConn != nil {
		// Pass raw configured secrets (no dev fallback in non-dev) so NewCryptoBox fails closed in prod (P0-5)
		cryptoBox, cryptoErr := shipping.NewCryptoBox(cfg.Env, cfg.SessionKeyEncKey, cfg.PIIHMACKey, cfg.BlindX25519PubHex)
		if cryptoErr != nil {
			return nil, cryptoErr
		}
		shipCfg := shippingConfigAdapter{sites: siteSvc, fx: fxSvc}
		shippingSvc = shipping.NewService(dbConn, shipCfg, payinHub, vaultDispSvc, cryptoBox, gen, clock)
		cashierSvc.SetShippingCallbackHandler(shippingSvc.ProcessShippingPaymentCallback)

		logiURL := strings.TrimSpace(cfg.HubLogisticsBaseURL)
		if logiURL == "" {
			logiURL = "http://127.0.0.1:8444"
		}
		logiClient := fulfillment.NewHTTPBlindLogisticsClient(logiURL, s2sKeyID, s2sSecret, fulfillment.DefaultLogisticsTimeout, clock)
		fulfillmentSvc = fulfillment.NewService(dbConn, shipCfg, logiClient, vaultDispSvc, gen, clock)

		marketingSvc = marketing.NewService(dbConn, gen, siteSvc, siteRepo, fxSvc, adminSvc, piiKey, cfg.AllowDevDualCoSign, clock)
		cashierSvc.SetBenefitPort(marketingSvc)
		shippingSvc.SetBenefitPort(marketingSvc)
		fulfillmentSvc.SetBenefitPort(marketingSvc)
		referralSvc = referral.NewService(dbConn, gen, siteRepo, fxSvc, adminSvc, marketingSvc, clock)
		cmsSvc = cms.NewService(dbConn, gen, siteRepo, adminSvc, clock)
		profileSvc = profile.NewService(dbConn, gen, adminSvc, hubClient, otpStore, objStore, cfg.PublicMediaBaseURL, []byte(piiKey), clock)

		busCfg := eventbus.DefaultConfig()
		if cfg.EventBusWorkers > 0 {
			busCfg.WorkerCount = cfg.EventBusWorkers
		}
		if cfg.EventBusPollInterval > 0 {
			busCfg.PollInterval = cfg.EventBusPollInterval
		}
		busCfg.Clock = clock
		eventBus = eventbus.NewBus(dbConn, gen, busCfg)
		reportingSvc = reporting.NewService(dbConn, clock)
		if regErr := reportingSvc.RegisterConsumers(eventBus); regErr != nil {
			return nil, regErr
		}
		eventAdminSvc = eventadmin.NewService(dbConn, eventBus, adminSvc, clock)

		notifHubCli := adminnotif.NewHTTPHubClient(hubURL, s2sKeyID, s2sSecret, adminnotif.DefaultHubTimeout, clock)
		adminNotifSvc = adminnotif.NewService(dbConn, gen, adminSvc, notifHubCli, eventBus, cfg.AdminBaseURL, clock)
		if regErr := adminNotifSvc.RegisterConsumers(eventBus); regErr != nil {
			return nil, regErr
		}

		playerNotifSvc = playernotif.NewService(dbConn, gen, siteRepo, adminSvc, eventBus, cfg.PublicMediaBaseURL, clock)
		if regErr := playerNotifSvc.RegisterConsumers(eventBus); regErr != nil {
			return nil, regErr
		}

		oracleHubCli := oraclehub.NewHTTPHubClient(hubURL, s2sKeyID, s2sSecret, oraclehub.DefaultHubTimeout, clock)
		natsEnabled := strings.TrimSpace(cfg.NATSURL) != ""
		oracleSvc = oraclehub.NewService(dbConn, gen, adminSvc, oracleHubCli, natsEnabled, clock)
		if mysqlPackRepo != nil {
			oracleSvc.SetPackCutover(mysqlPackRepo)
		}
		if adminNotifSvc != nil {
			oracleSvc.SetAlertEmitter(func(ctx context.Context, siteCode, category, severity, refType, refID string, detail map[string]any, actor string) {
				adminNotifSvc.EmitAlertBestEffort(ctx, adminnotif.EmitAlertInput{
					SiteCode:     siteCode,
					TemplateCode: category,
					Category:     category,
					Severity:     severity,
					RefType:      refType,
					RefID:        refID,
					Detail:       detail,
					Actor:        actor,
				})
			})
		}
		jobOpsSvc = jobops.NewService(dbConn, gen, adminSvc, natsEnabled, clock)

		// Bind S8.2 Strategy A nightly cutover & 3-tier safety execution job
		jobOpsSvc.RegisterHandler("oracle_strategy_a_cutover", func(ctx context.Context, triggerSource string, actor string) (map[string]any, error) {
			sum, err := oracleSvc.RunStrategyACutover(ctx, triggerSource, actor)
			stats := map[string]any{
				"mode":                  sum.Mode,
				"deadband_bps":          sum.DeadbandBps,
				"evaluated_skus":        sum.EvaluatedSKUs,
				"crash_alerts":          sum.CrashAlerts,
				"surge_alerts":          sum.SurgeAlerts,
				"skus_disabled":         sum.SKUsDisabled,
				"packs_halted":          sum.PacksHalted,
				"fmv_updated_skus":      sum.FMVUpdatedSKUs,
				"deadband_skipped_skus": sum.DeadbandSkippedSKUs,
				"normal_pending_skus":   sum.NormalPendingSKUs,
				"packs_rebalanced":      sum.PacksRebalanced,
				"packs_unsolvable_held": sum.PacksUnsolvableHeld,
			}
			return stats, err
		})

		// Bind S8.1 5-source oracle fetch jobs (each isolated by source_code)
		for _, pair := range []struct {
			jobCode    string
			sourceCode string
		}{
			{"oracle_fetch_yuyutei", oraclehub.SourceYuyuTei},
			{"oracle_fetch_snkrdunk", oraclehub.SourceSnkrdunk},
			{"oracle_fetch_renaiss", oraclehub.SourceRenaiss},
			{"oracle_fetch_pricecharting", oraclehub.SourcePriceCharting},
			{"oracle_fetch_collectr", oraclehub.SourceCollectr},
		} {
			src := pair.sourceCode
			jobOpsSvc.RegisterHandler(pair.jobCode, func(ctx context.Context, triggerSource string, actor string) (map[string]any, error) {
				b, err := oracleSvc.RunFetchBatch(ctx, oraclehub.RunBatchInput{
					TriggerSource: triggerSource,
					SourceScope:   src,
					Actor:         actor,
				})
				if err != nil {
					return nil, err
				}
				stats := map[string]any{
					"batch_no":            b.BatchNo,
					"status":              b.Status,
					"requested_sku_count": b.RequestedSKUCount,
					"observed_count":      b.ObservedCount,
					"resolved_count":      b.ResolvedCount,
					"failed_sources":      b.FailedSources,
				}
				if b.Status == "FAILED" {
					return stats, fmt.Errorf("oracle batch %s failed: %v", b.BatchNo, b.FailedSources)
				}
				return stats, nil
			})
		}
		// Bind S6.3 reporting hourly incremental backfill job
		jobOpsSvc.RegisterHandler("reporting_hourly_backfill", func(ctx context.Context, _ string, _ string) (map[string]any, error) {
			n, err := reportingSvc.BackfillHistorical(ctx, eventBus)
			if err != nil {
				return nil, err
			}
			return map[string]any{"queued_deliveries": n}, nil
		})

		// Bind S8.6 Anti-Abuse phone gate, disposable email filter, collision & Sybil cluster scanner
		antiAbuseSvc = antiabuse.NewService(dbConn, siteSvc, adminSvc, hubClient, otpStore, gen, []byte(piiKey), adminNotifSvc, clock)
		playerSvc.SetEmailDelivery(antiAbuseSvc)
		profileSvc.SetEmailDelivery(antiAbuseSvc)
		playerSvc.SetEmailChecker(antiAbuseSvc.CheckEmailAllowed)
		playerSvc.SetOnLoginHook(antiAbuseSvc.RecordLoginDevice)
		if mysqlCashoutRepo, ok := cashoutRepo.(*cashout.MySQLRepository); ok {
			mysqlCashoutRepo.SetOnDestCollision(antiAbuseSvc.RecordPayoutDestCollision)
		}
		if marketingSvc != nil {
			marketingSvc.SetPromoGate(antiAbuseSvc.CheckPromoEligible)
		}
		if referralSvc != nil {
			referralSvc.SetPromoGate(antiAbuseSvc.CheckPromoEligible)
		}
		jobOpsSvc.RegisterHandler(antiabuse.JobCodeSybilClusterScan, antiAbuseSvc.RunSybilClusterScan)

		if drawSvc != nil && lobbySvc != nil {
			drawSvc.SetOnDrawCommitted(func(ctx context.Context, siteCode string) {
				lobbySvc.InvalidateSiteFeedCache(ctx, siteCode)
				eventBus.NotifyOutbox()
			})
		}
	}

	pubMax := cfg.OverloadPublicMaxInFlight
	if pubMax <= 0 {
		pubMax = 150
	}
	admMax := cfg.OverloadAdminMaxInFlight
	if admMax <= 0 {
		admMax = 60
	}
	memSoftBytes := uint64(cfg.OverloadMemSoftLimitMB) * 1024 * 1024
	if memSoftBytes == 0 {
		memSoftBytes = 512 * 1024 * 1024
	}
	memTripBytes := (memSoftBytes * 85) / 100
	var dbStats httpx.DBStatsProvider
	if dbConn != nil {
		dbStats = dbConn
	}
	pubOverload := httpx.NewOverloadGuard(httpx.OverloadConfig{
		Name:               "public-9999",
		MaxInFlight:        pubMax,
		DB:                 dbStats,
		DBPoolTripPct:      cfg.OverloadDBPoolTripPct,
		MemSoftLimitBytes:  memSoftBytes,
		MemTripBytes:       memTripBytes,
		IPRatePerSec:       cfg.OverloadIPRatePerSec,
		IPBurst:            cfg.OverloadIPBurst,
		ExemptPathPrefixes: []string{"/healthz"},
		Clock:              clock,
	})
	admOverload := httpx.NewOverloadGuard(httpx.OverloadConfig{
		Name:               "admin-9443",
		MaxInFlight:        admMax,
		DB:                 dbStats,
		DBPoolTripPct:      cfg.OverloadDBPoolTripPct,
		MemSoftLimitBytes:  memSoftBytes,
		MemTripBytes:       memTripBytes,
		ExemptPathPrefixes: []string{"/admin/healthz", "/api/v1/admin/system/overload-status", "/api/v1/admin/auth/me"},
		Clock:              clock,
	})

	return &AppDeps{
		IDGen:          gen,
		AdminAuth:      adminSvc,
		SiteConfig:     siteSvc,
		FXRates:        fxSvc,
		PlayerAuth:     playerSvc,
		Cashier:        cashierSvc,
		Catalog:        catalogSvc,
		Warehouse:      warehouseSvc,
		PackStudio:     packSvc,
		VaultDisp:      vaultDispSvc,
		Draw:           drawSvc,
		Vault:          vaultSvc,
		LobbyFeed:      lobbySvc,
		Cashout:        cashoutSvc,
		Shipping:       shippingSvc,
		Fulfillment:    fulfillmentSvc,
		EventBus:       eventBus,
		EventAdmin:     eventAdminSvc,
		Reporting:      reportingSvc,
		Marketing:      marketingSvc,
		Referral:       referralSvc,
		CMS:            cmsSvc,
		Profile:        profileSvc,
		OracleHub:      oracleSvc,
		JobOps:         jobOpsSvc,
		AdminNotif:     adminNotifSvc,
		PlayerNotif:    playerNotifSvc,
		AntiAbuse:      antiAbuseSvc,
		Nonces:         nonceStore,
		PublicOverload: pubOverload,
		AdminOverload:  admOverload,
	}, nil
}

// NewPublicHandler constructs the Zone 2 public HTTP router (:9999) using the deny-by-default PublicRouter.
// Invariant: NEVER registers any /admin/* routes.
func NewPublicHandler(cfg ServerConfig, deps *AppDeps) http.Handler {
	var playerHTTP *auth.HTTPHandler
	var playerMW func(http.Handler) http.Handler
	if deps != nil && deps.PlayerAuth != nil {
		allowedOrigins := cfg.AllowedOrigins
		if len(allowedOrigins) == 0 && cfg.Env == "local" {
			allowedOrigins = []string{"http://localhost:5173", "http://127.0.0.1:5173", "http://127.0.0.1:8088"}
		}
		var writeGate func(ctx context.Context, p auth.Principal, method, path string) (string, string, bool)
		if deps.AntiAbuse != nil {
			aa := deps.AntiAbuse
			writeGate = func(ctx context.Context, p auth.Principal, method, path string) (string, string, bool) {
				err := aa.EnforcePlayerWriteGate(ctx, p.User.SiteCode, p.User.ID, method, path)
				if err == nil {
					return "", "", false
				}
				switch {
				case errors.Is(err, antiabuse.ErrPhoneVerificationRequired):
					return "PHONE_VERIFICATION_REQUIRED", "please verify your phone number before continuing", true
				case errors.Is(err, antiabuse.ErrPhoneReauthRequired):
					return "PHONE_REAUTH_REQUIRED", "please complete recent phone verification before managing payout accounts", true
				default:
					return "ANTI_ABUSE_CHECK_FAILED", "anti-abuse verification unavailable", true
				}
			}
		}
		playerHTTP = auth.NewHTTPHandler(deps.PlayerAuth, auth.HTTPConfig{
			SecureCookie:   cfg.SecureCookie,
			AllowedOrigins: allowedOrigins,
			Nonces:         deps.Nonces,
			Clock:          cfg.Clock,
			DefaultSite:    cfg.DefaultSite,
			RiskIPFallback: []byte(cfg.RiskIPFallbackKey),
			WriteGate:      writeGate,
		})
		playerMW = playerHTTP.PlayerAuthMiddleware
	}

	pr := httpx.NewPublicRouter(cfg.Clock, playerMW)
	pr.RegisterPublicRoute(http.MethodGet, "/healthz", httpx.AuthAnon, func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]any{
			"service":  "luckplay-core-server",
			"listener": "public",
			"env":      cfg.Env,
			"role":     cfg.Role,
			"status":   "ok",
		})
	})
	if deps != nil && deps.SiteConfig != nil {
		siteconfig.NewHTTPHandler(deps.SiteConfig).RegisterPublicRoutes(pr)
	}
	if playerHTTP != nil {
		playerHTTP.RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Cashier != nil {
		cashier.NewHTTPHandler(deps.Cashier, deps.AdminAuth).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Catalog != nil {
		catalog.NewHTTPHandler(deps.Catalog).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.PackStudio != nil {
		packstudio.NewHTTPHandler(deps.PackStudio, cfg.DefaultSite).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Draw != nil {
		draw.NewHTTPHandler(deps.Draw).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Vault != nil {
		vault.NewHTTPHandler(deps.Vault).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.LobbyFeed != nil {
		lobbyfeed.NewHTTPHandler(deps.LobbyFeed, cfg.DefaultSite).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Cashout != nil {
		cashout.NewHTTPHandler(deps.Cashout).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Shipping != nil {
		shipping.NewHandler(deps.Shipping).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Fulfillment != nil {
		fulfillment.NewHandler(deps.Fulfillment).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Marketing != nil {
		marketing.NewHandler(deps.Marketing).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Referral != nil {
		referral.NewHandler(deps.Referral).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.CMS != nil {
		cms.NewHandler(deps.CMS).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.Profile != nil {
		profile.NewHandler(deps.Profile).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.PlayerNotif != nil {
		playernotif.NewHandler(deps.PlayerNotif, cfg.DefaultSite).RegisterPublicRoutes(pr)
	}
	if deps != nil && deps.AntiAbuse != nil {
		antiabuse.NewHTTPHandler(deps.AntiAbuse, deps.SiteConfig, cfg.DefaultSite).RegisterPublicRoutes(pr)
	}
	h := pr.Handler()
	if deps != nil && deps.PublicOverload != nil {
		h = httpx.Middleware(cfg.Clock)(deps.PublicOverload.Middleware(h))
	}
	return h
}

// NewAdminHandler constructs the Zone 5 internal admin HTTP router (:9443) using the deny-by-default AdminRouter.
func NewAdminHandler(cfg ServerConfig, deps *AppDeps) http.Handler {
	var authHTTP *adminauth.HTTPHandler
	var guard httpx.AdminGuardFunc
	if deps != nil && deps.AdminAuth != nil {
		authHTTP = adminauth.NewHTTPHandler(deps.AdminAuth, cfg.SecureCookie)
		guard = authHTTP.Guard
	}

	ar := httpx.NewAdminRouter(cfg.Clock, guard)
	ar.RegisterAdminHealthz(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]any{
			"service":  "luckplay-core-server",
			"listener": "admin",
			"env":      cfg.Env,
			"role":     cfg.Role,
			"status":   "ok",
		})
	})
	if authHTTP != nil {
		authHTTP.RegisterRoutes(ar)
	}
	if deps != nil && deps.SiteConfig != nil {
		siteconfig.NewHTTPHandler(deps.SiteConfig).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.FXRates != nil {
		fxrates.NewHTTPHandler(deps.FXRates).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Cashier != nil {
		cashier.NewHTTPHandler(deps.Cashier, deps.AdminAuth).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Catalog != nil {
		catalog.NewHTTPHandler(deps.Catalog).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Warehouse != nil {
		warehouse.NewHTTPHandler(deps.Warehouse).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.PackStudio != nil {
		packstudio.NewHTTPHandler(deps.PackStudio, cfg.DefaultSite).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.LobbyFeed != nil {
		lobbyfeed.NewHTTPHandler(deps.LobbyFeed, cfg.DefaultSite).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Cashout != nil {
		cashout.NewHTTPHandler(deps.Cashout).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Shipping != nil {
		shipping.NewHandler(deps.Shipping).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Fulfillment != nil {
		fulfillment.NewHandler(deps.Fulfillment).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.EventAdmin != nil {
		eventadmin.NewHTTPHandler(deps.EventAdmin).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Reporting != nil {
		reporting.NewHTTPHandler(deps.Reporting).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Marketing != nil {
		marketing.NewHandler(deps.Marketing).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Referral != nil {
		referral.NewHandler(deps.Referral).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.CMS != nil {
		cms.NewHandler(deps.CMS).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.Profile != nil {
		profile.NewHandler(deps.Profile).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.OracleHub != nil {
		oraclehub.NewHandler(deps.OracleHub).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.JobOps != nil {
		jobops.NewHandler(deps.JobOps).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.AdminNotif != nil {
		adminnotif.NewHandler(deps.AdminNotif).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.PlayerNotif != nil {
		playernotif.NewHandler(deps.PlayerNotif, cfg.DefaultSite).RegisterAdminRoutes(ar)
	}
	if deps != nil && deps.AntiAbuse != nil {
		antiabuse.NewHTTPHandler(deps.AntiAbuse, deps.SiteConfig, cfg.DefaultSite).RegisterAdminRoutes(ar)
	}
	if deps != nil && (deps.PublicOverload != nil || deps.AdminOverload != nil) {
		ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/system/overload-status", "ops:jobs:read", func(w http.ResponseWriter, r *http.Request) {
			out := map[string]any{}
			if deps.PublicOverload != nil {
				out["public"] = deps.PublicOverload.Snapshot()
			}
			if deps.AdminOverload != nil {
				out["admin"] = deps.AdminOverload.Snapshot()
			}
			httpx.WriteOK(w, r, out)
		})
	}
	h := ar.Handler()
	if deps != nil && deps.AdminOverload != nil {
		h = httpx.Middleware(cfg.Clock)(deps.AdminOverload.Middleware(h))
	}
	return h
}

func defaultClock() time.Time {
	return time.Now().UTC()
}
