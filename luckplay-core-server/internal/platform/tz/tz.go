package tz

import (
	"errors"
	"fmt"
	"strings"
	"time"
	_ "time/tzdata" // Embed IANA timezone DB so Windows/minimal containers resolve all site timezones deterministically.
)

const (
	LayoutDate     = "2006-01-02"
	LayoutDateTime = "2006-01-02 15:04:05"
)

var (
	ErrInvalidTimezone = errors.New("tz: invalid IANA timezone")
	ErrInvalidDateTime = errors.New("tz: invalid date/time format")
)

// LoadLocation loads an explicit IANA timezone (e.g. "Asia/Bangkok").
// Rejects empty string and "Local" so host OS timezone can never leak into site calculations.
func LoadLocation(ianaTimezone string) (*time.Location, error) {
	name := strings.TrimSpace(ianaTimezone)
	if name == "" || strings.EqualFold(name, "local") {
		return nil, fmt.Errorf("%w: %q", ErrInvalidTimezone, ianaTimezone)
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, fmt.Errorf("%w: %q (%v)", ErrInvalidTimezone, ianaTimezone, err)
	}
	return loc, nil
}

// LocalToUTC parses a naive site-local datetime ("YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DDTHH:MM:SS")
// in the site's IANA timezone and converts it to UTC.
func LocalToUTC(localDateTime string, ianaTimezone string) (time.Time, error) {
	loc, err := LoadLocation(ianaTimezone)
	if err != nil {
		return time.Time{}, err
	}
	raw := strings.TrimSpace(localDateTime)
	layouts := []string{
		LayoutDateTime,
		"2006-01-02T15:04:05",
		"2006-01-02 15:04",
		"2006-01-02T15:04",
	}
	for _, layout := range layouts {
		if parsed, err := time.ParseInLocation(layout, raw, loc); err == nil {
			return parsed.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("%w: %q", ErrInvalidDateTime, localDateTime)
}

// UTCToLocal converts a UTC timestamp into the site's IANA local timezone.
func UTCToLocal(utcTime time.Time, ianaTimezone string) (time.Time, error) {
	loc, err := LoadLocation(ianaTimezone)
	if err != nil {
		return time.Time{}, err
	}
	return utcTime.UTC().In(loc), nil
}

// SiteDateKey returns the Gregorian YYYY-MM-DD date key for a UTC instant in the given site timezone.
func SiteDateKey(utcTime time.Time, ianaTimezone string) (string, error) {
	local, err := UTCToLocal(utcTime, ianaTimezone)
	if err != nil {
		return "", err
	}
	return local.Format(LayoutDate), nil
}

// SiteDayBoundsUTC returns the half-open UTC interval [startUTC, endUTC) covering a site's local calendar day.
func SiteDayBoundsUTC(dateYYYYMMDD string, ianaTimezone string) (time.Time, time.Time, error) {
	loc, err := LoadLocation(ianaTimezone)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	dayStartLocal, err := time.ParseInLocation(LayoutDate, strings.TrimSpace(dateYYYYMMDD), loc)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("%w: %q", ErrInvalidDateTime, dateYYYYMMDD)
	}
	nextDayLocal := dayStartLocal.AddDate(0, 0, 1)
	return dayStartLocal.UTC(), nextDayLocal.UTC(), nil
}

// SiteMonthBoundsUTC returns the half-open UTC interval [startUTC, endUTC) covering a site's local Gregorian month.
func SiteMonthBoundsUTC(year int, month time.Month, ianaTimezone string) (time.Time, time.Time, error) {
	if month < time.January || month > time.December {
		return time.Time{}, time.Time{}, fmt.Errorf("%w: month %d", ErrInvalidDateTime, month)
	}
	loc, err := LoadLocation(ianaTimezone)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	startLocal := time.Date(year, month, 1, 0, 0, 0, 0, loc)
	endLocal := startLocal.AddDate(0, 1, 0)
	return startLocal.UTC(), endLocal.UTC(), nil
}
