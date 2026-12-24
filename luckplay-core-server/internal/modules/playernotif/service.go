package playernotif

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

type AuditRecorder interface {
	RecordAudit(ctx context.Context, op adminauth.Operator, siteCode, action, resourceType, resourceID, requestID string, before, after any) error
}

type publicPopupCacheEntry struct {
	resp      PublicPopupsResponse
	expiresAt time.Time
}

type Service struct {
	db           *sql.DB
	idGen        *idgen.Generator
	siteRepo     siteconfig.Repository
	audit        AuditRecorder
	bus          *eventbus.Bus
	mediaBaseURL string
	clock        func() time.Time

	cacheMu    sync.RWMutex
	popupCache map[string]publicPopupCacheEntry
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	siteRepo siteconfig.Repository,
	audit AuditRecorder,
	bus *eventbus.Bus,
	mediaBaseURL string,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:           db,
		idGen:        idGen,
		siteRepo:     siteRepo,
		audit:        audit,
		bus:          bus,
		mediaBaseURL: strings.TrimRight(strings.TrimSpace(mediaBaseURL), "/"),
		clock:        clock,
		popupCache:   make(map[string]publicPopupCacheEntry),
	}
}

func (s *Service) RegisterConsumers(bus *eventbus.Bus) error {
	if bus == nil {
		return nil
	}
	if err := bus.RegisterConsumer(ConsumerInboxNotifier, []string{
		EventShortageChoiceRequired,
		EventCashoutLegFailed,
		EventParcelShipped,
		EventShortageCompensated,
		EventCashoutPaid,
		EventTopupSettled,
		EventMarketingRewardGranted,
	}, s.handleBusinessEvent); err != nil {
		return err
	}
	return bus.RegisterConsumer(ConsumerBroadcastFanout, []string{
		EventPlayerBroadcastCreated,
	}, s.handleBroadcastEvent)
}

func (s *Service) invalidatePopupCache(siteCode string) {
	prefix := strings.ToUpper(strings.TrimSpace(siteCode)) + ":"
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	for k := range s.popupCache {
		if prefix == ":" || strings.HasPrefix(k, prefix) {
			delete(s.popupCache, k)
		}
	}
}

func (s *Service) resolveMediaURL(rel string) string {
	r := strings.TrimSpace(rel)
	if r == "" {
		return ""
	}
	if strings.HasPrefix(r, "http://") || strings.HasPrefix(r, "https://") || strings.HasPrefix(r, "/") {
		return r
	}
	clean := strings.TrimLeft(r, "/")
	if s.mediaBaseURL != "" {
		return s.mediaBaseURL + "/" + clean
	}
	return "/media/" + clean
}

func (s *Service) getSiteInfo(ctx context.Context, siteCode string) (siteconfig.Site, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || s.siteRepo == nil {
		return siteconfig.Site{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	st, err := s.siteRepo.GetSite(ctx, sc)
	if err != nil {
		return siteconfig.Site{}, ErrNotFound
	}
	return st, nil
}

func (s *Service) siteLocalDate(ctx context.Context, siteCode string, nowUTC time.Time) string {
	st, err := s.getSiteInfo(ctx, siteCode)
	if err == nil && strings.TrimSpace(st.IANATimezone) != "" {
		if loc, lerr := tz.LoadLocation(st.IANATimezone); lerr == nil {
			return nowUTC.In(loc).Format("2006-01-02")
		}
	}
	return nowUTC.UTC().Format("2006-01-02")
}

func parseFlexibleTimestamp(raw, ianaTZ string) (time.Time, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return time.Time{}, fmt.Errorf("%w: timestamp is required", ErrInvalidInput)
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, v); err == nil {
			return t.UTC().Truncate(time.Microsecond), nil
		}
	}
	loc := time.UTC
	if strings.TrimSpace(ianaTZ) != "" {
		if loaded, err := tz.LoadLocation(ianaTZ); err == nil {
			loc = loaded
		}
	}
	for _, layout := range []string{
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		"2006-01-02 15:04",
		"2006-01-02T15:04",
	} {
		if t, err := time.ParseInLocation(layout, v, loc); err == nil {
			return t.UTC().Truncate(time.Microsecond), nil
		}
	}
	return time.Time{}, fmt.Errorf("%w: invalid timestamp %q", ErrInvalidInput, raw)
}

func generateCode(prefix string, now time.Time) string {
	var buf [4]byte
	_, _ = rand.Read(buf[:])
	return fmt.Sprintf("%s-%s-%s", prefix, now.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(buf[:])))
}

func normalizeUIDList(raw []string) []string {
	seen := make(map[string]bool, len(raw))
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		for _, tok := range strings.FieldsFunc(item, func(r rune) bool {
			return r == ',' || r == '，' || r == '\n' || r == '\r' || r == '\t' || r == ' '
		}) {
			u := strings.ToUpper(strings.TrimSpace(tok))
			if u == "" || seen[u] {
				continue
			}
			seen[u] = true
			out = append(out, u)
		}
	}
	return out
}

func normalizeI18nMap(in map[string]string, enFallback string) map[string]string {
	out := make(map[string]string, 4)
	for k, v := range in {
		kk := strings.TrimSpace(k)
		vv := strings.TrimSpace(v)
		if kk != "" && vv != "" {
			out[kk] = vv
		}
	}
	if strings.TrimSpace(enFallback) != "" && out["en"] == "" {
		out["en"] = strings.TrimSpace(enFallback)
	}
	return out
}

func validateRequiredSiteLocales(st siteconfig.Site, titleMap, bodyMap map[string]string) error {
	langs := st.Languages
	if len(langs) == 0 {
		langs = []string{"en"}
	}
	var missing []string
	for _, lg := range langs {
		code := strings.TrimSpace(lg)
		if code == "" {
			continue
		}
		if strings.TrimSpace(titleMap[code]) == "" || strings.TrimSpace(bodyMap[code]) == "" {
			missing = append(missing, code)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("%w: %s", ErrMissingLocale, strings.Join(missing, ", "))
	}
	return nil
}

// =========================================================================
// PART 1: PLAYER INBOX READ / MARK READ / BATCH READ / SOFT DELETE / CLEAR
// =========================================================================

func (s *Service) GetPlayerSummary(ctx context.Context, siteCode string, userID idgen.ID) (NotificationSummary, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()
	var sum NotificationSummary
	err := s.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(1), 0),
			COALESCE(SUM(CASE WHEN priority = 'URGENT' THEN 1 ELSE 0 END), 0)
		FROM br_user_notifications
		WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND is_read = 0
		  AND (expires_at IS NULL OR expires_at > ?)`,
		sc, userID, now,
	).Scan(&sum.UnreadCount, &sum.UrgentUnreadCount)
	if err != nil {
		return NotificationSummary{}, err
	}
	if sum.UrgentUnreadCount > 0 {
		row := s.db.QueryRowContext(ctx, `
			SELECT id, site_code, category, notif_type, priority, title_key, body_key,
			       params_json, title_i18n, body_i18n, action_route, action_params,
			       ref_type, ref_id, is_read, read_at, created_at
			FROM br_user_notifications
			WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND is_read = 0 AND priority = 'URGENT'
			  AND (expires_at IS NULL OR expires_at > ?)
			ORDER BY id DESC LIMIT 1`,
			sc, userID, now,
		)
		if n, serr := scanPlayerNotification(row, "en"); serr == nil {
			sum.LatestUrgent = &n
		}
	}
	return sum, nil
}

func (s *Service) ListPlayerNotifications(ctx context.Context, siteCode string, userID idgen.ID, f ListNotificationsFilter) (ListNotificationsResult, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()
	limit := f.Limit
	if limit <= 0 {
		limit = 20
	}
	if limit > 50 {
		limit = 50
	}
	locale := strings.TrimSpace(f.Locale)
	if locale == "" {
		locale = "en"
	}

	var where []string
	var args []any
	where = append(where, "site_code = ?", "user_id = ?", "is_delete = 0", "(expires_at IS NULL OR expires_at > ?)")
	args = append(args, sc, userID, now)

	cat := strings.ToUpper(strings.TrimSpace(f.Category))
	if cat != "" && cat != "ALL" {
		if cat == "REWARD_SYSTEM" {
			where = append(where, "category IN ('REWARD','SYSTEM')")
		} else if IsValidCategory(cat) {
			where = append(where, "category = ?")
			args = append(args, cat)
		} else {
			return ListNotificationsResult{}, fmt.Errorf("%w: invalid category", ErrInvalidInput)
		}
	}
	if f.UnreadOnly {
		where = append(where, "is_read = 0")
	}
	if f.CursorID > 0 {
		where = append(where, "id < ?")
		args = append(args, f.CursorID)
	}

	query := `
		SELECT id, site_code, category, notif_type, priority, title_key, body_key,
		       params_json, title_i18n, body_i18n, action_route, action_params,
		       ref_type, ref_id, is_read, read_at, created_at
		FROM br_user_notifications
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY id DESC LIMIT ?`
	args = append(args, limit+1)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return ListNotificationsResult{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]PlayerNotification, 0, limit)
	for rows.Next() {
		n, serr := scanPlayerNotification(rows, locale)
		if serr != nil {
			return ListNotificationsResult{}, serr
		}
		items = append(items, n)
	}
	if err := rows.Err(); err != nil {
		return ListNotificationsResult{}, err
	}

	hasMore := false
	nextCursor := ""
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
		nextCursor = items[len(items)-1].ID.String()
	}

	sum, err := s.GetPlayerSummary(ctx, sc, userID)
	if err != nil {
		return ListNotificationsResult{}, err
	}

	return ListNotificationsResult{
		Items:             items,
		NextCursor:        nextCursor,
		HasMore:           hasMore,
		UnreadCount:       sum.UnreadCount,
		UrgentUnreadCount: sum.UrgentUnreadCount,
	}, nil
}

func (s *Service) MarkRead(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, notifID idgen.ID) (bool, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	res, err := s.db.ExecContext(ctx, `
		UPDATE br_user_notifications
		SET is_read = 1, read_at = COALESCE(read_at, ?), update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND user_id = ? AND is_delete = 0`,
		now, actor, now, notifID, sc, userID,
	)
	if err != nil {
		return false, err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		// Check whether row exists & belongs to user (idempotent if already read)
		var exists int
		if qerr := s.db.QueryRowContext(ctx, `SELECT 1 FROM br_user_notifications WHERE id = ? AND site_code = ? AND user_id = ? AND is_delete = 0`, notifID, sc, userID).Scan(&exists); qerr != nil {
			return false, ErrNotFound
		}
		return false, nil
	}
	return true, nil
}

func (s *Service) BatchMarkRead(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, ids []idgen.ID) (int64, error) {
	if len(ids) == 0 || len(ids) > MaxBatchItemIDs {
		return 0, fmt.Errorf("%w: ids must contain 1..%d items", ErrInvalidInput, MaxBatchItemIDs)
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	placeholders := strings.Repeat("?,", len(ids))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, 0, len(ids)+5)
	args = append(args, now, actor, now, sc, userID)
	for _, id := range ids {
		args = append(args, id)
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE br_user_notifications
		SET is_read = 1, read_at = COALESCE(read_at, ?), update_by = ?, updated_at = ?
		WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND is_read = 0 AND id IN (`+placeholders+`)`,
		args...,
	)
	if err != nil {
		return 0, err
	}
	aff, _ := res.RowsAffected()
	return aff, nil
}

