package main

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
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

	// Zone 2 -> Zone 3 one-way S2S target (:18712) & auth controls (§5.10)
	HubInternalBaseURL string
	S2SKeyID           string
	S2SSecret          string
	PIIHMACKey         string
	SessionKeyEncKey   string
	CaptchaRequired    bool
	AllowedOrigins     []string
	RiskIPFallbackKey  string

	RedisClient *redis.Client
	Clock       httpx.ClockFunc
}

type AppDeps struct {
	IDGen      *idgen.Generator
	AdminAuth  *adminauth.Service
	SiteConfig *siteconfig.Service
	FXRates    *fxrates.Service
	PlayerAuth *auth.Service
	Nonces     signing.NonceStore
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
	if dbConn != nil {
		authRepo = adminauth.NewMySQLRepository(dbConn)
		siteRepo = siteconfig.NewMySQLRepository(dbConn)
		fxRepo = fxrates.NewMySQLRepository(dbConn, cfg.AllowDevDualCoSign)
		playerRepo = auth.NewMySQLRepository(dbConn)
	} else {
		memAuth := adminauth.NewMemoryRepository()
		authRepo = memAuth
		siteRepo = siteconfig.NewMemoryRepository()
		fxRepo = fxrates.NewMemoryRepository(memAuth, cfg.AllowDevDualCoSign)
		playerRepo = auth.NewMemoryRepository()
	}

	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{
		AllowDevDualCoSign: cfg.AllowDevDualCoSign,
		Clock:              clock,
	})
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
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
	piiKey := cfg.PIIHMACKey
	if piiKey == "" {
		piiKey = "local-dev-pii-hmac-secret-32bytes-minimum"
	}
	encKey := cfg.SessionKeyEncKey
	if encKey == "" {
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

	return &AppDeps{
		IDGen:      gen,
		AdminAuth:  adminSvc,
		SiteConfig: siteSvc,
		FXRates:    fxSvc,
		PlayerAuth: playerSvc,
		Nonces:     nonceStore,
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
		playerHTTP = auth.NewHTTPHandler(deps.PlayerAuth, auth.HTTPConfig{
			SecureCookie:   cfg.SecureCookie,
			AllowedOrigins: allowedOrigins,
			Nonces:         deps.Nonces,
			Clock:          cfg.Clock,
			DefaultSite:    cfg.DefaultSite,
			RiskIPFallback: []byte(cfg.RiskIPFallbackKey),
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
	return pr.Handler()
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
	return ar.Handler()
}

func defaultClock() time.Time {
	return time.Now().UTC()
}
