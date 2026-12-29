package antiabuse

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
)

type otpPage struct {
	Used  *int64     `json:"used,omitempty"`
	Rows  [][]string `json:"rows"`
	Next  string     `json:"next"`
	Trend [][]string `json:"trend"`
	Today string     `json:"today"`
}

func (h *HTTPHandler) handleOTPPage(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, 401, "ADMIN_AUTH_REQUIRED", "admin required")
		return
	}
	q := r.URL.Query()
	site := strings.ToUpper(strings.TrimSpace(q.Get("site_code")))
	if site == "" || !ac.Operator.CanAccessSite(site) {
		httpx.WriteError(w, r, 403, "SITE_FORBIDDEN", "site access denied")
		return
	}
	info, err := h.sites.GetSiteForOperator(r.Context(), ac.Operator, site)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	loc, err := time.LoadLocation(info.IANATimezone)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	size := 20
	if q.Has("size") {
		size, _ = strconv.Atoi(q.Get("size"))
	}
	page, err := h.svc.otpPage(r.Context(), site, q.Get("channel"), q.Get("kind"), q.Get("cursor"), size, h.svc.clock().In(loc))
	if errors.Is(err, ErrInvalidInput) {
		httpx.WriteError(w, r, 400, "INVALID_PAGE", "invalid otp page")
		return
	}
	if err != nil {
		httpx.WriteError(w, r, 500, "OTP_REPORT_FAILED", "otp report unavailable")
		return
	}
	if rc := h.sites.PhoneRedis(); rc != nil && q.Get("channel") == "PHONE_SMS_OTP" {
		key := phoneDayKey(site, q.Get("channel"), page.Today)
		if n, e := rc.HGet(r.Context(), key, "total").Int64(); e == nil {
			page.Used = &n
		}
	}
	httpx.WriteOK(w, r, page)
}

const dailySQL = `SELECT DATE_FORMAT(business_date,'%Y-%m-%d'), SUM(submitted_count), SUM(accepted_count),SUM(verified_count),SUM(blocked_count),SUM(unknown_count)
 FROM br_otp_daily_stats WHERE site_code=? AND channel=? AND is_delete=0 `

func readPage(ctx context.Context, db *sql.DB, query string, args ...any) ([][]string, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := make([][]string, 0)
	for rows.Next() {
		values := make([]string, len(cols))
		dest := make([]any, len(cols))
		for i := range values {
			dest[i] = &values[i]
		}
		if err = rows.Scan(dest...); err != nil {
			return nil, err
		}
		out = append(out, values)
	}
	return out, rows.Err()
}
func (s *Service) otpPage(ctx context.Context, site, channel, kind, cursor string, size int, now time.Time) (otpPage, error) {
	page := otpPage{Today: now.Format(time.DateOnly)}
	if size < 1 || size > 100 || (channel != "PHONE_SMS_OTP" && channel != "EMAIL_OTP" && channel != "WHATSAPP_OTP") {
		return page, ErrInvalidInput
	}
	if s.db == nil {
		return page, ErrOTPDeliveryFailed
	}
	date := "9999-12-31"
	id := ^uint64(0)
	if cursor != "" {
		d, n, _ := strings.Cut(cursor, "/")
		if _, err := time.Parse(time.DateOnly, d); err != nil {
			return page, ErrInvalidInput
		}
		date = d
		if kind != "daily" {
			v, err := strconv.ParseUint(n, 10, 64)
			if err != nil || v == 0 {
				return page, ErrInvalidInput
			}
			id = v
		}
	}
	var err error
	switch kind {
	case "daily":
		page.Rows, err = readPage(ctx, s.db, dailySQL+" AND business_date<? GROUP BY business_date ORDER BY business_date DESC LIMIT ?", site, channel, date, size+1)
	case "policy":
		if channel == "EMAIL_OTP" {
			return page, ErrInvalidInput
		}
		page.Rows, err = readPage(ctx, s.db, `SELECT DATE_FORMAT(created_at,'%Y-%m-%d'),version,DATE_FORMAT(created_at,'%H:%i:%s'),create_by FROM cnf_site_policies WHERE site_code=? AND purpose=? AND is_delete=0 AND version<? ORDER BY version DESC LIMIT ?`, site, siteconfig.PurposeAntiAbuse, id, size+1)
	case "SEND", "BLOCK":
		page.Rows, err = readPage(ctx, s.db, `SELECT DATE_FORMAT(business_date,'%Y-%m-%d'),id,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s'),IFNULL(CAST(user_id AS CHAR),'-'),target_masked,purpose,provider,delivery_status,COALESCE(reason_code,''),IF(verified_at IS NULL,'-','OK')
 FROM br_otp_delivery_logs WHERE site_code=? AND channel=? AND record_kind=? AND is_delete=0
 AND (business_date<? OR (business_date=? AND id<?)) ORDER BY business_date DESC,id DESC LIMIT ?`, site, channel, kind, date, date, id, size+1)
	default:
		return page, ErrInvalidInput
	}
	if err != nil {
		return page, err
	}
	if len(page.Rows) > size {
		page.Rows = page.Rows[:size]
		tail := page.Rows[size-1]
		page.Next = tail[0]
		if kind != "daily" {
			page.Next += "/" + tail[1]
		}
	}
	page.Trend, err = readPage(ctx, s.db, dailySQL+" AND business_date BETWEEN ? AND ? GROUP BY business_date ORDER BY business_date", site, channel, now.AddDate(0, 0, -6).Format(time.DateOnly), page.Today)
	return page, err
}