func (s *Service) MarkAllRead(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, category string) (int64, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	cat := strings.ToUpper(strings.TrimSpace(category))

	query := `
		UPDATE br_user_notifications
		SET is_read = 1, read_at = COALESCE(read_at, ?), update_by = ?, updated_at = ?
		WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND is_read = 0`
	args := []any{now, actor, now, sc, userID}
	if cat != "" && cat != "ALL" {
		if !IsValidCategory(cat) {
			return 0, fmt.Errorf("%w: invalid category", ErrInvalidInput)
		}
		query += " AND category = ?"
		args = append(args, cat)
	}
	res, err := s.db.ExecContext(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	aff, _ := res.RowsAffected()
	return aff, nil
}

// SoftDeleteOne logically deletes one player notification (strict §1.5 is_delete=1, NEVER physical DELETE).
func (s *Service) SoftDeleteOne(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, notifID idgen.ID) (bool, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	res, err := s.db.ExecContext(ctx, `
		UPDATE br_user_notifications
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND user_id = ? AND is_delete = 0`,
		actor, now, notifID, sc, userID,
	)
	if err != nil {
		return false, err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return false, ErrNotFound
	}
	return true, nil
}

func (s *Service) BatchSoftDelete(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, ids []idgen.ID) (int64, error) {
	if len(ids) == 0 || len(ids) > MaxBatchItemIDs {
		return 0, fmt.Errorf("%w: ids must contain 1..%d items", ErrInvalidInput, MaxBatchItemIDs)
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	placeholders := strings.Repeat("?,", len(ids))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, 0, len(ids)+4)
	args = append(args, actor, now, sc, userID)
	for _, id := range ids {
		args = append(args, id)
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE br_user_notifications
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND id IN (`+placeholders+`)`,
		args...,
	)
	if err != nil {
		return 0, err
	}
	aff, _ := res.RowsAffected()
	return aff, nil
}

func (s *Service) ClearPlayerNotifications(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, scope, category string) (int64, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	sp := strings.ToUpper(strings.TrimSpace(scope))
	if sp == "" {
		sp = ClearScopeReadOnly
	}
	if sp != ClearScopeReadOnly && sp != ClearScopeAll {
		return 0, fmt.Errorf("%w: scope must be READ_ONLY or ALL", ErrInvalidInput)
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + strings.TrimSpace(publicUID)
	query := `
		UPDATE br_user_notifications
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND user_id = ? AND is_delete = 0`
	args := []any{actor, now, sc, userID}
	if sp == ClearScopeReadOnly {
		query += " AND is_read = 1"
	}
	cat := strings.ToUpper(strings.TrimSpace(category))
	if cat != "" && cat != "ALL" {
		if !IsValidCategory(cat) {
			return 0, fmt.Errorf("%w: invalid category", ErrInvalidInput)
		}
		query += " AND category = ?"
		args = append(args, cat)
	}
	res, err := s.db.ExecContext(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	aff, _ := res.RowsAffected()
	return aff, nil
}

// =========================================================================
// PART 2: PUBLIC & USER POPUPS + DISMISSAL
// =========================================================================

func (s *Service) ListPublicPopups(ctx context.Context, siteCode, locale string) (PublicPopupsResponse, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" {
		return PublicPopupsResponse{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	loc := strings.TrimSpace(locale)
	if loc == "" {
		loc = "en"
	}
	now := s.clock().UTC()
	cacheKey := sc + ":" + loc

	s.cacheMu.RLock()
	if ent, ok := s.popupCache[cacheKey]; ok && now.Before(ent.expiresAt) {
		s.cacheMu.RUnlock()
		return ent.resp, nil
	}
	s.cacheMu.RUnlock()

	rows, err := s.db.QueryContext(ctx, `
		SELECT id, popup_code, popup_kind, target_scope, title_en, title_i18n,
		       body_en, body_i18n, cta_label_en, cta_label_i18n, image_url,
		       redirect_route, display_frequency, priority, starts_at, ends_at
		FROM mkt_cms_popups
		WHERE site_code = ? AND status = 'PUBLISHED' AND is_delete = 0
		  AND target_scope = 'ALL_USERS'
		  AND starts_at <= ? AND ends_at >= ?
		ORDER BY priority ASC, id DESC LIMIT 5`,
		sc, now, now,
	)
	if err != nil {
		return PublicPopupsResponse{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]PublicPopup, 0, 5)
	for rows.Next() {
		p, serr := s.scanPublicPopup(rows, loc)
		if serr != nil {
			return PublicPopupsResponse{}, serr
		}
		items = append(items, p)
	}
	if err := rows.Err(); err != nil {
		return PublicPopupsResponse{}, err
	}

	resp := PublicPopupsResponse{
		Items:         items,
		SiteCode:      sc,
		SiteLocalDate: s.siteLocalDate(ctx, sc, now),
		ServerTimeUTC: now,
	}
	s.cacheMu.Lock()
	s.popupCache[cacheKey] = publicPopupCacheEntry{resp: resp, expiresAt: now.Add(60 * time.Second)}
	s.cacheMu.Unlock()
	return resp, nil
}

func (s *Service) ListUserPopups(ctx context.Context, siteCode string, userID idgen.ID, locale string) (PublicPopupsResponse, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	loc := strings.TrimSpace(locale)
	if loc == "" {
		loc = "en"
	}
	now := s.clock().UTC()
	localDate := s.siteLocalDate(ctx, sc, now)

	rows, err := s.db.QueryContext(ctx, `
		SELECT p.id, p.popup_code, p.popup_kind, p.target_scope, p.title_en, p.title_i18n,
		       p.body_en, p.body_i18n, p.cta_label_en, p.cta_label_i18n, p.image_url,
		       p.redirect_route, p.display_frequency, p.priority, p.starts_at, p.ends_at
		FROM mkt_cms_popups p
		WHERE p.site_code = ? AND p.status = 'PUBLISHED' AND p.is_delete = 0
		  AND p.starts_at <= ? AND p.ends_at >= ?
		  AND (
		      p.target_scope IN ('ALL_USERS','LOGGED_IN')
		      OR EXISTS (
		          SELECT 1 FROM mkt_cms_popup_targets t
		          WHERE t.popup_id = p.id AND t.user_id = ? AND t.is_delete = 0
		      )
		  )
		  AND NOT EXISTS (
		      SELECT 1 FROM mkt_cms_popup_dismissals d
		      WHERE d.popup_id = p.id AND d.user_id = ? AND d.is_delete = 0
		        AND d.dismiss_bucket = CASE WHEN p.display_frequency = 'DAILY_ONCE' THEN ? ELSE 'ONCE' END
		  )
		ORDER BY p.priority ASC, p.id DESC LIMIT 5`,
		sc, now, now, userID, userID, localDate,
	)
	if err != nil {
		return PublicPopupsResponse{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]PublicPopup, 0, 5)
	for rows.Next() {
		p, serr := s.scanPublicPopup(rows, loc)
		if serr != nil {
			return PublicPopupsResponse{}, serr
		}
		items = append(items, p)
	}
	if err := rows.Err(); err != nil {
		return PublicPopupsResponse{}, err
	}
	return PublicPopupsResponse{
		Items:         items,
		SiteCode:      sc,
		SiteLocalDate: localDate,
		ServerTimeUTC: now,
	}, nil
}

func (s *Service) DismissUserPopup(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, popupID idgen.ID) (string, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	var freq string
	err := s.db.QueryRowContext(ctx, `
		SELECT display_frequency FROM mkt_cms_popups
		WHERE id = ? AND site_code = ? AND is_delete = 0`,
		popupID, sc,
	).Scan(&freq)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", ErrNotFound
		}
		return "", err
	}
	bucket := PopupFreqOnce
	if freq == PopupFreqDailyOnce {
		bucket = s.siteLocalDate(ctx, sc, now)
	}
	actor := "usr:" + strings.TrimSpace(publicUID)
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO mkt_cms_popup_dismissals (
			popup_id, user_id, dismiss_bucket, site_code, dismissed_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE is_delete = 0, dismissed_at = VALUES(dismissed_at), update_by = VALUES(update_by), updated_at = VALUES(updated_at)`,
		popupID, userID, bucket, sc, now, actor, actor, now, now,
	)
	if err != nil {
		return "", err
	}
	return bucket, nil
}

// =========================================================================
// PART 3: ADMIN CMS POPUPS & PROACTIVE PLAYER INBOX CENTER
// =========================================================================

func (s *Service) ListAdminPopups(ctx context.Context, ac adminauth.AuthContext, siteCode, status, kind string) ([]AdminPopup, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return nil, ErrForbidden
	}
	var where []string
	var args []any
	where = append(where, "site_code = ?", "is_delete = 0")
	args = append(args, sc)
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" && st != "ALL" {
		where = append(where, "status = ?")
		args = append(args, st)
	}
	if kd := strings.ToUpper(strings.TrimSpace(kind)); kd != "" && kd != "ALL" {
		where = append(where, "popup_kind = ?")
		args = append(args, kd)
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, site_code, popup_code, popup_kind, target_scope,
		       title_en, title_i18n, body_en, body_i18n, cta_label_en, cta_label_i18n,
		       image_url, redirect_route, display_frequency, priority,
		       starts_at, ends_at, status, sync_to_inbox, version, updated_at
		FROM mkt_cms_popups
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY FIELD(status,'PUBLISHED','DRAFT','ARCHIVED'), priority ASC, id DESC LIMIT 100`,
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]AdminPopup, 0, 16)
	ids := make([]idgen.ID, 0, 16)
	for rows.Next() {
		p, serr := s.scanAdminPopup(rows)
		if serr != nil {
			return nil, serr
		}
		items = append(items, p)
		ids = append(ids, p.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) > 0 {
		s.hydrateAdminPopupStats(ctx, items, ids)
	}
	return items, nil
}

func (s *Service) hydrateAdminPopupStats(ctx context.Context, items []AdminPopup, ids []idgen.ID) {
	placeholders := strings.Repeat("?,", len(ids))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, 0, len(ids))
	for _, id := range ids {
		args = append(args, id)
	}
	idxByID := make(map[idgen.ID]int, len(items))
	for i := range items {
		idxByID[items[i].ID] = i
	}
	// Load dismissal counts
	if rows, err := s.db.QueryContext(ctx, `
		SELECT popup_id, COUNT(DISTINCT user_id)
		FROM mkt_cms_popup_dismissals
		WHERE is_delete = 0 AND popup_id IN (`+placeholders+`)
		GROUP BY popup_id`, args...); err == nil {
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var pid idgen.ID
			var cnt int
			if rows.Scan(&pid, &cnt) == nil {
				if idx, ok := idxByID[pid]; ok {
					items[idx].DismissalCount = cnt
				}
			}
		}
	}
	// Load target public_uids for TARGETED popups
	if rows, err := s.db.QueryContext(ctx, `
		SELECT t.popup_id, u.public_uid
		FROM mkt_cms_popup_targets t
		INNER JOIN bd_users u ON u.id = t.user_id
		WHERE t.is_delete = 0 AND t.popup_id IN (`+placeholders+`)
		ORDER BY t.popup_id ASC, u.public_uid ASC`, args...); err == nil {
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var pid idgen.ID
			var uid string
			if rows.Scan(&pid, &uid) == nil {
				if idx, ok := idxByID[pid]; ok {
					items[idx].TargetUIDs = append(items[idx].TargetUIDs, uid)
					items[idx].TargetCount = len(items[idx].TargetUIDs)
				}
			}
		}
	}
}

func (s *Service) resolvePublicUIDsTx(ctx context.Context, tx *sql.Tx, siteCode string, rawUIDs []string) ([]idgen.ID, []string, error) {
	uids := normalizeUIDList(rawUIDs)
	if len(uids) == 0 {
		return nil, nil, nil
	}
	if len(uids) > MaxBatchTargetUI {
		return nil, nil, fmt.Errorf("%w: target_uids cannot exceed %d", ErrInvalidInput, MaxBatchTargetUI)
	}
	placeholders := strings.Repeat("?,", len(uids))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, 0, len(uids)+1)
	args = append(args, siteCode)
	for _, u := range uids {
		args = append(args, u)
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT id, public_uid FROM bd_users
		WHERE site_code = ? AND is_delete = 0 AND public_uid IN (`+placeholders+`)`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = rows.Close() }()

	found := make(map[string]idgen.ID, len(uids))
	for rows.Next() {
		var uid idgen.ID
		var pub string
		if serr := rows.Scan(&uid, &pub); serr != nil {
			return nil, nil, serr
		}
		found[strings.ToUpper(strings.TrimSpace(pub))] = uid
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	var missing []string
	resolvedIDs := make([]idgen.ID, 0, len(uids))
	for _, u := range uids {
		if id, ok := found[u]; ok {
			resolvedIDs = append(resolvedIDs, id)
		} else {
			missing = append(missing, u)
		}
	}
	if len(missing) > 0 {
		return nil, nil, fmt.Errorf("%w: %s", ErrUnknownTargets, strings.Join(missing, ", "))
	}
	return resolvedIDs, uids, nil
}

