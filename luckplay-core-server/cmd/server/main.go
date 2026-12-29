package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"strconv"
	"strings"
	"syscall"
	"time"

	_ "github.com/go-sql-driver/mysql"
	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/adminnotif"
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/cashout"
	"luckplay-core-server/internal/modules/oraclehub"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/deadline"
)

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv(key)))
	if v == "" {
		return fallback
	}
	return v == "1" || v == "true" || v == "yes"
}

func envList(key string) []string {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func envIntRange(key string, fallback, minVal, maxVal int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

func envDurationRange(key string, fallback, minVal, maxVal time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil {
		return fallback
	}
	if d < minVal {
		return minVal
	}
	if d > maxVal {
		return maxVal
	}
	return d
}

func main() {
	roleFlag := flag.String("role", envOrDefault("SERVER_ROLE", "all"), "process role: all | api | worker")
	migrateOnly := flag.Bool("migrate", false, "run SQL migrations up and exit")
	migrationsDir := flag.String("migrations-dir", envOrDefault("MIGRATIONS_DIR", "migrations"), "path to SQL migrations directory")
	flag.Parse()

	appEnv := envOrDefault("APP_ENV", "local")

	var redisClient *redis.Client
	if redisAddr := strings.TrimSpace(os.Getenv("REDIS_ADDR")); redisAddr != "" {
		dbNum, _ := strconv.Atoi(envOrDefault("REDIS_DB", "0"))
		rc := redis.NewClient(&redis.Options{
			Addr:     redisAddr,
			Password: os.Getenv("REDIS_PASSWORD"),
			DB:       dbNum,
		})
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		if err := rc.Ping(ctx).Err(); err != nil {
			cancel()
			log.Fatalf("[luckplay-core-server] Redis ping failed (%s): %v", redisAddr, err)
		}
		cancel()
		redisClient = rc
		defer func() { _ = redisClient.Close() }()
		log.Printf("[luckplay-core-server] connected to Redis (%s)", redisAddr)
	}

	isDevEnv := strings.EqualFold(appEnv, "local") || strings.EqualFold(appEnv, "dev") || strings.EqualFold(appEnv, "test")
	devOrEmpty := func(key, devFallback string) string {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			return v
		}
		if isDevEnv {
			return devFallback
		}
		return ""
	}
	cfg := ServerConfig{
		PublicAddr:                 envOrDefault("CORE_PUBLIC_ADDR", ":9999"),
		AdminAddr:                  envOrDefault("CORE_ADMIN_ADDR", ":9443"),
		Env:                        appEnv,
		Role:                       strings.ToLower(strings.TrimSpace(*roleFlag)),
		AllowDevDualCoSign:         envBool("ALLOW_DEV_DUAL_COSIGN", appEnv == "local"),
		SecureCookie:               envBool("ADMIN_SECURE_COOKIE", appEnv != "local"),
		DefaultSite:                envOrDefault("DEFAULT_SITE_COUNTRY", "TH"),
		HubInternalBaseURL:         envOrDefault("CORE_HUB_INTERNAL_BASE_URL", "http://127.0.0.1:18712"),
		HubLogisticsBaseURL:        envOrDefault("CORE_HUB_LOGISTICS_BASE_URL", "http://127.0.0.1:8444"),
		BlindX25519PubHex:          strings.TrimSpace(os.Getenv("WAREHOUSE_BLIND_X25519_PUB_HEX")),
		S2SKeyID:                   devOrEmpty("S2S_KEY_ID", "hub-local-v1"),
		S2SSecret:                  devOrEmpty("S2S_SHARED_SECRET", "local-dev-s2s-hmac-secret-32bytes-minimum"),
		PIIHMACKey:                 devOrEmpty("PII_HMAC_KEY", "local-dev-pii-hmac-secret-32bytes-minimum"),
		SessionKeyEncKey:           devOrEmpty("SESSION_KEY_ENCRYPTION_KEY", "local-dev-session-aes256-key-32b"),
		CaptchaRequired:            envBool("CAPTCHA_REQUIRED", appEnv != "local"),
		AllowedOrigins:             envList("PLAYER_ALLOWED_ORIGINS"),
		RiskIPFallbackKey:          devOrEmpty("RISK_IP_SECRET_CURR", "local-dev-risk-ip-secret-curr-change-me"),
		NATSURL:                    strings.TrimSpace(os.Getenv("NATS_URL")),
		MediaStorageDir:            envOrDefault("MEDIA_STORAGE_DIR", "./data/media"),
		PublicMediaBaseURL:         strings.TrimSpace(os.Getenv("PUBLIC_MEDIA_BASE_URL")),
		AdminBaseURL:               envOrDefault("ADMIN_BASE_URL", "https://admin.luckplay.internal"),
		EventBusWorkers:            envIntRange("EVENTBUS_WORKERS", 2, 1, 8),
		EventBusPollInterval:       envDurationRange("EVENTBUS_POLL_INTERVAL", 2*time.Second, 1*time.Second, 5*time.Second),
		RequirePackUnpublishCoSign: envBool("REQUIRE_PACK_UNPUBLISH_COSIGN", true),
		OverloadPublicMaxInFlight:  int64(envIntRange("OVERLOAD_PUBLIC_MAX_INFLIGHT", 150, 10, 2000)),
		OverloadAdminMaxInFlight:   int64(envIntRange("OVERLOAD_ADMIN_MAX_INFLIGHT", 60, 5, 500)),
		OverloadDBPoolTripPct:      envIntRange("OVERLOAD_DB_POOL_TRIP_PCT", 90, 50, 100),
		OverloadMemSoftLimitMB:     envIntRange("OVERLOAD_MEM_SOFT_LIMIT_MB", 512, 128, 8192),
		OverloadIPRatePerSec:       float64(envIntRange("OVERLOAD_IP_RPS", 0, 0, 5000)),
		OverloadIPBurst:            float64(envIntRange("OVERLOAD_IP_BURST", 0, 0, 10000)),
		RedisClient:                redisClient,
		Clock:                      defaultClock,
	}
	if cfg.OverloadMemSoftLimitMB > 0 {
		debug.SetMemoryLimit(int64(cfg.OverloadMemSoftLimitMB) * 1024 * 1024)
	}

	var dbConn *sql.DB
	if rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN")); rawDSN != "" {
		normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
		if err != nil {
			log.Fatalf("[luckplay-core-server] invalid MYSQL_DSN: %v", err)
		}
		conn, err := sql.Open("mysql", normDSN)
		if err != nil {
			log.Fatalf("[luckplay-core-server] sql.Open failed: %v", err)
		}
		maxOpen := envIntRange("MYSQL_MAX_OPEN_CONNS", 50, 10, 200)
		maxIdle := envIntRange("MYSQL_MAX_IDLE_CONNS", 25, 5, maxOpen)
		conn.SetMaxOpenConns(maxOpen)
		conn.SetMaxIdleConns(maxIdle)
		conn.SetConnMaxLifetime(5 * time.Minute)
		conn.SetConnMaxIdleTime(2 * time.Minute)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := platformdb.VerifySessionUTC(ctx, conn); err != nil {
			cancel()
			log.Fatalf("[luckplay-core-server] MySQL UTC/ping check failed: %v", err)
		}
		cancel()
		dbConn = conn
		defer func() { _ = dbConn.Close() }()
		log.Printf("[luckplay-core-server] connected to MySQL (UTC+0 verified)")
	}

	if *migrateOnly {
		if dbConn == nil {
			log.Fatalf("[luckplay-core-server] -migrate requires MYSQL_DSN")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		n, err := platformdb.ApplyUp(ctx, dbConn, *migrationsDir)
		if err != nil {
			log.Fatalf("[luckplay-core-server] migration up failed: %v", err)
		}
		log.Printf("[luckplay-core-server] applied %d migration(s)", n)
		return
	}

	deps, err := NewAppDeps(dbConn, cfg)
	if err != nil {
		log.Fatalf("[luckplay-core-server] init dependencies failed: %v", err)
	}

	// Optional local dev bootstrap operators when running in local mode with BOOTSTRAP_ADMIN_PASSWORD set
	if appEnv == "local" {
		if pwd := os.Getenv("BOOTSTRAP_ADMIN_PASSWORD"); pwd != "" {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_, _ = deps.AdminAuth.BootstrapOperator(ctx, "admin", "Local Super Admin", pwd, true, []string{"*"}, []string{"SUPER_ADMIN"})
			_, _ = deps.AdminAuth.BootstrapOperator(ctx, "checker", "Local Risk Checker", pwd, false, []string{"*"}, []string{"RISK_APPROVER"})
			cancel()
		}
	}

	// Start Zone 2 Pull-Only NATS JetStream consumers when role is all|worker and NATS_URL is configured (§5.9 & T0-6).
	workerCtx, workerCancel := context.WithCancel(context.Background())
	var pullConsumer *cashier.NATSPullConsumer
	var payoutConsumer *cashout.NATSPayoutConsumer
	if (cfg.Role == "all" || cfg.Role == "worker") && cfg.NATSURL != "" {
		initCtx, initCancel := context.WithTimeout(context.Background(), 5*time.Second)
		pc, err := cashier.NewNATSPullConsumer(initCtx, cfg.NATSURL, deps.Cashier)
		initCancel()
		if err != nil {
			workerCancel()
			log.Fatalf("[luckplay-core-server] NATS JetStream pull consumer init failed (%s): %v", cfg.NATSURL, err)
		}
		pullConsumer = pc
		go pullConsumer.Run(workerCtx)

		if deps.Cashout != nil {
			pCtx, pCancel := context.WithTimeout(context.Background(), 5*time.Second)
			poc, err := cashout.NewNATSPayoutConsumer(pCtx, cfg.NATSURL, deps.Cashout)
			pCancel()
			if err != nil {
				workerCancel()
				pullConsumer.Close()
				log.Fatalf("[luckplay-core-server] NATS JetStream payout pull consumer init failed (%s): %v", cfg.NATSURL, err)
			}
			payoutConsumer = poc
			go payoutConsumer.Run(workerCtx)
		}
	}
	// S8.1 Physically isolated NATS JetStream Pull consumer for LUCKPLAY_ORACLE_QUOTES (never shares payment streams)
	var stopOracleConsumer func()
	if (cfg.Role == "all" || cfg.Role == "worker") && cfg.NATSURL != "" && deps.OracleHub != nil {
		oCtx, oCancel := context.WithTimeout(context.Background(), 5*time.Second)
		stopFn, oErr := oraclehub.StartOracleQuoteConsumer(oCtx, cfg.NATSURL, deps.OracleHub)
		oCancel()
		if oErr != nil {
			log.Printf("[luckplay-core-server] oracle NATS consumer init skipped/warn (%s): %v", cfg.NATSURL, oErr)
		} else {
			stopOracleConsumer = stopFn
			log.Printf("[luckplay-core-server] started isolated NATS oracle consumer (%s)", oraclehub.StreamOracleQuotes)
		}
	}
	// S8.3 Managed business batch job scheduler (30s tick, GET_LOCK protected)
	if (cfg.Role == "all" || cfg.Role == "worker") && deps.JobOps != nil {
		deps.JobOps.StartScheduler(workerCtx, 30*time.Second)
	}
	// Hourly orphan PENDING media cleanup worker (MySQL GET_LOCK protected against multi-instance overlap)
	if (cfg.Role == "all" || cfg.Role == "worker") && deps.Catalog != nil {
		go func() {
			ticker := time.NewTicker(1 * time.Hour)
			defer ticker.Stop()
			for {
				select {
				case <-workerCtx.Done():
					return
				case <-ticker.C:
					gcCtx, gcCancel := context.WithTimeout(workerCtx, 30*time.Second)
					n, gcErr := deps.Catalog.CleanupExpiredPendingMedia(gcCtx, 500)
					gcCancel()
					if gcErr != nil {
						log.Printf("[luckplay-core-server] media GC error: %v", gcErr)
					} else if n > 0 {
						log.Printf("[luckplay-core-server] media GC removed %d expired PENDING object(s)", n)
					}
				}
			}
		}()
	}
	// One durable scheduler replaces the legacy 30s shipping-only loop.
	if (cfg.Role == "all" || cfg.Role == "worker") && dbConn != nil && deps.Shipping != nil {
		worker := deadline.Worker{DB: dbConn, Gen: deps.IDGen, Handlers: map[deadline.Kind]deadline.Handler{
			deadline.Approval: adminauth.ExpiryHandler(dbConn),
			deadline.Topup:    deps.Cashier.ExpireTopup, deadline.Shipping: deps.Shipping.ExpirePayment, deadline.Vault: deps.VaultDisp.ExpiryHandler(dbConn),
		}}
		go worker.Run(workerCtx)
		if deps.AdminNotif != nil {
			go monitorDeadlines(workerCtx, dbConn, deps.AdminNotif)
		}
	}
	// S6.1 + S6.3 Event Bus fan-out & fixed-concurrency SKIP LOCKED delivery workers
	if (cfg.Role == "all" || cfg.Role == "worker") && deps.EventBus != nil {
		backfillOnBoot := envBool("EVENTBUS_BACKFILL_ON_BOOT", isDevEnv)
		go func() {
			if backfillOnBoot && deps.Reporting != nil {
				bfCtx, bfCancel := context.WithTimeout(workerCtx, 30*time.Second)
				n, bfErr := deps.Reporting.BackfillHistorical(bfCtx, deps.EventBus)
				bfCancel()
				if bfErr != nil {
					log.Printf("[luckplay-core-server] reporting historical backfill error: %v", bfErr)
				} else if n > 0 {
					log.Printf("[luckplay-core-server] reporting historical backfill queued %d delivery row(s)", n)
				}
			}
			deps.EventBus.Run(workerCtx)
		}()
	}
	// Cancel workerCtx BEFORE closing NATS connection so in-flight Ack() calls finish cleanly (LIFO order).
	defer func() {
		workerCancel()
		if stopOracleConsumer != nil {
			stopOracleConsumer()
		}
		if payoutConsumer != nil {
			payoutConsumer.Close()
		}
		if pullConsumer != nil {
			pullConsumer.Close()
		}
	}()

	if cfg.Role == "worker" {
		log.Printf("[luckplay-core-server] running in worker-only mode (env=%s); waiting for signal", cfg.Env)
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
		<-sigCh
		workerCancel()
		return
	}

	publicSrv := &http.Server{
		Addr:              cfg.PublicAddr,
		Handler:           NewPublicHandler(cfg, deps),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	adminSrv := &http.Server{
		Addr:              cfg.AdminAddr,
		Handler:           NewAdminHandler(cfg, deps),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	errCh := make(chan error, 2)
	go func() {
		log.Printf("[luckplay-core-server] public listener listening on %s (env=%s role=%s)", cfg.PublicAddr, cfg.Env, cfg.Role)
		if err := publicSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("[luckplay-core-server] admin listener listening on %s (env=%s role=%s)", cfg.AdminAddr, cfg.Env, cfg.Role)
		if err := adminSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf("[luckplay-core-server] received signal %s, shutting down", sig)
	case err := <-errCh:
		log.Printf("[luckplay-core-server] listener error: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = publicSrv.Shutdown(ctx)
	_ = adminSrv.Shutdown(ctx)
}

// Monitor separately so a notification outage cannot delay claims. The alert writer
// locks the task before checking the generation-specific deduplication key.
func monitorDeadlines(ctx context.Context, db *sql.DB, alerts *adminnotif.Service) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		rows, err := db.QueryContext(ctx, `SELECT t.site_code,t.id,t.task_type,CONCAT('deadline:',t.id,':',t.version)
 FROM sys_scheduled_tasks t WHERE t.status='DEAD_LETTER' AND NOT EXISTS
 (SELECT 1 FROM sys_risk_alerts a WHERE a.dedup_key=CONCAT('deadline:',t.id,':',t.version) AND a.site_code=t.site_code)
 LIMIT 50`)
		if err == nil {
			var batch []adminnotif.EmitAlertInput
			for rows.Next() {
				var site, id, kind, key string
				if err = rows.Scan(&site, &id, &kind, &key); err != nil {
					break
				}
				batch = append(batch, adminnotif.EmitAlertInput{SiteCode: site, Category: "DEADLINE_FAILED", Severity: adminnotif.SeverityCritical, RefType: "SCHEDULED_TASK", RefID: id, DedupKey: key, Actor: deadline.Actor, Detail: map[string]any{"task_type": kind}})
			}
			rows.Close()
			if err == nil {
				err = rows.Err()
			}
			for _, alert := range batch {
				alerts.EmitAlertBestEffort(ctx, alert)
			}
		}
		if err != nil && ctx.Err() == nil {
			log.Printf("[deadline] alert scan failed: %T", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
