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
	cfg := ServerConfig{
		PublicAddr: envOrDefault("CORE_PUBLIC_ADDR", ":9999"),
		AdminAddr:  envOrDefault("CORE_ADMIN_ADDR", ":9443"),
		Env:        envOrDefault("APP_ENV", "local"),
		Clock:      defaultClock,
	}

	publicSrv := &http.Server{
		Addr:              cfg.PublicAddr,
		Handler:           NewPublicHandler(cfg),
		ReadHeaderTimeout: 5 * time.Second,
	}
	adminSrv := &http.Server{
		Addr:              cfg.AdminAddr,
		Handler:           NewAdminHandler(cfg),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 2)
	go func() {
		log.Printf("[luckplay-core-server] public listener listening on %s (env=%s)", cfg.PublicAddr, cfg.Env)
		if err := publicSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("[luckplay-core-server] admin listener listening on %s (env=%s)", cfg.AdminAddr, cfg.Env)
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