func validateRelativeImagePath(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", nil
	}
	if len(v) > 255 || strings.Contains(v, "://") || strings.Contains(v, "..") || strings.HasPrefix(v, "/") {
		return "", fmt.Errorf("%w: image_url must be a relative storage path (perm/...)", ErrInvalidInput)
	}
	return v, nil
}

func (s *Service) CreateAdminPopup(ctx context.Context, ac adminauth.AuthContext, req UpsertPopupRequest, requestID string) (AdminPopup, error) {
	sc := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return AdminPopup{}, ErrForbidden
	}
	st, err := s.getSiteInfo(ctx, sc)
	if err != nil {
		return AdminPopup{}, err
	}
	kind := strings.ToUpper(strings.TrimSpace(req.PopupKind))
	scope := strings.ToUpper(strings.TrimSpace(req.TargetScope))
	freq := strings.ToUpper(strings.TrimSpace(req.DisplayFrequency))
	if freq == "" {
		freq = PopupFreqOnce
	}
	if !IsValidPopupKind(kind) || !IsValidPopupScope(scope) || !IsValidPopupFreq(freq) {
		return AdminPopup{}, fmt.Errorf("%w: invalid popup_kind, target_scope or display_frequency", ErrInvalidInput)
	}
	route, err := ValidateWhitelistRoute(req.RedirectRoute)
	if err != nil {
		return AdminPopup{}, err
	}
	imgPath, err := validateRelativeImagePath(req.ImageURL)
	if err != nil {
		return AdminPopup{}, err
	}
	startsAt, err := parseFlexibleTimestamp(req.StartsAt, st.IANATimezone)
	if err != nil {
		return AdminPopup{}, err
	}
	endsAt, err := parseFlexibleTimestamp(req.EndsAt, st.IANATimezone)
	if err != nil {
		return AdminPopup{}, err
	}
	if !endsAt.After(startsAt) {
		return AdminPopup{}, fmt.Errorf("%w: ends_at must be after starts_at", ErrInvalidInput)
	}
	titleMap := normalizeI18nMap(req.TitleI18n, req.TitleEN)
	bodyMap := normalizeI18nMap(req.BodyI18n, req.BodyEN)
	ctaMap := normalizeI18nMap(req.CTALabelI18n, req.CTALabelEN)
	titleEN := strings.TrimSpace(req.TitleEN)
	if titleEN == "" {
		titleEN = pickLocalized(titleMap, "en", "")
	}
	bodyEN := strings.TrimSpace(req.BodyEN)
	if bodyEN == "" {
		bodyEN = pickLocalized(bodyMap, "en", "")
	}
	if titleEN == "" || bodyEN == "" {
		return AdminPopup{}, fmt.Errorf("%w: title and body are required", ErrInvalidInput)
	}
	ctaEN := strings.TrimSpace(req.CTALabelEN)
	if ctaEN == "" {
		ctaEN = pickLocalized(ctaMap, "en", "")
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	popupID, err := s.idGen.NextID()
	if err != nil {
		return AdminPopup{}, err
	}
	popupCode := strings.ToUpper(strings.TrimSpace(req.PopupCode))
	if popupCode == "" {
		popupCode = generateCode("POP-"+sc, now)
	}
	prio := req.Priority
	if prio <= 0 {
		prio = 100
	}
	syncFlag := 0
	if req.SyncToInbox {
		syncFlag = 1
	}
	actor := ac.Operator.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminPopup{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var targetIDs []idgen.ID
	if scope == PopupScopeTargeted {
		targetIDs, _, err = s.resolvePublicUIDsTx(ctx, tx, sc, req.TargetUIDs)
		if err != nil {
			return AdminPopup{}, err
		}
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO mkt_cms_popups (
			id, site_code, popup_code, popup_kind, target_scope,
			title_en, title_i18n, body_en, body_i18n, cta_label_en, cta_label_i18n,
			image_url, redirect_route, display_frequency, priority,
			starts_at, ends_at, status, sync_to_inbox, version,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, 1, 0, ?, ?, ?, ?)`,
		popupID, sc, popupCode, kind, scope,
		titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"),
		ctaEN, mustMarshalJSON(ctaMap, "{}"), imgPath, route, freq, prio,
		startsAt, endsAt, syncFlag, actor, actor, now, now,
	); err != nil {
		if isMySQLDup(err) {
			return AdminPopup{}, fmt.Errorf("%w: duplicate popup_code", ErrInvalidInput)
		}
		return AdminPopup{}, err
	}

	for _, uid := range targetIDs {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_cms_popup_targets (
				popup_id, user_id, site_code, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
			popupID, uid, sc, actor, actor, now, now,
		); err != nil {
			return AdminPopup{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return AdminPopup{}, err
	}
	s.recordAudit(ctx, ac, sc, "CMS_POPUP_CREATE", "MKT_CMS_POPUP", popupID.String(), requestID, map[string]any{
		"popup_code":   popupCode,
		"target_scope": scope,
		"target_count": len(targetIDs),
	})
	return s.getAdminPopupByID(ctx, sc, popupID)
}

func (s *Service) UpdateAdminPopup(ctx context.Context, ac adminauth.AuthContext, popupID idgen.ID, req UpsertPopupRequest, requestID string) (AdminPopup, error) {
	sc := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return AdminPopup{}, ErrForbidden
	}
	st, err := s.getSiteInfo(ctx, sc)
	if err != nil {
		return AdminPopup{}, err
	}
	kind := strings.ToUpper(strings.TrimSpace(req.PopupKind))
	scope := strings.ToUpper(strings.TrimSpace(req.TargetScope))
	freq := strings.ToUpper(strings.TrimSpace(req.DisplayFrequency))
	if !IsValidPopupKind(kind) || !IsValidPopupScope(scope) || !IsValidPopupFreq(freq) {
		return AdminPopup{}, fmt.Errorf("%w: invalid popup fields", ErrInvalidInput)
	}
	route, err := ValidateWhitelistRoute(req.RedirectRoute)
	if err != nil {
		return AdminPopup{}, err
	}
	imgPath, err := validateRelativeImagePath(req.ImageURL)
	if err != nil {
		return AdminPopup{}, err
	}
	startsAt, err := parseFlexibleTimestamp(req.StartsAt, st.IANATimezone)
	if err != nil {
		return AdminPopup{}, err
	}
	endsAt, err := parseFlexibleTimestamp(req.EndsAt, st.IANATimezone)
	if err != nil {
		return AdminPopup{}, err
	}
	if !endsAt.After(startsAt) {
		return AdminPopup{}, fmt.Errorf("%w: ends_at must be after starts_at", ErrInvalidInput)
	}
	titleMap := normalizeI18nMap(req.TitleI18n, req.TitleEN)
	bodyMap := normalizeI18nMap(req.BodyI18n, req.BodyEN)
	ctaMap := normalizeI18nMap(req.CTALabelI18n, req.CTALabelEN)
	titleEN := strings.TrimSpace(req.TitleEN)
	if titleEN == "" {
		titleEN = pickLocalized(titleMap, "en", "")
	}
	bodyEN := strings.TrimSpace(req.BodyEN)
	if bodyEN == "" {
		bodyEN = pickLocalized(bodyMap, "en", "")
	}
	if titleEN == "" || bodyEN == "" {
		return AdminPopup{}, fmt.Errorf("%w: title and body are required", ErrInvalidInput)
	}
	ctaEN := strings.TrimSpace(req.CTALabelEN)
	if ctaEN == "" {
		ctaEN = pickLocalized(ctaMap, "en", "")
	}
	prio := req.Priority
	if prio <= 0 {
		prio = 100
	}
	syncFlag := 0
	if req.SyncToInbox {
		syncFlag = 1
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminPopup{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var curStatus string
	var curVer uint64
	if err := tx.QueryRowContext(ctx, `
		SELECT status, version FROM mkt_cms_popups
		WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
		popupID, sc,
	).Scan(&curStatus, &curVer); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminPopup{}, ErrNotFound
		}
		return AdminPopup{}, err
	}
	if req.ExpectedVersion > 0 && req.ExpectedVersion != curVer {
		return AdminPopup{}, ErrVersionConflict
	}
	if curStatus == PopupStatusPublished {
		if err := validateRequiredSiteLocales(st, titleMap, bodyMap); err != nil {
			return AdminPopup{}, err
		}
	}

	var targetIDs []idgen.ID
	if scope == PopupScopeTargeted {
		targetIDs, _, err = s.resolvePublicUIDsTx(ctx, tx, sc, req.TargetUIDs)
		if err != nil {
			return AdminPopup{}, err
		}
		if curStatus == PopupStatusPublished && len(targetIDs) == 0 {
			return AdminPopup{}, fmt.Errorf("%w: published TARGETED popup requires at least 1 valid target", ErrInvalidInput)
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_cms_popups
		SET popup_kind = ?, target_scope = ?, title_en = ?, title_i18n = ?,
		    body_en = ?, body_i18n = ?, cta_label_en = ?, cta_label_i18n = ?,
		    image_url = ?, redirect_route = ?, display_frequency = ?, priority = ?,
		    starts_at = ?, ends_at = ?, sync_to_inbox = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND is_delete = 0`,
		kind, scope, titleEN, mustMarshalJSON(titleMap, "{}"),
		bodyEN, mustMarshalJSON(bodyMap, "{}"), ctaEN, mustMarshalJSON(ctaMap, "{}"),
		imgPath, route, freq, prio, startsAt, endsAt, syncFlag,
		actor, now, popupID, sc,
	); err != nil {
		return AdminPopup{}, err
	}

	// Soft-replace target list (no physical DELETE)
	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_cms_popup_targets
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE popup_id = ? AND is_delete = 0`, actor, now, popupID); err != nil {
		return AdminPopup{}, err
	}
	for _, uid := range targetIDs {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_cms_popup_targets (
				popup_id, user_id, site_code, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, 0, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE is_delete = 0, update_by = VALUES(update_by), updated_at = VALUES(updated_at)`,
			popupID, uid, sc, actor, actor, now, now,
		); err != nil {
			return AdminPopup{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return AdminPopup{}, err
	}
	s.invalidatePopupCache(sc)
	s.recordAudit(ctx, ac, sc, "CMS_POPUP_UPDATE", "MKT_CMS_POPUP", popupID.String(), requestID, map[string]any{
		"target_scope": scope,
		"target_count": len(targetIDs),
	})
	return s.getAdminPopupByID(ctx, sc, popupID)
}

func (s *Service) PublishAdminPopup(ctx context.Context, ac adminauth.AuthContext, siteCode string, popupID idgen.ID, requestID string) (AdminPopup, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return AdminPopup{}, ErrForbidden
	}
	st, err := s.getSiteInfo(ctx, sc)
	if err != nil {
		return AdminPopup{}, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminPopup{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var popupCode, kind, scope, titleEN, bodyEN, route, status string
	var rawTitle, rawBody []byte
	var startsAt, endsAt time.Time
	var syncInbox int
	if err := tx.QueryRowContext(ctx, `
		SELECT popup_code, popup_kind, target_scope, title_en, title_i18n, body_en, body_i18n,
		       redirect_route, starts_at, ends_at, status, sync_to_inbox
		FROM mkt_cms_popups
		WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
		popupID, sc,
	).Scan(&popupCode, &kind, &scope, &titleEN, &rawTitle, &bodyEN, &rawBody, &route, &startsAt, &endsAt, &status, &syncInbox); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminPopup{}, ErrNotFound
		}
		return AdminPopup{}, err
	}
	if !endsAt.After(startsAt) {
		return AdminPopup{}, fmt.Errorf("%w: ends_at must be after starts_at", ErrInvalidInput)
	}
	var titleMap, bodyMap map[string]string
	_ = json.Unmarshal(rawTitle, &titleMap)
	_ = json.Unmarshal(rawBody, &bodyMap)
	titleMap = normalizeI18nMap(titleMap, titleEN)
	bodyMap = normalizeI18nMap(bodyMap, bodyEN)
	if err := validateRequiredSiteLocales(st, titleMap, bodyMap); err != nil {
		return AdminPopup{}, err
	}

	var targetUserIDs []idgen.ID
	var targetPublicUIDs []string
	if scope == PopupScopeTargeted {
		rows, qerr := tx.QueryContext(ctx, `
			SELECT t.user_id, u.public_uid
			FROM mkt_cms_popup_targets t
			INNER JOIN bd_users u ON u.id = t.user_id AND u.is_delete = 0
			WHERE t.popup_id = ? AND t.is_delete = 0`, popupID)
		if qerr != nil {
			return AdminPopup{}, qerr
		}
		for rows.Next() {
			var uid idgen.ID
			var pub string
			if serr := rows.Scan(&uid, &pub); serr != nil {
				_ = rows.Close()
				return AdminPopup{}, serr
			}
			targetUserIDs = append(targetUserIDs, uid)
			targetPublicUIDs = append(targetPublicUIDs, pub)
		}
		_ = rows.Close()
		if len(targetUserIDs) == 0 {
			return AdminPopup{}, fmt.Errorf("%w: TARGETED popup must have at least 1 valid target", ErrInvalidInput)
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE mkt_cms_popups
		SET status = 'PUBLISHED', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND is_delete = 0`,
		actor, now, popupID, sc,
	); err != nil {
		return AdminPopup{}, err
	}

	// Optional one-click sync to player inbox (idempotent per popup_id so re-publish never spams)
	needNotifyBus := false
	if syncInbox == 1 {
		prio := PriorityNormal
		if kind == PopupKindMaintenance {
			prio = PriorityUrgent
		}
		idemKey := "popup_sync:" + popupID.String()
		var existingBatch int
		if qerr := tx.QueryRowContext(ctx, `SELECT 1 FROM mkt_player_message_batches WHERE idempotency_key = ?`, idemKey).Scan(&existingBatch); errors.Is(qerr, sql.ErrNoRows) {
			batchID, berr := s.idGen.NextID()
			if berr != nil {
				return AdminPopup{}, berr
			}
			batchNo := generateCode("PMB-"+sc, now)
			if scope == PopupScopeTargeted {
				if _, err := tx.ExecContext(ctx, `
					INSERT INTO mkt_player_message_batches (
						id, batch_no, site_code, send_scope, category, priority,
						title_en, title_i18n, body_en, body_i18n, action_route,
						source_popup_id, target_uids_json, target_count, delivered_count, status,
						idempotency_key, is_delete, create_by, update_by, created_at, updated_at
					) VALUES (?, ?, ?, 'BATCH_UIDS', 'SYSTEM', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, 0, ?, ?, ?, ?)`,
					batchID, batchNo, sc, prio,
					titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"), route,
					popupID, mustMarshalJSON(targetPublicUIDs, "[]"), len(targetUserIDs), len(targetUserIDs),
					idemKey, actor, actor, now, now,
				); err != nil {
					return AdminPopup{}, err
				}
				for _, uid := range targetUserIDs {
					if err := s.insertPlayerNotifTx(ctx, tx, sc, uid, CategorySystem, "SYSTEM_ANNOUNCEMENT", prio, "", "", map[string]any{"popup_code": popupCode}, titleMap, bodyMap, route, nil, "POPUP", popupCode, &batchID, fmt.Sprintf("pmb:%s:u:%s", batchID.String(), uid.String()), actor, now); err != nil {
						return AdminPopup{}, err
					}
				}
			} else {
				var activeUsers int
				_ = tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM bd_users WHERE site_code = ? AND is_delete = 0`, sc).Scan(&activeUsers)
				if _, err := tx.ExecContext(ctx, `
					INSERT INTO mkt_player_message_batches (
						id, batch_no, site_code, send_scope, category, priority,
						title_en, title_i18n, body_en, body_i18n, action_route,
						source_popup_id, target_uids_json, target_count, delivered_count, status,
						idempotency_key, is_delete, create_by, update_by, created_at, updated_at
					) VALUES (?, ?, ?, 'ALL_SITE_USERS', 'SYSTEM', ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, 'QUEUED', ?, 0, ?, ?, ?, ?)`,
					batchID, batchNo, sc, prio,
					titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"), route,
					popupID, activeUsers, idemKey, actor, actor, now, now,
				); err != nil {
					return AdminPopup{}, err
				}
				if err := s.enqueueBroadcastOutboxTx(ctx, tx, sc, batchID, batchNo, actor, now); err != nil {
					return AdminPopup{}, err
				}
				needNotifyBus = true
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return AdminPopup{}, err
	}
	s.invalidatePopupCache(sc)
	if needNotifyBus && s.bus != nil {
		s.bus.NotifyOutbox()
	}
	s.recordAudit(ctx, ac, sc, "CMS_POPUP_PUBLISH", "MKT_CMS_POPUP", popupID.String(), requestID, map[string]any{
		"popup_code":    popupCode,
		"sync_to_inbox": syncInbox == 1,
	})
	return s.getAdminPopupByID(ctx, sc, popupID)
}

