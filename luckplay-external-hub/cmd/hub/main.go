package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	cfg := HubConfig{
		PublicAddr:    envOrDefault("HUB_PUBLIC_ADDR", ":8081"),
		LogisticsAddr: envOrDefault("HUB_LOGISTICS_ADDR", ":8444"),
		Env:           envOrDefault("APP_ENV", "local"),
		S2SKeyID:      envOrDefault("S2S_KEY_ID", "hub-local-v1"),
		S2SSecret:     envOrDefault("S2S_SHARED_SECRET", "local-dev-s2s-hmac-secret-32bytes-minimum"),
		Clock:         func() time.Time { return time.Now().UTC() },
	}

	_ = NewS2SSigner(cfg.S2SKeyID, cfg.S2SSecret, cfg.Clock)

	hubSrv := &http.Server{
		Addr:              cfg.PublicAddr,
		Handler:           NewHubHandler(cfg),
		ReadHeaderTimeout: 5 * time.Second,
	}
	logisticsSrv := &http.Server{
		Addr:              cfg.LogisticsAddr,
		Handler:           NewLogisticsHandler(cfg),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 2)
	go func() {
		log.Printf("[luckplay-external-hub] hub listener listening on %s (env=%s)", cfg.PublicAddr, cfg.Env)
		if err := hubSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("[luckplay-external-hub] blind-3pl logistics listener listening on %s (env=%s)", cfg.LogisticsAddr, cfg.Env)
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
	_ = hubSrv.Shutdown(ctx)
	_ = logisticsSrv.Shutdown(ctx)
}
