package tz

import (
	"errors"
	"testing"
	"time"
)

func TestBangkokRoundTripAndDayBounds(t *testing.T) {
	// Admin in Thailand enters 2026-12-21 12:00:00 (Asia/Bangkok, UTC+7) -> 2026-12-21 05:00:00 UTC
	utc, err := LocalToUTC("2026-12-21 12:00:00", "Asia/Bangkok")
	if err != nil {
		t.Fatalf("LocalToUTC failed: %v", err)
	}
	wantUTC := time.Date(2026, 12, 21, 5, 0, 0, 0, time.UTC)
	if !utc.Equal(wantUTC) {
		t.Fatalf("expected %s, got %s", wantUTC, utc)
	}

	backLocal, err := UTCToLocal(utc, "Asia/Bangkok")
	if err != nil {
		t.Fatalf("UTCToLocal failed: %v", err)
	}
	if backLocal.Format(LayoutDateTime) != "2026-12-21 12:00:00" {
		t.Fatalf("unexpected local time: %s", backLocal.Format(LayoutDateTime))
	}

	// 2026-12-20 17:00:00 UTC is 2026-12-21 00:00:00 in Bangkok
	dateKey, err := SiteDateKey(time.Date(2026, 12, 20, 17, 0, 0, 0, time.UTC), "Asia/Bangkok")
	if err != nil {
		t.Fatalf("SiteDateKey failed: %v", err)
	}
	if dateKey != "2026-12-21" {
		t.Fatalf("expected 2026-12-21, got %s", dateKey)
	}

	startUTC, endUTC, err := SiteDayBoundsUTC("2026-12-21", "Asia/Bangkok")
	if err != nil {
		t.Fatalf("SiteDayBoundsUTC failed: %v", err)
	}
	if !startUTC.Equal(time.Date(2026, 12, 20, 17, 0, 0, 0, time.UTC)) {
		t.Fatalf("unexpected startUTC: %s", startUTC)
	}
	if !endUTC.Equal(time.Date(2026, 12, 21, 17, 0, 0, 0, time.UTC)) {
		t.Fatalf("unexpected endUTC: %s", endUTC)
	}
}

func TestSiteMonthBoundsUTC(t *testing.T) {
	startUTC, endUTC, err := SiteMonthBoundsUTC(2026, time.February, "Asia/Bangkok")
	if err != nil {
		t.Fatalf("SiteMonthBoundsUTC failed: %v", err)
	}
	if !startUTC.Equal(time.Date(2026, 1, 31, 17, 0, 0, 0, time.UTC)) {
		t.Fatalf("unexpected month startUTC: %s", startUTC)
	}
	if !endUTC.Equal(time.Date(2026, 2, 28, 17, 0, 0, 0, time.UTC)) {
		t.Fatalf("unexpected month endUTC: %s", endUTC)
	}
}

func TestRejectLocalAndInvalidTimezone(t *testing.T) {
	if _, err := LoadLocation("Local"); !errors.Is(err, ErrInvalidTimezone) {
		t.Fatalf("expected ErrInvalidTimezone for Local, got %v", err)
	}
	if _, err := LoadLocation(""); !errors.Is(err, ErrInvalidTimezone) {
		t.Fatalf("expected ErrInvalidTimezone for empty string, got %v", err)
	}
	if _, err := LoadLocation("Mars/Olympus"); !errors.Is(err, ErrInvalidTimezone) {
		t.Fatalf("expected ErrInvalidTimezone for invalid zone, got %v", err)
	}
}