func (s *Service) ArchiveAdminPopup(ctx context.Context, ac adminauth.AuthContext, siteCode string, popupID idgen.ID, requestID string) (AdminPopup, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return AdminPopup{}, ErrForbidden
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	res, err := s.db.ExecContext(ctx, `
		UPDATE mkt_cms_popups
		SET status = 'ARCHIVED', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND is_delete = 0`,
		actor, now, popupID, sc,
	)
	if err != nil {
		return AdminPopup{}, err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return AdminPopup{}, ErrNotFound
	}
	s.invalidatePopupCache(sc)
	s.recordAudit(ctx, ac, sc, "CMS_POPUP_ARCHIVE", "MKT_CMS_POPUP", popupID.String(), requestID, map[string]any{"popup_id": popupID.String()})
	return s.getAdminPopupByID(ctx, sc, popupID)
}

// SendPlayerMessage handles proactive Admin sends: SINGLE, BATCH_UIDS (<=200 sync), or ALL_SITE_USERS (async chunked fanout).
func (s *Service) SendPlayerMessage(ctx context.Context, ac adminauth.AuthContext, req SendPlayerMessageRequest, requestID string) (MessageBatchView, error) {
	sc := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return MessageBatchView{}, ErrForbidden
	}
	st, err := s.getSiteInfo(ctx, sc)
	if err != nil {
		return MessageBatchView{}, err
	}
	scope := strings.ToUpper(strings.TrimSpace(req.SendScope))
	if !IsValidSendScope(scope) {
		return MessageBatchView{}, fmt.Errorf("%w: send_scope must be SINGLE, BATCH_UIDS or ALL_SITE_USERS", ErrInvalidInput)
	}
	cat := strings.ToUpper(strings.TrimSpace(req.Category))
	if cat == "" {
		cat = CategorySystem
	}
	if !IsValidCategory(cat) {
		return MessageBatchView{}, fmt.Errorf("%w: invalid category", ErrInvalidInput)
	}
	prio := strings.ToUpper(strings.TrimSpace(req.Priority))
	if prio == "" {
		prio = PriorityNormal
	}
	if !IsValidPriority(prio) {
		return MessageBatchView{}, fmt.Errorf("%w: invalid priority", ErrInvalidInput)
	}
	route, err := ValidateWhitelistRoute(req.ActionRoute)
	if err != nil {
		return MessageBatchView{}, err
	}
	titleMap := normalizeI18nMap(req.TitleI18n, req.TitleEN)
	bodyMap := normalizeI18nMap(req.BodyI18n, req.BodyEN)
	if err := validateRequiredSiteLocales(st, titleMap, bodyMap); err != nil {
		return MessageBatchView{}, err
	}
	titleEN := strings.TrimSpace(req.TitleEN)
	if titleEN == "" {
		titleEN = titleMap["en"]
	}
	bodyEN := strings.TrimSpace(req.BodyEN)
	if bodyEN == "" {
		bodyEN = bodyMap["en"]
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	idemKey := strings.TrimSpace(req.IdempotencyKey)
	if idemKey == "" {
		idemKey = "manual_send:" + generateCode(sc, now)
	}

	// Idempotent replay check
	if existing, ok, err := s.getBatchByIdemKey(ctx, sc, idemKey); err == nil && ok {
		return existing, nil
	}

	batchID, err := s.idGen.NextID()
	if err != nil {
		return MessageBatchView{}, err
	}
	batchNo := generateCode("PMB-"+sc, now)

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return MessageBatchView{}, err
	}
	defer func() { _ = tx.Rollback() }()

	needNotifyBus := false
	var targetCount int
	var deliveredCount int
	var status string
	var targetUIDsJSON any = nil

	switch scope {
	case SendScopeSingle:
		resolvedIDs, cleanUIDs, rerr := s.resolvePublicUIDsTx(ctx, tx, sc, req.TargetUIDs)
		if rerr != nil {
			return MessageBatchView{}, rerr
		}
		if len(resolvedIDs) != 1 {
			return MessageBatchView{}, fmt.Errorf("%w: SINGLE send_scope requires exactly 1 public_uid", ErrInvalidInput)
		}
		targetCount = 1
		deliveredCount = 1
		status = BatchStatusCompleted
		targetUIDsJSON = mustMarshalJSON(cleanUIDs, "[]")
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_player_message_batches (
				id, batch_no, site_code, send_scope, category, priority,
				title_en, title_i18n, body_en, body_i18n, action_route,
				source_popup_id, target_uids_json, target_count, delivered_count, status,
				idempotency_key, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			batchID, batchNo, sc, scope, cat, prio,
			titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"), route,
			targetUIDsJSON, targetCount, deliveredCount, status, idemKey, actor, actor, now, now,
		); err != nil {
			return MessageBatchView{}, err
		}
		if err := s.insertPlayerNotifTx(ctx, tx, sc, resolvedIDs[0], cat, "SYSTEM_ANNOUNCEMENT", prio, "", "", map[string]any{"batch_no": batchNo}, titleMap, bodyMap, route, nil, "BATCH", batchNo, &batchID, fmt.Sprintf("pmb:%s:u:%s", batchID.String(), resolvedIDs[0].String()), actor, now); err != nil {
			return MessageBatchView{}, err
		}

	case SendScopeBatchUIDs:
		resolvedIDs, cleanUIDs, rerr := s.resolvePublicUIDsTx(ctx, tx, sc, req.TargetUIDs)
		if rerr != nil {
			return MessageBatchView{}, rerr
		}
		if len(resolvedIDs) == 0 {
			return MessageBatchView{}, fmt.Errorf("%w: BATCH_UIDS requires at least 1 public_uid", ErrInvalidInput)
		}
		targetCount = len(resolvedIDs)
		deliveredCount = len(resolvedIDs)
		status = BatchStatusCompleted
		targetUIDsJSON = mustMarshalJSON(cleanUIDs, "[]")
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_player_message_batches (
				id, batch_no, site_code, send_scope, category, priority,
				title_en, title_i18n, body_en, body_i18n, action_route,
				source_popup_id, target_uids_json, target_count, delivered_count, status,
				idempotency_key, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			batchID, batchNo, sc, scope, cat, prio,
			titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"), route,
			targetUIDsJSON, targetCount, deliveredCount, status, idemKey, actor, actor, now, now,
		); err != nil {
			return MessageBatchView{}, err
		}
		for _, uid := range resolvedIDs {
			if err := s.insertPlayerNotifTx(ctx, tx, sc, uid, cat, "SYSTEM_ANNOUNCEMENT", prio, "", "", map[string]any{"batch_no": batchNo}, titleMap, bodyMap, route, nil, "BATCH", batchNo, &batchID, fmt.Sprintf("pmb:%s:u:%s", batchID.String(), uid.String()), actor, now); err != nil {
				return MessageBatchView{}, err
			}
		}

	case SendScopeAllSiteUsers:
		_ = tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM bd_users WHERE site_code = ? AND is_delete = 0`, sc).Scan(&targetCount)
		deliveredCount = 0
		status = BatchStatusQueued
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_player_message_batches (
				id, batch_no, site_code, send_scope, category, priority,
				title_en, title_i18n, body_en, body_i18n, action_route,
				source_popup_id, target_uids_json, target_count, delivered_count, status,
				idempotency_key, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, 'QUEUED', ?, 0, ?, ?, ?, ?)`,
			batchID, batchNo, sc, scope, cat, prio,
			titleEN, mustMarshalJSON(titleMap, "{}"), bodyEN, mustMarshalJSON(bodyMap, "{}"), route,
			targetCount, idemKey, actor, actor, now, now,
		); err != nil {
			return MessageBatchView{}, err
		}
		if err := s.enqueueBroadcastOutboxTx(ctx, tx, sc, batchID, batchNo, actor, now); err != nil {
			return MessageBatchView{}, err
		}
		needNotifyBus = true
	}

	if err := tx.Commit(); err != nil {
		return MessageBatchView{}, err
	}
	if needNotifyBus && s.bus != nil {
		s.bus.NotifyOutbox()
	}
	s.recordAudit(ctx, ac, sc, "CMS_PLAYER_MESSAGE_SEND", "MKT_PLAYER_MESSAGE_BATCH", batchID.String(), requestID, map[string]any{
		"batch_no":     batchNo,
		"send_scope":   scope,
		"target_count": targetCount,
	})
	return s.getBatchByID(ctx, sc, batchID)
}

