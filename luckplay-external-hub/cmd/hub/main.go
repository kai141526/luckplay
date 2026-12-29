package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"luckplay-external-hub/internal/oracle"
	"luckplay-external-hub/internal/otp"
	"luckplay-external-hub/internal/payment"
	"luckplay-external-hub/internal/s2s"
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

func main() {
	appEnv := envOrDefault("APP_ENV", "local")
	clock := func() time.Time { return time.Now().UTC() }

	var nonceStore s2s.NonceStore = s2s.NewMemoryNonceStore(clock)
	var redisClient *redis.Client
	if redisAddr := strings.TrimSpace(os.Getenv("HUB_REDIS_ADDR")); redisAddr != "" {
		dbNum, _ := strconv.Atoi(envOrDefault("HUB_REDIS_DB", "1"))
		rc := redis.NewClient(&redis.Options{
			Addr:     redisAddr,
			Password: os.Getenv("HUB_REDIS_PASSWORD"),
			DB:       dbNum,
		})
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		if err := rc.Ping(ctx).Err(); err != nil {
			cancel()
			log.Fatalf("[luckplay-external-hub] Zone 3 Redis ping failed (%s db=%d): %v", redisAddr, dbNum, err)
		}
		cancel()
		redisClient = rc
		defer func() { _ = redisClient.Close() }()
		nonceStore = s2s.NewRedisNonceStore(redisClient, "lp:hub:nonce:")
		log.Printf("[luckplay-external-hub] connected to Zone 3 Redis (%s db=%d)", redisAddr, dbNum)
	}

	var payinPub payment.CallbackPublisher = payment.NewMemoryPublisher()
	var oraclePub oracle.QuotePublisher = oracle.NewMemoryPublisher()
	if natsURL := strings.TrimSpace(os.Getenv("NATS_URL")); natsURL != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		np, err := payment.NewNATSPublisher(ctx, natsURL)
		cancel()
		if err != nil {
			log.Fatalf("[luckplay-external-hub] NATS JetStream init failed (%s): %v", natsURL, err)
		}
		defer np.Close()
		payinPub = np

		octx, ocancel := context.WithTimeout(context.Background(), 5*time.Second)
		op, err := oracle.NewNATSPublisher(octx, natsURL)
		ocancel()
		if err != nil {
			log.Fatalf("[luckplay-external-hub] NATS Oracle JetStream init failed (%s): %v", natsURL, err)
		}
		defer op.Close()
		oraclePub = op
		log.Printf("[luckplay-external-hub] connected to NATS JetStream (%s, streams: payin/payout + isolated %s)", natsURL, oracle.StreamOracleQuotes)
	}

	cfg := HubConfig{
		PublicAddr:    envOrDefault("HUB_PUBLIC_ADDR", ":18711"),
		PublicBaseURL: envOrDefault("HUB_PUBLIC_BASE_URL", "http://127.0.0.1:18711"),
		InternalAddr:  envOrDefault("HUB_INTERNAL_ADDR", ":18712"),
		LogisticsAddr: envOrDefault("HUB_LOGISTICS_ADDR", ":8444"),
		Env:           appEnv,
		DevMock:       envBool("DEV_MOCK", appEnv == "local"),
		SMS: otp.SMSConfig{
			Provider: os.Getenv("OTP_SMS_PROVIDER"), Enabled: envBool("OTP_SMS_ENABLED", false),
			BaseURL: os.Getenv("UEASYTEL_API_BASE_URL"), AccessKey: os.Getenv("UEASYTEL_ACCESS_KEY"),
			AccessSecret: os.Getenv("UEASYTEL_ACCESS_SECRET"), AppKey: os.Getenv("UEASYTEL_APP_KEY"),
			SourceAddress: os.Getenv("UEASYTEL_SENDER_ID"),
		},
		CaptchaProvider:    envOrDefault("CAPTCHA_PROVIDER", "MOCK"),
		S2SKeyID:           envOrDefault("S2S_KEY_ID", "hub-local-v1"),
		S2SSecret:          envOrDefault("S2S_SHARED_SECRET", "local-dev-s2s-hmac-secret-32bytes-minimum"),
		NonceStore:         nonceStore,
		PayinPublisher:     payinPub,
		OraclePublisher:    oraclePub,
		BlindX25519PrivHex: strings.TrimSpace(os.Getenv("WAREHOUSE_BLIND_X25519_PRIV_HEX")),
		Clock:              clock,
	}

	deps := NewHubDeps(cfg)

	publicSrv := &http.Server{
		Addr:              cfg.PublicAddr,
		Handler:           NewHubPublicHandler(cfg, deps),
		ReadHeaderTimeout: 5 * time.Second,
	}
	internalSrv := &http.Server{
		Addr:              cfg.InternalAddr,
		Handler:           NewHubInternalHandler(cfg, deps),
		ReadHeaderTimeout: 5 * time.Second,
	}
	logisticsSrv := &http.Server{
		Addr:              cfg.LogisticsAddr,
		Handler:           NewLogisticsHandlerWithDeps(cfg, deps),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 3)
	go func() {
		log.Printf("[luckplay-external-hub] public/mock listener on %s (env=%s dev_mock=%v)", cfg.PublicAddr, cfg.Env, cfg.DevMock)
		if err := publicSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("[luckplay-external-hub] internal S2S listener on %s (env=%s)", cfg.InternalAddr, cfg.Env)
		if err := internalSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("[luckplay-external-hub] blind-3pl logistics listener on %s (env=%s)", cfg.LogisticsAddr, cfg.Env)
		if err := logisticsSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf("[luckplay-external-hub] received signal %s, shutting down", sig)
	case err := <-errCh:
		log.Printf("[luckplay-external-hub] listener error: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = publicSrv.Shutdown(ctx)
	_ = internalSrv.Shutdown(ctx)
	_ = logisticsSrv.Shutdown(ctx)
}
