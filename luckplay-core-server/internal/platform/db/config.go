package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
)

var (
	ErrEmptyDSN    = errors.New("db: MySQL DSN is empty")
	ErrNonUTCClock = errors.New("db: MySQL session time_zone is not UTC (+00:00)")
)

// NormalizeMySQLUTCDSN ensures every MySQL connection string explicitly enforces UTC+0 session time_zone,
// parseTime=true, loc=UTC, and utf8mb4 charset.
func NormalizeMySQLUTCDSN(rawDSN string) (string, error) {
	trimmed := strings.TrimSpace(rawDSN)
	if trimmed == "" {
		return "", ErrEmptyDSN
	}

	base, rawQuery, hasQuery := strings.Cut(trimmed, "?")
	params := url.Values{}
	if hasQuery && rawQuery != "" {
		parsed, err := url.ParseQuery(rawQuery)
		if err != nil {
			return "", fmt.Errorf("db: parse DSN query params: %w", err)
		}
		params = parsed
	}

	params.Set("parseTime", "true")
	params.Set("loc", "UTC")
	params.Set("time_zone", "'+00:00'")
	if params.Get("charset") == "" {
		params.Set("charset", "utf8mb4")
	}

	return base + "?" + params.Encode(), nil
}

// VerifySessionUTC verifies the database connection is reachable and its session time_zone is strictly UTC (+00:00).
func VerifySessionUTC(ctx context.Context, conn *sql.DB) error {
	if conn == nil {
		return errors.New("db: nil *sql.DB")
	}
	if err := conn.PingContext(ctx); err != nil {
		return fmt.Errorf("db: ping failed: %w", err)
	}
	var tz string
	if err := conn.QueryRowContext(ctx, "SELECT @@session.time_zone").Scan(&tz); err != nil {
		return fmt.Errorf("db: query session time_zone: %w", err)
	}
	tz = strings.TrimSpace(tz)
	if tz != "+00:00" && !strings.EqualFold(tz, "UTC") {
		return fmt.Errorf("%w: got %q", ErrNonUTCClock, tz)
	}
	return nil
}