func (s *Service) ListAdminMessageBatches(ctx context.Context, ac adminauth.AuthContext, siteCode string, limit int) (ListBatchesResult, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" || !ac.Operator.CanAccessSite(sc) {
		return ListBatchesResult{}, ErrForbidden
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, batch_no, site_code, send_scope, category, priority,
		       title_en, title_i18n, body_en, body_i18n, action_route,
		       source_popup_id, target_uids_json, target_count, delivered_count,
		       status, create_by, created_at
		FROM mkt_player_message_batches
		WHERE site_code = ? AND is_delete = 0
		ORDER BY id DESC LIMIT ?`, sc, limit)
	if err != nil {
		return ListBatchesResult{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]MessageBatchView, 0, 16)
	for rows.Next() {
		b, serr := scanMessageBatch(rows)
		if serr != nil {
			return ListBatchesResult{}, serr
		}
		items = append(items, b)
	}
	if err := rows.Err(); err != nil {
		return ListBatchesResult{}, err
	}
	return ListBatchesResult{
		Items:     items,
		AutoRules: StandardAutoRules(),
	}, nil
}

// =========================================================================
// PART 4: ASYNC EVENTBUS CONSUMERS (ZERO IMPACT ON MAIN TRANSACTIONS)
// =========================================================================

func (s *Service) handleBusinessEvent(ctx context.Context, ev eventbus.Event) error {
	var payload map[string]any
	dec := json.NewDecoder(strings.NewReader(string(ev.PayloadJSON)))
	dec.UseNumber()
	if err := dec.Decode(&payload); err != nil {
		return nil // Malformed legacy payload: skip without poisoning retry queue
	}

	userID, ok := extractID(payload, "user_id")
	if !ok || userID == 0 {
		// Backward compatibility for historical test events without user_id
		return nil
	}
	siteCode := strings.ToUpper(strings.TrimSpace(ev.SiteCode))
	if siteCode == "" {
		siteCode = strings.ToUpper(strings.TrimSpace(extractString(payload, "site_code")))
	}
	if siteCode == "" {
		return nil
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	idemKey := fmt.Sprintf("evt:%s:%s", ev.EventType, ev.ID.String())

	var (
		category     string
		priority     = PriorityNormal
		titleKey     string
		bodyKey      string
		actionRoute  string
		actionParams map[string]any
		refType      string
		refID        string
		safeParams   = make(map[string]any)
	)

	switch ev.EventType {
	case EventShortageChoiceRequired:
		category = CategoryActionRequired
		priority = PriorityUrgent
		titleKey = "notif.tpl.shortageChoice.title"
		bodyKey = "notif.tpl.shortageChoice.body"
		parcelID := extractString(payload, "parcel_id")
		parcelRef := extractString(payload, "parcel_ref")
		if parcelRef == "" {
			parcelRef = parcelID
		}
		actionRoute = "/orders?tab=shipping&shortage_parcel_id=" + url.QueryEscape(parcelID)
		actionParams = map[string]any{"tab": "shipping", "parcel_id": parcelID, "open_shortage": true}
		refType = "PARCEL"
		refID = parcelRef
		safeParams["parcel_ref"] = parcelRef
		safeParams["sku_name"] = extractString(payload, "sku_name")
		safeParams["payable_no"] = extractString(payload, "payable_no")
		safeParams["amount_minor"] = extractString(payload, "amount_minor")
		safeParams["currency"] = extractString(payload, "currency")

	case EventCashoutLegFailed:
		category = CategoryActionRequired
		priority = PriorityUrgent
		titleKey = "notif.tpl.cashoutFailed.title"
		bodyKey = "notif.tpl.cashoutFailed.body"
		orderID := extractString(payload, "order_id")
		orderNo := extractString(payload, "order_no")
		if orderNo == "" {
			orderNo = orderID
		}
		actionRoute = "/orders?tab=cashout&order_id=" + url.QueryEscape(orderID)
		actionParams = map[string]any{"tab": "cashout", "order_id": orderID}
		refType = "BUYBACK_ORDER"
		refID = orderNo
		safeParams["order_no"] = orderNo
		safeParams["rail"] = extractString(payload, "rail")
		safeParams["net_minor"] = extractString(payload, "net_minor")
		safeParams["currency"] = extractString(payload, "currency")

	case EventParcelShipped:
		category = CategoryOrder
		titleKey = "notif.tpl.parcelShipped.title"
		bodyKey = "notif.tpl.parcelShipped.body"
		parcelID := extractString(payload, "parcel_id")
		parcelRef := extractString(payload, "parcel_ref")
		if parcelRef == "" {
			parcelRef = ev.AggregateID
		}
		actionRoute = "/orders?tab=shipping&parcel_id=" + url.QueryEscape(parcelID)
		actionParams = map[string]any{"tab": "shipping", "parcel_id": parcelID}
		refType = "PARCEL"
		refID = parcelRef
		safeParams["parcel_ref"] = parcelRef
		safeParams["carrier_code"] = extractString(payload, "carrier_code")
		safeParams["tracking_no"] = extractString(payload, "tracking_no")

	case EventShortageCompensated:
		category = CategoryOrder
		titleKey = "notif.tpl.shortageComp.title"
		bodyKey = "notif.tpl.shortageComp.body"
		parcelID := extractString(payload, "parcel_id")
		payableNo := extractString(payload, "payable_no")
		if payableNo == "" {
			payableNo = ev.AggregateID
		}
		actionRoute = "/orders?tab=shipping"
		actionParams = map[string]any{"tab": "shipping", "parcel_id": parcelID}
		refType = "COMPENSATION"
		refID = payableNo
		safeParams["payable_no"] = payableNo
		safeParams["choice"] = extractString(payload, "choice")
		safeParams["amount_minor"] = extractString(payload, "amount_minor")
		safeParams["currency"] = extractString(payload, "currency")

	case EventCashoutPaid:
		category = CategoryWallet
		titleKey = "notif.tpl.cashoutPaid.title"
		bodyKey = "notif.tpl.cashoutPaid.body"
		orderID := extractString(payload, "order_id")
		orderNo := extractString(payload, "order_no")
		if orderNo == "" {
			orderNo = ev.AggregateID
		}
		actionRoute = "/orders?tab=cashout&order_id=" + url.QueryEscape(orderID)
		actionParams = map[string]any{"tab": "cashout", "order_id": orderID}
		refType = "BUYBACK_ORDER"
		refID = orderNo
		safeParams["order_no"] = orderNo
		safeParams["total_net_minor"] = extractString(payload, "total_net_minor")
		safeParams["currency"] = extractString(payload, "currency")

	case EventTopupSettled:
		category = CategoryWallet
		titleKey = "notif.tpl.topupSettled.title"
		bodyKey = "notif.tpl.topupSettled.body"
		attemptNo := extractString(payload, "attempt_no")
		if attemptNo == "" {
			attemptNo = ev.AggregateID
		}
		actionRoute = "/orders?tab=top-up"
		actionParams = map[string]any{"tab": "top-up"}
		refType = "TOPUP"
		refID = attemptNo
		safeParams["attempt_no"] = attemptNo
		safeParams["credit_amount_minor"] = extractString(payload, "credit_amount_minor")
		safeParams["currency"] = extractString(payload, "currency")

	case EventMarketingRewardGranted:
		category = CategoryReward
		titleKey = "notif.tpl.rewardGranted.title"
		bodyKey = "notif.tpl.rewardGranted.body"
		grantNo := extractString(payload, "grant_no")
		if grantNo == "" {
			grantNo = ev.AggregateID
		}
		actionRoute = "/rewards"
		actionParams = map[string]any{}
		refType = "GRANT"
		refID = grantNo
		safeParams["grant_no"] = grantNo
		safeParams["source_type"] = extractString(payload, "source_type")
		safeParams["reward_type"] = extractString(payload, "reward_type")
		safeParams["amount_minor"] = extractString(payload, "amount_minor")
		safeParams["currency"] = extractString(payload, "currency")

	default:
		return nil
	}

	if _, err := ValidateWhitelistRoute(actionRoute); err != nil {
		actionRoute = "/orders"
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if err := s.insertPlayerNotifTx(ctx, tx, siteCode, userID, category, ev.EventType, priority, titleKey, bodyKey, safeParams, nil, nil, actionRoute, actionParams, refType, refID, nil, idemKey, "sys:"+ConsumerInboxNotifier, now); err != nil {
		return err
	}
	return tx.Commit()
}

// handleBroadcastEvent fans out ALL_SITE_USERS batches in bounded 500-user chunks with strict idempotency.
func (s *Service) handleBroadcastEvent(ctx context.Context, ev eventbus.Event) error {
	var payload map[string]any
	dec := json.NewDecoder(strings.NewReader(string(ev.PayloadJSON)))
	dec.UseNumber()
	if err := dec.Decode(&payload); err != nil {
		return nil
	}
	batchID, ok := extractID(payload, "batch_id")
	if !ok || batchID == 0 {
		return nil
	}

	var batchNo, siteCode, category, priority, titleEN, bodyEN, route string
	var rawTitle, rawBody []byte
	err := s.db.QueryRowContext(ctx, `
		SELECT batch_no, site_code, category, priority, title_en, title_i18n, body_en, body_i18n, action_route
		FROM mkt_player_message_batches
		WHERE id = ? AND is_delete = 0`, batchID,
	).Scan(&batchNo, &siteCode, &category, &priority, &titleEN, &rawTitle, &bodyEN, &rawBody, &route)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	var titleMap, bodyMap map[string]string
	_ = json.Unmarshal(rawTitle, &titleMap)
	_ = json.Unmarshal(rawBody, &bodyMap)
	titleMap = normalizeI18nMap(titleMap, titleEN)
	bodyMap = normalizeI18nMap(bodyMap, bodyEN)

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "sys:" + ConsumerBroadcastFanout
	_, _ = s.db.ExecContext(ctx, `UPDATE mkt_player_message_batches SET status = 'SENDING', update_by = ?, updated_at = ? WHERE id = ?`, actor, now, batchID)

	const chunkSize = 500
	var lastUID uint64
	totalDelivered := 0
	for {
		rows, qerr := s.db.QueryContext(ctx, `
			SELECT id FROM bd_users
			WHERE site_code = ? AND is_delete = 0 AND id > ?
			ORDER BY id ASC LIMIT ?`, siteCode, lastUID, chunkSize)
		if qerr != nil {
			return qerr
		}
		userIDs := make([]idgen.ID, 0, chunkSize)
		for rows.Next() {
			var uid idgen.ID
			if serr := rows.Scan(&uid); serr != nil {
				_ = rows.Close()
				return serr
			}
			userIDs = append(userIDs, uid)
			lastUID = uint64(uid)
		}
		_ = rows.Close()
		if len(userIDs) == 0 {
			break
		}

		tx, terr := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if terr != nil {
			return terr
		}
		for _, uid := range userIDs {
			if ierr := s.insertPlayerNotifTx(ctx, tx, siteCode, uid, category, "SYSTEM_ANNOUNCEMENT", priority, "", "", map[string]any{"batch_no": batchNo}, titleMap, bodyMap, route, nil, "BATCH", batchNo, &batchID, fmt.Sprintf("pmb:%s:u:%s", batchID.String(), uid.String()), actor, now); ierr != nil {
				_ = tx.Rollback()
				return ierr
			}
		}
		if cerr := tx.Commit(); cerr != nil {
			return cerr
		}
		totalDelivered += len(userIDs)
		if len(userIDs) < chunkSize {
			break
		}
	}

	doneAt := s.clock().UTC().Truncate(time.Microsecond)
	_, err = s.db.ExecContext(ctx, `
		UPDATE mkt_player_message_batches
		SET status = 'COMPLETED', target_count = GREATEST(target_count, ?), delivered_count = ?, update_by = ?, updated_at = ?
		WHERE id = ?`, totalDelivered, totalDelivered, actor, doneAt, batchID)
	return err
}

// =========================================================================
// INTERNAL HELPERS & SCANNERS
// =========================================================================

func (s *Service) insertPlayerNotifTx(
	ctx context.Context,
	tx *sql.Tx,
	siteCode string,
	userID idgen.ID,
	category, notifType, priority, titleKey, bodyKey string,
	params map[string]any,
	titleI18n, bodyI18n map[string]string,
	actionRoute string,
	actionParams map[string]any,
	refType, refID string,
	batchID *idgen.ID,
	idemKey, actor string,
	now time.Time,
) error {
	nid, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	var titleI18nVal any
	var bodyI18nVal any
	var actionParamsVal any
	var batchIDVal any
	if len(titleI18n) > 0 {
		titleI18nVal = mustMarshalJSON(titleI18n, "{}")
	}
	if len(bodyI18n) > 0 {
		bodyI18nVal = mustMarshalJSON(bodyI18n, "{}")
	}
	if len(actionParams) > 0 {
		actionParamsVal = mustMarshalJSON(actionParams, "{}")
	}
	if batchID != nil && *batchID != 0 {
		batchIDVal = *batchID
	}
	_, err = tx.ExecContext(ctx, `
		INSERT IGNORE INTO br_user_notifications (
			id, site_code, user_id, category, notif_type, priority,
			title_key, body_key, params_json, title_i18n, body_i18n,
			action_route, action_params, ref_type, ref_id, batch_id,
			idempotency_key, is_read, read_at, expires_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 0, ?, ?, ?, ?)`,
		nid, siteCode, userID, category, notifType, priority,
		titleKey, bodyKey, mustMarshalJSON(params, "{}"), titleI18nVal, bodyI18nVal,
		actionRoute, actionParamsVal, refType, refID, batchIDVal,
		idemKey, actor, actor, now, now,
	)
	return err
}

func (s *Service) enqueueBroadcastOutboxTx(ctx context.Context, tx *sql.Tx, siteCode string, batchID idgen.ID, batchNo, actor string, now time.Time) error {
	obID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	payload := mustMarshalJSON(map[string]any{
		"batch_id":  batchID.String(),
		"batch_no":  batchNo,
		"site_code": siteCode,
	}, "{}")
	_, err = tx.ExecContext(ctx, `
		INSERT IGNORE INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type,
			idempotency_key, payload_json, occurred_at, dispatched_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'PLAYER_MESSAGE_BATCH', ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
		obID, siteCode, batchID.String(), EventPlayerBroadcastCreated,
		"outbox:player_broadcast:"+batchID.String(), payload, now, actor, actor, now, now,
	)
	return err
}

func (s *Service) recordAudit(ctx context.Context, ac adminauth.AuthContext, siteCode, action, targetType, targetID, requestID string, detail map[string]any) {
	if s.audit == nil {
		return
	}
	_ = s.audit.RecordAudit(ctx, ac.Operator, siteCode, action, targetType, targetID, requestID, nil, detail)
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanPlayerNotification(r rowScanner, locale string) (PlayerNotification, error) {
	var n PlayerNotification
	var rawParams []byte
	var rawTitleI18n, rawBodyI18n, rawActionParams sql.NullString
	var isRead int
	var readAt sql.NullTime
	if err := r.Scan(
		&n.ID, &n.SiteCode, &n.Category, &n.NotifType, &n.Priority,
		&n.TitleKey, &n.BodyKey, &rawParams, &rawTitleI18n, &rawBodyI18n,
		&n.ActionRoute, &rawActionParams, &n.RefType, &n.RefID,
		&isRead, &readAt, &n.CreatedAt,
	); err != nil {
		return PlayerNotification{}, err
	}
	n.IsRead = isRead == 1
	if readAt.Valid {
		t := readAt.Time.UTC()
		n.ReadAt = &t
	}
	n.CreatedAt = n.CreatedAt.UTC()
	n.Params = make(map[string]any)
	if len(rawParams) > 0 {
		_ = json.Unmarshal(rawParams, &n.Params)
	}
	if rawTitleI18n.Valid && rawTitleI18n.String != "" {
		_ = json.Unmarshal([]byte(rawTitleI18n.String), &n.TitleI18n)
		n.Title = pickLocalized(n.TitleI18n, locale, "")
	}
	if rawBodyI18n.Valid && rawBodyI18n.String != "" {
		_ = json.Unmarshal([]byte(rawBodyI18n.String), &n.BodyI18n)
		n.Body = pickLocalized(n.BodyI18n, locale, "")
	}
	if rawActionParams.Valid && rawActionParams.String != "" {
		_ = json.Unmarshal([]byte(rawActionParams.String), &n.ActionParams)
	}
	return n, nil
}

func (s *Service) scanPublicPopup(r rowScanner, locale string) (PublicPopup, error) {
	var p PublicPopup
	var titleEN, bodyEN, ctaEN, imgRel string
	var rawTitle, rawBody []byte
	var rawCTA sql.NullString
	if err := r.Scan(
		&p.ID, &p.PopupCode, &p.PopupKind, &p.TargetScope,
		&titleEN, &rawTitle, &bodyEN, &rawBody, &ctaEN, &rawCTA,
		&imgRel, &p.RedirectRoute, &p.DisplayFrequency, &p.Priority,
		&p.StartsAt, &p.EndsAt,
	); err != nil {
		return PublicPopup{}, err
	}
	var titleMap, bodyMap, ctaMap map[string]string
	_ = json.Unmarshal(rawTitle, &titleMap)
	_ = json.Unmarshal(rawBody, &bodyMap)
	if rawCTA.Valid && rawCTA.String != "" {
		_ = json.Unmarshal([]byte(rawCTA.String), &ctaMap)
	}
	p.Title = pickLocalized(titleMap, locale, titleEN)
	p.Body = pickLocalized(bodyMap, locale, bodyEN)
	p.CTALabel = pickLocalized(ctaMap, locale, ctaEN)
	p.ImageURL = s.resolveMediaURL(imgRel)
	p.StartsAt = p.StartsAt.UTC()
	p.EndsAt = p.EndsAt.UTC()
	return p, nil
}

func (s *Service) scanAdminPopup(r rowScanner) (AdminPopup, error) {
	var p AdminPopup
	var rawTitle, rawBody []byte
	var rawCTA sql.NullString
	var syncFlag int
	if err := r.Scan(
		&p.ID, &p.SiteCode, &p.PopupCode, &p.PopupKind, &p.TargetScope,
		&p.TitleEN, &rawTitle, &p.BodyEN, &rawBody, &p.CTALabelEN, &rawCTA,
		&p.ImageURL, &p.RedirectRoute, &p.DisplayFrequency, &p.Priority,
		&p.StartsAt, &p.EndsAt, &p.Status, &syncFlag, &p.Version, &p.UpdatedAt,
	); err != nil {
		return AdminPopup{}, err
	}
	_ = json.Unmarshal(rawTitle, &p.TitleI18n)
	_ = json.Unmarshal(rawBody, &p.BodyI18n)
	if rawCTA.Valid && rawCTA.String != "" {
		_ = json.Unmarshal([]byte(rawCTA.String), &p.CTALabelI18n)
	}
	if p.TitleI18n == nil {
		p.TitleI18n = map[string]string{}
	}
	if p.BodyI18n == nil {
		p.BodyI18n = map[string]string{}
	}
	if p.CTALabelI18n == nil {
		p.CTALabelI18n = map[string]string{}
	}
	p.ResolvedImageURL = s.resolveMediaURL(p.ImageURL)
	p.SyncToInbox = syncFlag == 1
	p.StartsAt = p.StartsAt.UTC()
	p.EndsAt = p.EndsAt.UTC()
	p.UpdatedAt = p.UpdatedAt.UTC()
	return p, nil
}

func scanMessageBatch(r rowScanner) (MessageBatchView, error) {
	var b MessageBatchView
	var rawTitle, rawBody []byte
	var srcPopup sql.NullInt64
	var rawUIDs sql.NullString
	if err := r.Scan(
		&b.ID, &b.BatchNo, &b.SiteCode, &b.SendScope, &b.Category, &b.Priority,
		&b.TitleEN, &rawTitle, &b.BodyEN, &rawBody, &b.ActionRoute,
		&srcPopup, &rawUIDs, &b.TargetCount, &b.DeliveredCount,
		&b.Status, &b.CreateBy, &b.CreatedAt,
	); err != nil {
		return MessageBatchView{}, err
	}
	_ = json.Unmarshal(rawTitle, &b.TitleI18n)
	_ = json.Unmarshal(rawBody, &b.BodyI18n)
	if srcPopup.Valid && srcPopup.Int64 > 0 {
		pid := idgen.ID(uint64(srcPopup.Int64))
		b.SourcePopupID = &pid
	}
	if rawUIDs.Valid && rawUIDs.String != "" {
		_ = json.Unmarshal([]byte(rawUIDs.String), &b.TargetUIDs)
		sort.Strings(b.TargetUIDs)
	}
	b.CreatedAt = b.CreatedAt.UTC()
	return b, nil
}

func (s *Service) getAdminPopupByID(ctx context.Context, siteCode string, id idgen.ID) (AdminPopup, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, site_code, popup_code, popup_kind, target_scope,
		       title_en, title_i18n, body_en, body_i18n, cta_label_en, cta_label_i18n,
		       image_url, redirect_route, display_frequency, priority,
		       starts_at, ends_at, status, sync_to_inbox, version, updated_at
		FROM mkt_cms_popups
		WHERE id = ? AND site_code = ? AND is_delete = 0`, id, siteCode)
	p, err := s.scanAdminPopup(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminPopup{}, ErrNotFound
		}
		return AdminPopup{}, err
	}
	list := []AdminPopup{p}
	s.hydrateAdminPopupStats(ctx, list, []idgen.ID{p.ID})
	return list[0], nil
}

func (s *Service) getBatchByID(ctx context.Context, siteCode string, id idgen.ID) (MessageBatchView, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, batch_no, site_code, send_scope, category, priority,
		       title_en, title_i18n, body_en, body_i18n, action_route,
		       source_popup_id, target_uids_json, target_count, delivered_count,
		       status, create_by, created_at
		FROM mkt_player_message_batches
		WHERE id = ? AND site_code = ? AND is_delete = 0`, id, siteCode)
	return scanMessageBatch(row)
}

func (s *Service) getBatchByIdemKey(ctx context.Context, siteCode, idemKey string) (MessageBatchView, bool, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, batch_no, site_code, send_scope, category, priority,
		       title_en, title_i18n, body_en, body_i18n, action_route,
		       source_popup_id, target_uids_json, target_count, delivered_count,
		       status, create_by, created_at
		FROM mkt_player_message_batches
		WHERE site_code = ? AND idempotency_key = ? AND is_delete = 0`, siteCode, idemKey)
	b, err := scanMessageBatch(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return MessageBatchView{}, false, nil
		}
		return MessageBatchView{}, false, err
	}
	return b, true, nil
}

func extractString(m map[string]any, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	case json.Number:
		return t.String()
	default:
		return strings.TrimSpace(fmt.Sprint(t))
	}
}

func extractID(m map[string]any, key string) (idgen.ID, bool) {
	s := extractString(m, key)
	if s == "" {
		return 0, false
	}
	u, err := strconv.ParseUint(s, 10, 64)
	if err != nil || u == 0 {
		return 0, false
	}
	return idgen.ID(u), true
}

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}
