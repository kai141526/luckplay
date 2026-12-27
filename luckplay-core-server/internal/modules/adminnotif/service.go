package adminnotif

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"regexp"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	rePlaceholder = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_]+)\s*\}\}`)
	validChannels = map[string]bool{
		"WHATSAPP": true,
		"TELEGRAM": true,
		"SLACK":    true,
		"LARK":     true,
		"EMAIL":    true,
	}
)

type Service struct {
	db           *sql.DB
	idGen        *idgen.Generator
	adminAuth    *adminauth.Service
	hubCli       HubClient
	eventBus     *eventbus.Bus
	adminBaseURL string
	clock        func() time.Time
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	adminAuth *adminauth.Service,
	hubCli HubClient,
	eventBus *eventbus.Bus,
	adminBaseURL string,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	baseURL := strings.TrimRight(strings.TrimSpace(adminBaseURL), "/")
	if baseURL == "" {
		baseURL = "https://admin.luckplay.internal"
	}
	return &Service{
		db:           db,
		idGen:        idGen,
		adminAuth:    adminAuth,
		hubCli:       hubCli,
		eventBus:     eventBus,
		adminBaseURL: baseURL,
		clock:        clock,
	}
}

// RegisterConsumers wires the S6.1 async external-channel dispatcher for ADMIN_ALERT_CREATED.
func (s *Service) RegisterConsumers(bus *eventbus.Bus) error {
	if bus == nil {
		return nil
	}
	s.eventBus = bus
	return bus.RegisterConsumer(ConsumerExternalDispatch, []string{EventTypeAdminAlertCreated}, s.handleAlertCreatedEvent)
}

// EmitAlertBestEffort persists an admin alert in a completely isolated short TX and enqueues async external dispatch.
// INVARIANT (Fail-Open for Business): NEVER takes caller's tx, recovers panics, bounds timeout to 2s,
// and NEVER returns an error that could abort or roll back core draw/cashout/shipping/cutover transactions.
func (s *Service) EmitAlertBestEffort(ctx context.Context, in EmitAlertInput) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[adminnotif] recovered panic in EmitAlertBestEffort (category=%s): %v", in.Category, r)
		}
	}()
	if s == nil || s.db == nil || s.idGen == nil {
		return
	}
	bgCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	if _, err := s.EmitAlert(bgCtx, in); err != nil {
		log.Printf("[adminnotif] best-effort emit failed (never fails business tx, category=%s ref=%s): %v", in.Category, in.RefID, err)
	}
}

// EmitAlert writes one sys_risk_alerts row + optional br_outbox_events row in its own short independent TX.
func (s *Service) EmitAlert(ctx context.Context, in EmitAlertInput) (idgen.ID, error) {
	if s.db == nil || s.idGen == nil {
		return 0, errors.New("adminnotif: service not initialized")
	}
	site := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	if site == "" {
		site = "GLOBAL"
	}
	cat := strings.ToUpper(strings.TrimSpace(in.Category))
	tplCode := strings.ToUpper(strings.TrimSpace(in.TemplateCode))
	if tplCode == "" {
		tplCode = cat
	}
	if cat == "" {
		cat = tplCode
	}
	if cat == "" {
		return 0, fmt.Errorf("%w: category or template_code required", ErrInvalidInput)
	}
	refType := strings.ToUpper(strings.TrimSpace(in.RefType))
	if refType == "" {
		refType = "SYSTEM"
	}
	refID := strings.TrimSpace(in.RefID)
	actor := strings.TrimSpace(in.Actor)
	if actor == "" {
		actor = "sys:adminnotif"
	}

	tpl, hasTpl, _ := s.getTemplateByCode(ctx, tplCode)
	sev := strings.ToUpper(strings.TrimSpace(in.Severity))
	if sev != SeverityInfo && sev != SeverityWarn && sev != SeverityCritical {
		if hasTpl {
			sev = tpl.Severity
		} else {
			sev = SeverityWarn
		}
	}

	vars := make(map[string]any, len(in.Detail)+len(in.Vars)+2)
	for k, v := range in.Detail {
		vars[k] = v
	}
	for k, v := range in.Vars {
		vars[k] = v
	}
	if refID != "" {
		if _, ok := vars["ref_id"]; !ok {
			vars["ref_id"] = refID
		}
	}
	if _, ok := vars["site_code"]; !ok {
		vars["site_code"] = site
	}

	titleSnap := fmt.Sprintf("[%s] %s", cat, refID)
	bodySnap := ""
	targetView := "ops-notifications"
	if hasTpl {
		titleSnap, bodySnap = renderTemplateCopy(tpl, "zh-Hans", vars)
		targetView = tpl.TargetView
	}

	dedupKey := strings.TrimSpace(in.DedupKey)
	if dedupKey == "" {
		dedupKey = fmt.Sprintf("%s:%s:%s", tplCode, refType, refID)
	}
	if len(dedupKey) > 128 {
		dedupKey = dedupKey[:128]
	}

	detailBytes, _ := json.Marshal(vars)
	if len(detailBytes) == 0 {
		detailBytes = []byte("{}")
	}
	var paramsBytes []byte
	if len(in.TargetParams) > 0 {
		paramsBytes, _ = json.Marshal(in.TargetParams)
	}

	alertID, err := s.idGen.NextID()
	if err != nil {
		return 0, err
	}
	outboxID, err := s.idGen.NextID()
	if err != nil {
		return 0, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	// Serialize competing scanners on the specific dead letter. A completed
	// notification and its outbox entry are committed before another instance checks.
	if refType == "SCHEDULED_TASK" && cat == "DEADLINE_FAILED" {
		var locked string
		err = tx.QueryRowContext(ctx, "SELECT id FROM sys_scheduled_tasks WHERE id=? AND site_code=? AND status='DEAD_LETTER' AND CONCAT('deadline:',id,':',version)=? FOR UPDATE", refID, site, dedupKey).Scan(&locked)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}
		var existing idgen.ID
		err = tx.QueryRowContext(ctx, "SELECT id FROM sys_risk_alerts WHERE site_code=? AND dedup_key=? LIMIT 1", site, dedupKey).Scan(&existing)
		if err == nil {
			return existing, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return 0, err
		}
	}
	_, err = tx.ExecContext(ctx, `
  INSERT INTO sys_risk_alerts (
			id, site_code, category, template_code, severity, ref_type, ref_id,
			title_snapshot, body_snapshot, target_view, target_params_json, dedup_key,
			detail_json, status, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 0, ?, ?, ?, ?)`,
		uint64(alertID), site, cat, tplCode, sev, refType, refID,
		truncateString(titleSnap, 255), bodySnap, targetView, nullableJSON(paramsBytes), dedupKey,
		string(detailBytes), actor, actor, now, now,
	)
	if err != nil {
		return 0, err
	}

	evPayload, _ := json.Marshal(alertEventPayload{
		AlertID:      alertID.String(),
		SiteCode:     site,
		TemplateCode: tplCode,
		Severity:     sev,
		RefID:        refID,
		DedupKey:     dedupKey,
	})
	_, err = tx.ExecContext(ctx, `
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, created_at
		) VALUES (?, ?, 'ADMIN_ALERT', ?, ?, ?, ?, ?, ?)`,
		uint64(outboxID), site, alertID.String(), EventTypeAdminAlertCreated,
		"admin_alert:"+alertID.String(), string(evPayload), now, now,
	)
	if err != nil {
		return 0, err
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	if s.eventBus != nil {
		s.eventBus.NotifyOutbox()
	}
	return alertID, nil
}

// GetSummary returns lightweight unread & critical counts for the sticky topbar bell (polled every ~30s).
func (s *Service) GetSummary(ctx context.Context, ac adminauth.AuthContext, siteCode string) (NotificationSummaryDTO, error) {
	items, err := s.loadVisibleAlerts(ctx, ac, ListNotificationsFilter{
		SiteCode: siteCode,
		Limit:    500,
	})
	if err != nil {
		return NotificationSummaryDTO{}, err
	}
	var out NotificationSummaryDTO
	out.TotalCount = len(items)
	for _, it := range items {
		if !it.ReadByMe {
			out.UnreadCount++
		}
		if it.Severity == SeverityCritical && it.Status == StatusOpen {
			out.CriticalOpenCount++
			if out.LatestCriticalID == "" {
				out.LatestCriticalID = it.ID.String()
			}
		}
		switch it.Status {
		case StatusAcked:
			out.AckedCount++
		case StatusResolved:
			out.ResolvedCount++
		}
	}
	return out, nil
}

// ListNotifications returns reverse-chronological visible alerts with personal read state, rendered copy, and dispatches.
func (s *Service) ListNotifications(ctx context.Context, ac adminauth.AuthContext, f ListNotificationsFilter) (ListNotificationsResult, error) {
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	f.Limit = limit + 1
	items, err := s.loadVisibleAlerts(ctx, ac, f)
	if err != nil {
		return ListNotificationsResult{}, err
	}
	hasMore := false
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
	}
	nextCursor := ""
	if hasMore && len(items) > 0 {
		nextCursor = items[len(items)-1].ID.String()
	}
	return ListNotificationsResult{
		Items:      items,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func (s *Service) loadVisibleAlerts(ctx context.Context, ac adminauth.AuthContext, f ListNotificationsFilter) ([]NotificationItemDTO, error) {
	tplMap, err := s.loadTemplateMap(ctx)
	if err != nil {
		return nil, err
	}
	opRoles, err := s.loadOperatorRoles(ctx, ac.Operator.ID)
	if err != nil {
		return nil, err
	}
	opNames, _ := s.loadOperatorNameMap(ctx)

	var where []string
	var args []any
	where = append(where, "a.is_delete = 0")

	if sc := strings.ToUpper(strings.TrimSpace(f.SiteCode)); sc != "" && sc != "ALL" {
		where = append(where, "(a.site_code = ? OR a.site_code = 'GLOBAL')")
		args = append(args, sc)
	}
	if sev := strings.ToUpper(strings.TrimSpace(f.Severity)); sev != "" && sev != "ALL" {
		where = append(where, "a.severity = ?")
		args = append(args, sev)
	}
	if st := strings.ToUpper(strings.TrimSpace(f.Status)); st != "" && st != "ALL" {
		where = append(where, "a.status = ?")
		args = append(args, st)
	}
	if f.CursorID > 0 {
		where = append(where, "a.id < ?")
		args = append(args, f.CursorID)
	}

	readState := strings.ToUpper(strings.TrimSpace(f.ReadState))
	if readState == "UNREAD" {
		where = append(where, "r.alert_id IS NULL")
	} else if readState == "READ" {
		where = append(where, "r.alert_id IS NOT NULL")
	}

	// Bound SQL scan comfortably so role filtering still fills requested page size without full table scans.
	fetchCap := f.Limit * 3
	if fetchCap < 100 {
		fetchCap = 100
	}
	if fetchCap > 1000 {
		fetchCap = 1000
	}

	query := `
		SELECT
			a.id, a.site_code, a.category, a.template_code, a.severity, a.ref_type, a.ref_id,
			a.title_snapshot, COALESCE(a.body_snapshot, ''), a.target_view, a.target_params_json,
			a.detail_json, a.status, a.acked_by, a.acked_at, a.resolved_by, a.resolved_at,
			a.resolve_note, a.created_at,
			CASE WHEN r.alert_id IS NOT NULL THEN 1 ELSE 0 END AS read_by_me
		FROM sys_risk_alerts a
		LEFT JOIN sys_notification_reads r
		       ON r.alert_id = a.id AND r.operator_id = ? AND r.is_delete = 0
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY a.id DESC
		LIMIT ?`

	qArgs := make([]any, 0, len(args)+2)
	qArgs = append(qArgs, uint64(ac.Operator.ID))
	qArgs = append(qArgs, args...)
	qArgs = append(qArgs, fetchCap)

	rows, err := s.db.QueryContext(ctx, query, qArgs...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	qFilter := strings.ToLower(strings.TrimSpace(f.Query))
	loc := normalizeLocale(f.Locale)
	out := make([]NotificationItemDTO, 0, f.Limit)
	alertIDs := make([]uint64, 0, f.Limit)

	for rows.Next() {
		var (
			id          uint64
			siteCode    string
			category    string
			tplCode     string
			severity    string
			refType     string
			refID       string
			titleSnap   string
			bodySnap    string
			targetView  string
			paramsRaw   []byte
			detailRaw   []byte
			status      string
			ackedBy     sql.NullInt64
			ackedAt     sql.NullTime
			resolvedBy  sql.NullInt64
			resolvedAt  sql.NullTime
			resolveNote string
			createdAt   time.Time
			readByMeInt int
		)
		if err := rows.Scan(
			&id, &siteCode, &category, &tplCode, &severity, &refType, &refID,
			&titleSnap, &bodySnap, &targetView, &paramsRaw, &detailRaw,
			&status, &ackedBy, &ackedAt, &resolvedBy, &resolvedAt,
			&resolveNote, &createdAt, &readByMeInt,
		); err != nil {
			return nil, err
		}

		// Site boundary check
		if !ac.Operator.IsSuperAdmin && siteCode != "GLOBAL" && !ac.Operator.CanAccessSite(siteCode) {
			continue
		}

		effectiveTplCode := tplCode
		if effectiveTplCode == "" {
			effectiveTplCode = category
		}
		tpl, hasTpl := tplMap[effectiveTplCode]
		if !canOperatorSeeAlert(ac.Operator, opRoles, tpl, hasTpl) {
			continue
		}

		vars := unmarshalAnyMap(detailRaw)
		if refID != "" {
			if _, ok := vars["ref_id"]; !ok {
				vars["ref_id"] = refID
			}
		}
		if _, ok := vars["site_code"]; !ok {
			vars["site_code"] = siteCode
		}

		title := titleSnap
		body := bodySnap
		if hasTpl {
			// Render dynamically in requested admin locale; keeps legacy rows (empty snapshot) rich and localized.
			rt, rb := renderTemplateCopy(tpl, loc, vars)
			if rt != "" {
				title = rt
			}
			if rb != "" {
				body = rb
			}
			if targetView == "" {
				targetView = tpl.TargetView
			}
		}
		if title == "" {
			title = fmt.Sprintf("[%s] %s", category, refID)
		}
		if body == "" && len(detailRaw) > 0 {
			body = truncateString(string(detailRaw), 300)
		}
		if targetView == "" {
			targetView = defaultTargetViewForRef(refType, category)
		}

		if qFilter != "" {
			hay := strings.ToLower(fmt.Sprintf("%d %s %s %s %s %s", id, refID, category, effectiveTplCode, title, body))
			if !strings.Contains(hay, qFilter) {
				continue
			}
		}

		item := NotificationItemDTO{
			ID:           idgen.ID(id),
			SiteCode:     siteCode,
			Category:     category,
			TemplateCode: effectiveTplCode,
			Severity:     severity,
			RefType:      refType,
			RefID:        refID,
			Title:        title,
			Body:         body,
			TargetView:   targetView,
			TargetParams: unmarshalAnyMap(paramsRaw),
			Status:       status,
			ReadByMe:     readByMeInt == 1,
			ResolveNote:  resolveNote,
			Dispatches:   []NotificationDispatchDTO{},
			CreatedAt:    createdAt.UTC().Format(time.RFC3339),
		}
		if ackedBy.Valid {
			aid := idgen.ID(uint64(ackedBy.Int64))
			item.AckedBy = &aid
			item.AckedByName = opNames[uint64(ackedBy.Int64)]
		}
		if ackedAt.Valid {
			item.AckedAt = ackedAt.Time.UTC().Format(time.RFC3339)
		}
		if resolvedBy.Valid {
			rid := idgen.ID(uint64(resolvedBy.Int64))
			item.ResolvedBy = &rid
			item.ResolvedByName = opNames[uint64(resolvedBy.Int64)]
		}
		if resolvedAt.Valid {
			item.ResolvedAt = resolvedAt.Time.UTC().Format(time.RFC3339)
		}

		out = append(out, item)
		alertIDs = append(alertIDs, id)
		if len(out) >= f.Limit {
			break
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(alertIDs) > 0 {
		dispMap, err := s.loadDispatchesByAlertIDs(ctx, alertIDs)
		if err == nil {
			for i := range out {
				if ds, ok := dispMap[uint64(out[i].ID)]; ok {
					out[i].Dispatches = ds
				}
			}
		}
	}
	return out, nil
}

func (s *Service) MarkRead(ctx context.Context, operatorID, alertID idgen.ID) error {
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "op:" + operatorID.String()
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO sys_notification_reads (operator_id, alert_id, read_at, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, ?, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE is_delete = 0, read_at = VALUES(read_at), update_by = VALUES(update_by), updated_at = VALUES(updated_at)`,
		uint64(operatorID), uint64(alertID), now, actor, actor, now, now)
	return err
}

func (s *Service) MarkUnread(ctx context.Context, operatorID, alertID idgen.ID) error {
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "op:" + operatorID.String()
	_, err := s.db.ExecContext(ctx, `
		UPDATE sys_notification_reads
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE operator_id = ? AND alert_id = ?`,
		actor, now, uint64(operatorID), uint64(alertID))
	return err
}

func (s *Service) MarkAllRead(ctx context.Context, ac adminauth.AuthContext, siteCode string) (int, error) {
	items, err := s.loadVisibleAlerts(ctx, ac, ListNotificationsFilter{
		SiteCode:  siteCode,
		ReadState: "UNREAD",
		Limit:     500,
	})
	if err != nil {
		return 0, err
	}
	if len(items) == 0 {
		return 0, nil
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()
	count := 0
	for _, it := range items {
		res, err := tx.ExecContext(ctx, `
			INSERT INTO sys_notification_reads (operator_id, alert_id, read_at, is_delete, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, ?, 0, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE is_delete = 0, read_at = VALUES(read_at), update_by = VALUES(update_by), updated_at = VALUES(updated_at)`,
			uint64(ac.Operator.ID), uint64(it.ID), now, actor, actor, now, now)
		if err != nil {
			return 0, err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			count++
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return count, nil
}

func (s *Service) AckAlert(ctx context.Context, ac adminauth.AuthContext, alertID idgen.ID) error {
	siteCode, err := s.ensureAlertAccessible(ctx, ac, alertID)
	if err != nil {
		return err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	res, err := s.db.ExecContext(ctx, `
		UPDATE sys_risk_alerts
		SET status = CASE WHEN status = 'OPEN' THEN 'ACKED' ELSE status END,
		    acked_by = COALESCE(acked_by, ?),
		    acked_at = COALESCE(acked_at, ?),
		    update_by = ?,
		    updated_at = ?
		WHERE id = ? AND is_delete = 0`,
		uint64(ac.Operator.ID), now, actor, now, uint64(alertID),
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	_ = s.MarkRead(ctx, ac.Operator.ID, alertID)
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, ac.Operator, siteCode, "ALERT_ACK", "sys_risk_alerts", alertID.String(), "", nil, map[string]any{
			"status": "ACKED",
		})
	}
	return nil
}

func (s *Service) ResolveAlert(ctx context.Context, ac adminauth.AuthContext, alertID idgen.ID, note string) error {
	siteCode, err := s.ensureAlertAccessible(ctx, ac, alertID)
	if err != nil {
		return err
	}
	cleanNote := truncateString(strings.TrimSpace(note), 500)
	if cleanNote == "" {
		cleanNote = "已完成人工核查并处理关闭"
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	res, err := s.db.ExecContext(ctx, `
		UPDATE sys_risk_alerts
		SET status = 'RESOLVED',
		    acked_by = COALESCE(acked_by, ?),
		    acked_at = COALESCE(acked_at, ?),
		    resolved_by = ?,
		    resolved_at = ?,
		    resolve_note = ?,
		    update_by = ?,
		    updated_at = ?
		WHERE id = ? AND is_delete = 0`,
		uint64(ac.Operator.ID), now, uint64(ac.Operator.ID), now, cleanNote, actor, now, uint64(alertID),
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	_ = s.MarkRead(ctx, ac.Operator.ID, alertID)
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, ac.Operator, siteCode, "ALERT_RESOLVE", "sys_risk_alerts", alertID.String(), "", nil, map[string]any{
			"status":       "RESOLVED",
			"resolve_note": cleanNote,
		})
	}
	return nil
}

func (s *Service) ensureAlertAccessible(ctx context.Context, ac adminauth.AuthContext, alertID idgen.ID) (string, error) {
	var siteCode, category, tplCode string
	err := s.db.QueryRowContext(ctx, `
		SELECT site_code, category, template_code
		FROM sys_risk_alerts
		WHERE id = ? AND is_delete = 0`, uint64(alertID)).Scan(&siteCode, &category, &tplCode)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if !ac.Operator.IsSuperAdmin && siteCode != "GLOBAL" && !ac.Operator.CanAccessSite(siteCode) {
		return "", ErrForbidden
	}
	if !ac.Operator.IsSuperAdmin {
		code := tplCode
		if code == "" {
			code = category
		}
		tpl, hasTpl, _ := s.getTemplateByCode(ctx, code)
		roles, err := s.loadOperatorRoles(ctx, ac.Operator.ID)
		if err != nil {
			return "", err
		}
		if !canOperatorSeeAlert(ac.Operator, roles, tpl, hasTpl) {
			return "", ErrForbidden
		}
	}
	return siteCode, nil
}

func (s *Service) ListTemplates(ctx context.Context) ([]TemplateDTO, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, template_code, display_name, severity, target_view, allowed_vars_json,
		       title_i18n, body_i18n, cooldown_sec, visible_roles_json, extra_operator_ids_json,
		       external_channels_json, is_locked_enabled, is_enabled, updated_at
		FROM sys_notification_templates
		WHERE is_delete = 0
		ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]TemplateDTO, 0, 12)
	for rows.Next() {
		tpl, err := scanTemplate(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, tpl)
	}
	return out, rows.Err()
}

func (s *Service) UpdateTemplate(ctx context.Context, ac adminauth.AuthContext, templateCode string, in UpdateTemplateInput) (TemplateDTO, error) {
	code := strings.ToUpper(strings.TrimSpace(templateCode))
	cur, ok, err := s.getTemplateByCode(ctx, code)
	if err != nil {
		return TemplateDTO{}, err
	}
	if !ok {
		return TemplateDTO{}, ErrNotFound
	}
	if cur.IsLockedEnabled && !in.IsEnabled {
		return TemplateDTO{}, ErrTemplateLocked
	}
	if in.CooldownSec > 86400 {
		return TemplateDTO{}, fmt.Errorf("%w: cooldown_sec must be <= 86400", ErrInvalidInput)
	}
	if strings.TrimSpace(in.TitleI18n["zh-Hans"]) == "" || strings.TrimSpace(in.BodyI18n["zh-Hans"]) == "" {
		return TemplateDTO{}, fmt.Errorf("%w: zh-Hans title_i18n and body_i18n are required", ErrInvalidInput)
	}

	roles := ensureSuperAdminIncluded(in.VisibleRoles)
	channels := sanitizeChannelCodes(in.ExternalChannels)
	extraOps := sanitizeOperatorIDStrings(in.ExtraOperatorIDs)

	titleBytes, _ := json.Marshal(in.TitleI18n)
	bodyBytes, _ := json.Marshal(in.BodyI18n)
	rolesBytes, _ := json.Marshal(roles)
	extraBytes, _ := json.Marshal(extraOps)
	chBytes, _ := json.Marshal(channels)

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	enVal := 0
	if in.IsEnabled {
		enVal = 1
	}

	_, err = s.db.ExecContext(ctx, `
		UPDATE sys_notification_templates
		SET title_i18n = ?,
		    body_i18n = ?,
		    cooldown_sec = ?,
		    visible_roles_json = ?,
		    extra_operator_ids_json = ?,
		    external_channels_json = ?,
		    is_enabled = ?,
		    update_by = ?,
		    updated_at = ?
		WHERE template_code = ? AND is_delete = 0`,
		string(titleBytes), string(bodyBytes), in.CooldownSec,
		string(rolesBytes), string(extraBytes), string(chBytes),
		enVal, actor, now, code,
	)
	if err != nil {
		return TemplateDTO{}, err
	}
	updated, _, err := s.getTemplateByCode(ctx, code)
	if err != nil {
		return TemplateDTO{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, ac.Operator, "GLOBAL", "NOTIF_TEMPLATE_UPDATE", "sys_notification_templates", code, "", nil, map[string]any{
			"cooldown_sec":       updated.CooldownSec,
			"visible_roles":      updated.VisibleRoles,
			"extra_operator_ids": updated.ExtraOperatorIDs,
			"external_channels":  updated.ExternalChannels,
			"is_enabled":         updated.IsEnabled,
		})
	}
	return updated, nil
}

func (s *Service) ListAudienceOptions(ctx context.Context) (AudienceOptionsDTO, error) {
	roles := make([]RoleOptionDTO, 0, 8)
	rRows, err := s.db.QueryContext(ctx, `
		SELECT role_code, role_name, description
		FROM sys_roles
		WHERE is_delete = 0 AND is_enabled = 1
		ORDER BY id ASC`)
	if err != nil {
		return AudienceOptionsDTO{}, err
	}
	for rRows.Next() {
		var r RoleOptionDTO
		if err := rRows.Scan(&r.RoleCode, &r.RoleName, &r.Description); err != nil {
			_ = rRows.Close()
			return AudienceOptionsDTO{}, err
		}
		roles = append(roles, r)
	}
	_ = rRows.Close()

	ops := make([]OperatorOptionDTO, 0, 16)
	oRows, err := s.db.QueryContext(ctx, `
		SELECT id, username, display_name, is_super_admin, allowed_sites_json
		FROM sys_operators
		WHERE is_delete = 0 AND status = 'ACTIVE'
		ORDER BY id ASC`)
	if err != nil {
		return AudienceOptionsDTO{}, err
	}
	for oRows.Next() {
		var (
			id       uint64
			username string
			dispName string
			isSuper  int
			sitesRaw []byte
		)
		if err := oRows.Scan(&id, &username, &dispName, &isSuper, &sitesRaw); err != nil {
			_ = oRows.Close()
			return AudienceOptionsDTO{}, err
		}
		ops = append(ops, OperatorOptionDTO{
			ID:           idgen.ID(id),
			Username:     username,
			DisplayName:  dispName,
			IsSuperAdmin: isSuper == 1,
			AllowedSites: unmarshalStringSlice(sitesRaw),
		})
	}
	_ = oRows.Close()

	return AudienceOptionsDTO{Roles: roles, Operators: ops}, nil
}

func (s *Service) ListChannels(ctx context.Context) ([]ChannelDTO, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, channel_code, display_name, provider_note, adapter_mode, min_severity,
		       target_summary, config_json, is_enabled, health_status, health_error,
		       last_checked_at, last_test_at, last_test_status, updated_at
		FROM sys_notification_channels
		WHERE is_delete = 0
		ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]ChannelDTO, 0, 8)
	for rows.Next() {
		ch, err := scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, ch)
	}
	return out, rows.Err()
}

// ProbeChannel checks Zone 3 env vars & connectivity, persisting READY or UNAVAILABLE + health_error.
func (s *Service) ProbeChannel(ctx context.Context, ac adminauth.AuthContext, channelCode, modeOverride string) (ProbeResultDTO, error) {
	code := strings.ToUpper(strings.TrimSpace(channelCode))
	cur, ok, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	if !ok {
		return ProbeResultDTO{}, ErrNotFound
	}
	mode := strings.ToUpper(strings.TrimSpace(modeOverride))
	if mode == "" {
		mode = cur.AdapterMode
	}

	probeResp := s.runHubProbe(ctx, code, mode, cur.ConfigJSON)
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()

	health := HealthReady
	healthErr := ""
	nextEnabled := cur.IsEnabled
	if !probeResp.OK {
		health = HealthUnavailable
		healthErr = truncateString(probeResp.Reason, 500)
		nextEnabled = false
	}
	enInt := 0
	if nextEnabled {
		enInt = 1
	}

	_, err = s.db.ExecContext(ctx, `
		UPDATE sys_notification_channels
		SET is_enabled = ?,
		    health_status = ?,
		    health_error = ?,
		    last_checked_at = ?,
		    update_by = ?,
		    updated_at = ?
		WHERE channel_code = ? AND is_delete = 0`,
		enInt, health, healthErr, now, actor, now, code,
	)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	updated, _, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	return ProbeResultDTO{
		Channel:         updated,
		OK:              probeResp.OK,
		RequiredEnvVars: probeResp.RequiredEnvVars,
		MissingEnvVars:  probeResp.MissingEnvVars,
		Reason:          probeResp.Reason,
	}, nil
}

// ToggleChannel enables or disables an external channel. Enabling ALWAYS runs Zone 3 probe first:
// pass -> READY + is_enabled=1; fail -> UNAVAILABLE + is_enabled=0 + clear health_error (never breaks business).
func (s *Service) ToggleChannel(ctx context.Context, ac adminauth.AuthContext, channelCode string, wantEnable bool) (ProbeResultDTO, error) {
	code := strings.ToUpper(strings.TrimSpace(channelCode))
	cur, ok, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	if !ok {
		return ProbeResultDTO{}, ErrNotFound
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()

	if !wantEnable {
		_, err = s.db.ExecContext(ctx, `
			UPDATE sys_notification_channels
			SET is_enabled = 0, update_by = ?, updated_at = ?
			WHERE channel_code = ? AND is_delete = 0`, actor, now, code)
		if err != nil {
			return ProbeResultDTO{}, err
		}
		updated, _, err := s.getChannelByCode(ctx, code)
		if err != nil {
			return ProbeResultDTO{}, err
		}
		if s.adminAuth != nil {
			_ = s.adminAuth.RecordAudit(ctx, ac.Operator, "GLOBAL", "NOTIF_CHANNEL_TOGGLE", "sys_notification_channels", code, "", nil, map[string]any{
				"is_enabled": false,
			})
		}
		return ProbeResultDTO{Channel: updated, OK: true}, nil
	}

	probeResp := s.runHubProbe(ctx, code, cur.AdapterMode, cur.ConfigJSON)
	enInt := 0
	health := HealthUnavailable
	healthErr := truncateString(probeResp.Reason, 500)
	if probeResp.OK {
		enInt = 1
		health = HealthReady
		healthErr = ""
	}
	_, err = s.db.ExecContext(ctx, `
		UPDATE sys_notification_channels
		SET is_enabled = ?,
		    health_status = ?,
		    health_error = ?,
		    last_checked_at = ?,
		    update_by = ?,
		    updated_at = ?
		WHERE channel_code = ? AND is_delete = 0`,
		enInt, health, healthErr, now, actor, now, code,
	)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	updated, _, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, ac.Operator, "GLOBAL", "NOTIF_CHANNEL_TOGGLE", "sys_notification_channels", code, "", nil, map[string]any{
			"want_enable":   true,
			"is_enabled":    updated.IsEnabled,
			"health_status": updated.HealthStatus,
			"health_error":  updated.HealthError,
		})
	}
	return ProbeResultDTO{
		Channel:         updated,
		OK:              probeResp.OK,
		RequiredEnvVars: probeResp.RequiredEnvVars,
		MissingEnvVars:  probeResp.MissingEnvVars,
		Reason:          probeResp.Reason,
	}, nil
}

// UpdateChannel edits non-secret channel routing config. When is_enabled=true, automatically probes Zone 3 first.
func (s *Service) UpdateChannel(ctx context.Context, ac adminauth.AuthContext, channelCode string, in UpdateChannelInput) (ProbeResultDTO, error) {
	code := strings.ToUpper(strings.TrimSpace(channelCode))
	cur, ok, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	if !ok {
		return ProbeResultDTO{}, ErrNotFound
	}
	mode := strings.ToUpper(strings.TrimSpace(in.AdapterMode))
	if mode != ModeReserved && mode != ModeMockSandbox && mode != ModeLive {
		return ProbeResultDTO{}, fmt.Errorf("%w: invalid adapter_mode %q", ErrInvalidInput, in.AdapterMode)
	}
	minSev := strings.ToUpper(strings.TrimSpace(in.MinSeverity))
	if minSev != SeverityInfo && minSev != SeverityWarn && minSev != SeverityCritical {
		return ProbeResultDTO{}, fmt.Errorf("%w: invalid min_severity %q", ErrInvalidInput, in.MinSeverity)
	}

	cfgMap := cur.ConfigJSON
	if in.ConfigJSON != nil {
		cfgMap = in.ConfigJSON
	}
	cfgBytes, _ := json.Marshal(cfgMap)
	if len(cfgBytes) == 0 {
		cfgBytes = []byte("{}")
	}
	targetSummary := truncateString(strings.TrimSpace(in.TargetSummary), 255)
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()

	enInt := 0
	health := cur.HealthStatus
	healthErr := cur.HealthError
	var checkedAt any = nil
	probeOK := true
	var reqVars, missVars []string
	var reason string

	if in.IsEnabled {
		pr := s.runHubProbe(ctx, code, mode, cfgMap)
		probeOK = pr.OK
		reqVars = pr.RequiredEnvVars
		missVars = pr.MissingEnvVars
		reason = pr.Reason
		checkedAt = now
		if pr.OK {
			enInt = 1
			health = HealthReady
			healthErr = ""
		} else {
			enInt = 0
			health = HealthUnavailable
			healthErr = truncateString(pr.Reason, 500)
		}
	}

	_, err = s.db.ExecContext(ctx, `
		UPDATE sys_notification_channels
		SET adapter_mode = ?,
		    min_severity = ?,
		    target_summary = ?,
		    config_json = ?,
		    is_enabled = ?,
		    health_status = ?,
		    health_error = ?,
		    last_checked_at = COALESCE(?, last_checked_at),
		    update_by = ?,
		    updated_at = ?
		WHERE channel_code = ? AND is_delete = 0`,
		mode, minSev, targetSummary, string(cfgBytes), enInt, health, healthErr, checkedAt, actor, now, code,
	)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	updated, _, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return ProbeResultDTO{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, ac.Operator, "GLOBAL", "NOTIF_CHANNEL_UPDATE", "sys_notification_channels", code, "", nil, map[string]any{
			"adapter_mode":  updated.AdapterMode,
			"min_severity":  updated.MinSeverity,
			"is_enabled":    updated.IsEnabled,
			"health_status": updated.HealthStatus,
			"health_error":  updated.HealthError,
		})
	}
	return ProbeResultDTO{
		Channel:         updated,
		OK:              probeOK,
		RequiredEnvVars: reqVars,
		MissingEnvVars:  missVars,
		Reason:          reason,
	}, nil
}

// TestChannel dispatches a sanitized test message to Zone 3 and returns mobile preview text.
func (s *Service) TestChannel(ctx context.Context, ac adminauth.AuthContext, channelCode string) (TestChannelResultDTO, error) {
	code := strings.ToUpper(strings.TrimSpace(channelCode))
	cur, ok, err := s.getChannelByCode(ctx, code)
	if err != nil {
		return TestChannelResultDTO{}, err
	}
	if !ok {
		return TestChannelResultDTO{}, ErrNotFound
	}
	req := HubDispatchRequest{
		ChannelCode: code,
		AdapterMode: cur.AdapterMode,
		AlertID:     "TEST",
		SiteCode:    "TH",
		Severity:    SeverityWarn,
		Title:       "【连通测试】Luckplay 告警通道联调验证",
		Body:        "本消息由后台超管主动触发，用于验证外部手机通道触达与深链格式（零玩家 PII）。",
		RefID:       "TEST-" + code,
		DeepLinkURL: s.adminBaseURL + "/?view=ops-notifications",
		RouteConfig: cur.ConfigJSON,
		IsTest:      true,
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := ac.Operator.ActorTag()
	if s.hubCli == nil {
		reason := "Zone 3 External Hub 客户端未配置"
		_, _ = s.db.ExecContext(ctx, `
			UPDATE sys_notification_channels
			SET health_status = 'UNAVAILABLE', health_error = ?, is_enabled = 0,
			    last_checked_at = ?, last_test_at = ?, last_test_status = 'FAILED', update_by = ?, updated_at = ?
			WHERE channel_code = ? AND is_delete = 0`, reason, now, now, actor, now, code)
		updated, _, _ := s.getChannelByCode(ctx, code)
		return TestChannelResultDTO{Channel: updated, Status: DispatchFailed, ErrorSummary: reason}, nil
	}

	dctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	resp, err := s.hubCli.Dispatch(dctx, req)
	if err != nil {
		reason := truncateString("Zone 3 外部推送请求失败: "+err.Error(), 500)
		_, _ = s.db.ExecContext(ctx, `
			UPDATE sys_notification_channels
			SET health_status = 'UNAVAILABLE', health_error = ?, is_enabled = 0,
			    last_checked_at = ?, last_test_at = ?, last_test_status = 'FAILED', update_by = ?, updated_at = ?
			WHERE channel_code = ? AND is_delete = 0`, reason, now, now, actor, now, code)
		updated, _, _ := s.getChannelByCode(ctx, code)
		return TestChannelResultDTO{Channel: updated, Status: DispatchFailed, ErrorSummary: reason}, nil
	}

	testSt := "OK"
	if resp.Status == DispatchMockSent {
		testSt = "MOCK_OK"
	} else if resp.Status == DispatchFailed {
		testSt = "FAILED"
	}
	if resp.ChannelUnavailable {
		_, _ = s.db.ExecContext(ctx, `
			UPDATE sys_notification_channels
			SET health_status = 'UNAVAILABLE', health_error = ?, is_enabled = 0,
			    last_checked_at = ?, last_test_at = ?, last_test_status = 'FAILED', update_by = ?, updated_at = ?
			WHERE channel_code = ? AND is_delete = 0`,
			truncateString(resp.ErrorSummary, 500), now, now, actor, now, code)
	} else {
		_, _ = s.db.ExecContext(ctx, `
			UPDATE sys_notification_channels
			SET health_status = 'READY', health_error = '',
			    last_checked_at = ?, last_test_at = ?, last_test_status = ?, update_by = ?, updated_at = ?
			WHERE channel_code = ? AND is_delete = 0`,
			now, now, testSt, actor, now, code)
	}
	updated, _, _ := s.getChannelByCode(ctx, code)
	return TestChannelResultDTO{
		Channel:       updated,
		Status:        resp.Status,
		ProviderMsgID: resp.ProviderMsgID,
		PreviewText:   resp.PreviewText,
		ErrorSummary:  resp.ErrorSummary,
	}, nil
}

// handleAlertCreatedEvent is the S6.1 async consumer that fans out one alert to enabled READY external channels.
// Implements Luka-style cooldown deduplication and auto-degrades unavailable channels without touching business state.
func (s *Service) handleAlertCreatedEvent(ctx context.Context, ev eventbus.Event) error {
	var p alertEventPayload
	if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
		return nil // Malformed payload should not infinite-retry
	}
	alertIDUint, err := strconv.ParseUint(strings.TrimSpace(p.AlertID), 10, 64)
	if err != nil || alertIDUint == 0 {
		return nil
	}
	var (
		siteCode  string
		category  string
		tplCode   string
		severity  string
		refID     string
		titleSnap string
		bodySnap  string
		dedupKey  string
		detailRaw []byte
	)
	err = s.db.QueryRowContext(ctx, `
		SELECT site_code, category, template_code, severity, ref_id,
		       title_snapshot, COALESCE(body_snapshot, ''), dedup_key, detail_json
		FROM sys_risk_alerts
		WHERE id = ? AND is_delete = 0`, alertIDUint).Scan(
		&siteCode, &category, &tplCode, &severity, &refID, &titleSnap, &bodySnap, &dedupKey, &detailRaw,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if tplCode == "" {
		tplCode = category
	}
	tpl, hasTpl, err := s.getTemplateByCode(ctx, tplCode)
	if err != nil || !hasTpl || !tpl.IsEnabled || len(tpl.ExternalChannels) == 0 {
		return nil
	}

	vars := unmarshalAnyMap(detailRaw)
	if refID != "" {
		if _, ok := vars["ref_id"]; !ok {
			vars["ref_id"] = refID
		}
	}
	title, body := renderTemplateCopy(tpl, "zh-Hans", vars)
	if title == "" {
		title = titleSnap
	}
	if body == "" {
		body = bodySnap
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	var transientErr error

	for _, chCode := range tpl.ExternalChannels {
		ch, exists, err := s.getChannelByCode(ctx, chCode)
		if err != nil || !exists {
			continue
		}
		if !ch.IsEnabled || ch.HealthStatus == HealthUnavailable {
			_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchSkipped, "channel disabled or unavailable", nil, now)
			continue
		}
		if severityRank(severity) < severityRank(ch.MinSeverity) {
			_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchSkipped, "below channel min_severity", nil, now)
			continue
		}

		// Cooldown dedupe check (borrowed from Luka alertOnce 5m cooldown)
		if tpl.CooldownSec > 0 && dedupKey != "" {
			inCooldown, cdErr := s.isInCooldown(ctx, siteCode, dedupKey, chCode, alertIDUint, now.Add(-time.Duration(tpl.CooldownSec)*time.Second))
			if cdErr == nil && inCooldown {
				_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchCooldownDedup, "", nil, now)
				continue
			}
		}

		if s.hubCli == nil {
			_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchFailed, "Zone 3 hub client not configured", nil, now)
			continue
		}
		dctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		resp, derr := s.hubCli.Dispatch(dctx, HubDispatchRequest{
			ChannelCode: chCode,
			AdapterMode: ch.AdapterMode,
			AlertID:     strconv.FormatUint(alertIDUint, 10),
			SiteCode:    siteCode,
			Severity:    severity,
			Title:       title,
			Body:        body,
			RefID:       refID,
			DeepLinkURL: fmt.Sprintf("%s/?view=ops-notifications&alert_id=%d", s.adminBaseURL, alertIDUint),
			RouteConfig: ch.ConfigJSON,
		})
		cancel()

		if derr != nil {
			msg := truncateString("Zone 3 外推连接失败: "+derr.Error(), 500)
			_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchFailed, msg, nil, now)
			transientErr = derr
			continue
		}
		if resp.Status == DispatchSent || resp.Status == DispatchMockSent {
			sentAt := now
			_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, resp.Status, "", &sentAt, now)
			continue
		}
		// Hard failure (e.g. missing env var or 401 token expired): mark dispatch FAILED & auto-degrade channel UNAVAILABLE
		errSummary := truncateString(resp.ErrorSummary, 500)
		_ = s.upsertDispatchRecord(ctx, alertIDUint, chCode, DispatchFailed, errSummary, nil, now)
		if resp.ChannelUnavailable {
			_, _ = s.db.ExecContext(ctx, `
				UPDATE sys_notification_channels
				SET health_status = 'UNAVAILABLE', health_error = ?, is_enabled = 0,
				    last_checked_at = ?, update_by = 'sys:adminnotif', updated_at = ?
				WHERE channel_code = ? AND is_delete = 0`,
				errSummary, now, now, chCode,
			)
		}
	}
	return transientErr
}

func (s *Service) isInCooldown(ctx context.Context, siteCode, dedupKey, channelCode string, excludeAlertID uint64, since time.Time) (bool, error) {
	var cnt int
	err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(1)
		FROM sys_notification_dispatches d
		INNER JOIN sys_risk_alerts a ON a.id = d.alert_id
		WHERE a.site_code = ?
		  AND a.dedup_key = ?
		  AND a.id <> ?
		  AND d.channel_code = ?
		  AND d.status IN ('SENT', 'MOCK_SENT')
		  AND d.sent_at >= ?`,
		siteCode, dedupKey, excludeAlertID, channelCode, since,
	).Scan(&cnt)
	return cnt > 0, err
}

func (s *Service) upsertDispatchRecord(ctx context.Context, alertID uint64, channelCode, status, errSummary string, sentAt *time.Time, now time.Time) error {
	dispID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO sys_notification_dispatches (
			id, alert_id, channel_code, status, attempt_count, error_summary, sent_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, 1, ?, ?, 0, 'sys:adminnotif', 'sys:adminnotif', ?, ?)
		ON DUPLICATE KEY UPDATE
			status = VALUES(status),
			attempt_count = attempt_count + 1,
			error_summary = VALUES(error_summary),
			sent_at = COALESCE(VALUES(sent_at), sent_at),
			update_by = 'sys:adminnotif',
			updated_at = VALUES(updated_at)`,
		uint64(dispID), alertID, channelCode, status, truncateString(errSummary, 500), sentAt, now, now,
	)
	return err
}

func (s *Service) runHubProbe(ctx context.Context, code, mode string, cfg map[string]any) HubProbeResponse {
	if s.hubCli == nil {
		return HubProbeResponse{
			ChannelCode:  code,
			AdapterMode:  mode,
			OK:           false,
			HealthStatus: HealthUnavailable,
			Reason:       "Zone 3 External Hub 探活客户端未配置",
		}
	}
	pctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	resp, err := s.hubCli.ProbeChannel(pctx, code, HubProbeRequest{
		AdapterMode: mode,
		RouteConfig: cfg,
	})
	if err != nil {
		return HubProbeResponse{
			ChannelCode:  code,
			AdapterMode:  mode,
			OK:           false,
			HealthStatus: HealthUnavailable,
			Reason:       "Zone 3 探活不可达: " + err.Error(),
		}
	}
	return resp
}

func (s *Service) getTemplateByCode(ctx context.Context, code string) (TemplateDTO, bool, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, template_code, display_name, severity, target_view, allowed_vars_json,
		       title_i18n, body_i18n, cooldown_sec, visible_roles_json, extra_operator_ids_json,
		       external_channels_json, is_locked_enabled, is_enabled, updated_at
		FROM sys_notification_templates
		WHERE template_code = ? AND is_delete = 0`, code)
	tpl, err := scanTemplate(row)
	if errors.Is(err, sql.ErrNoRows) {
		return TemplateDTO{}, false, nil
	}
	if err != nil {
		return TemplateDTO{}, false, err
	}
	return tpl, true, nil
}

func (s *Service) getChannelByCode(ctx context.Context, code string) (ChannelDTO, bool, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, channel_code, display_name, provider_note, adapter_mode, min_severity,
		       target_summary, config_json, is_enabled, health_status, health_error,
		       last_checked_at, last_test_at, last_test_status, updated_at
		FROM sys_notification_channels
		WHERE channel_code = ? AND is_delete = 0`, code)
	ch, err := scanChannel(row)
	if errors.Is(err, sql.ErrNoRows) {
		return ChannelDTO{}, false, nil
	}
	if err != nil {
		return ChannelDTO{}, false, err
	}
	return ch, true, nil
}

func (s *Service) loadTemplateMap(ctx context.Context) (map[string]TemplateDTO, error) {
	list, err := s.ListTemplates(ctx)
	if err != nil {
		return nil, err
	}
	m := make(map[string]TemplateDTO, len(list))
	for _, t := range list {
		m[t.TemplateCode] = t
	}
	return m, nil
}

func (s *Service) loadOperatorRoles(ctx context.Context, operatorID idgen.ID) (map[string]bool, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT r.role_code
		FROM sys_operator_roles oor
		INNER JOIN sys_roles r ON r.id = oor.role_id
		WHERE oor.operator_id = ? AND oor.is_delete = 0 AND r.is_delete = 0 AND r.is_enabled = 1`,
		uint64(operatorID))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make(map[string]bool)
	for rows.Next() {
		var rc string
		if err := rows.Scan(&rc); err != nil {
			return nil, err
		}
		out[strings.ToUpper(strings.TrimSpace(rc))] = true
	}
	return out, rows.Err()
}

func (s *Service) loadOperatorNameMap(ctx context.Context) (map[uint64]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, display_name FROM sys_operators WHERE is_delete = 0`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make(map[uint64]string)
	for rows.Next() {
		var id uint64
		var name string
		if err := rows.Scan(&id, &name); err == nil {
			out[id] = name
		}
	}
	return out, nil
}

func (s *Service) loadDispatchesByAlertIDs(ctx context.Context, alertIDs []uint64) (map[uint64][]NotificationDispatchDTO, error) {
	if len(alertIDs) == 0 {
		return nil, nil
	}
	placeholders := make([]string, len(alertIDs))
	args := make([]any, len(alertIDs))
	for i, id := range alertIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT alert_id, channel_code, status, attempt_count, error_summary, sent_at
		FROM sys_notification_dispatches
		WHERE is_delete = 0 AND alert_id IN (`+strings.Join(placeholders, ",")+`)
		ORDER BY id ASC`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make(map[uint64][]NotificationDispatchDTO)
	for rows.Next() {
		var (
			aid    uint64
			d      NotificationDispatchDTO
			sentAt sql.NullTime
		)
		if err := rows.Scan(&aid, &d.ChannelCode, &d.Status, &d.AttemptCount, &d.ErrorSummary, &sentAt); err != nil {
			return nil, err
		}
		if sentAt.Valid {
			d.SentAt = sentAt.Time.UTC().Format(time.RFC3339)
		}
		out[aid] = append(out[aid], d)
	}
	return out, rows.Err()
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanTemplate(r rowScanner) (TemplateDTO, error) {
	var (
		id          uint64
		tpl         TemplateDTO
		allowedRaw  []byte
		titleRaw    []byte
		bodyRaw     []byte
		rolesRaw    []byte
		extraOpsRaw []byte
		channelsRaw []byte
		lockedInt   int
		enabledInt  int
		updatedAt   time.Time
	)
	if err := r.Scan(
		&id, &tpl.TemplateCode, &tpl.DisplayName, &tpl.Severity, &tpl.TargetView,
		&allowedRaw, &titleRaw, &bodyRaw, &tpl.CooldownSec, &rolesRaw, &extraOpsRaw,
		&channelsRaw, &lockedInt, &enabledInt, &updatedAt,
	); err != nil {
		return TemplateDTO{}, err
	}
	tpl.ID = idgen.ID(id)
	tpl.AllowedVars = unmarshalStringSlice(allowedRaw)
	tpl.TitleI18n = unmarshalStringMap(titleRaw)
	tpl.BodyI18n = unmarshalStringMap(bodyRaw)
	tpl.VisibleRoles = unmarshalStringSlice(rolesRaw)
	tpl.ExtraOperatorIDs = unmarshalStringSlice(extraOpsRaw)
	tpl.ExternalChannels = unmarshalStringSlice(channelsRaw)
	tpl.IsLockedEnabled = lockedInt == 1
	tpl.IsEnabled = enabledInt == 1
	tpl.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)
	return tpl, nil
}

func scanChannel(r rowScanner) (ChannelDTO, error) {
	var (
		id         uint64
		ch         ChannelDTO
		cfgRaw     []byte
		enabledInt int
		checkedAt  sql.NullTime
		testAt     sql.NullTime
		updatedAt  time.Time
	)
	if err := r.Scan(
		&id, &ch.ChannelCode, &ch.DisplayName, &ch.ProviderNote, &ch.AdapterMode, &ch.MinSeverity,
		&ch.TargetSummary, &cfgRaw, &enabledInt, &ch.HealthStatus, &ch.HealthError,
		&checkedAt, &testAt, &ch.LastTestStatus, &updatedAt,
	); err != nil {
		return ChannelDTO{}, err
	}
	ch.ID = idgen.ID(id)
	ch.ConfigJSON = unmarshalAnyMap(cfgRaw)
	ch.IsEnabled = enabledInt == 1
	if checkedAt.Valid {
		ch.LastCheckedAt = checkedAt.Time.UTC().Format(time.RFC3339)
	}
	if testAt.Valid {
		ch.LastTestAt = testAt.Time.UTC().Format(time.RFC3339)
	}
	ch.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)
	return ch, nil
}

func canOperatorSeeAlert(op adminauth.Operator, opRoles map[string]bool, tpl TemplateDTO, hasTpl bool) bool {
	if op.IsSuperAdmin {
		return true
	}
	if !hasTpl {
		return opRoles["SUPER_ADMIN"] || opRoles["SITE_OPS"] || opRoles["RISK_APPROVER"]
	}
	for _, rc := range tpl.VisibleRoles {
		if opRoles[strings.ToUpper(strings.TrimSpace(rc))] {
			return true
		}
	}
	opIDStr := op.ID.String()
	for _, extraID := range tpl.ExtraOperatorIDs {
		if strings.TrimSpace(extraID) == opIDStr {
			return true
		}
	}
	return false
}

func renderTemplateCopy(tpl TemplateDTO, locale string, vars map[string]any) (string, string) {
	titleTpl := tpl.TitleI18n[locale]
	if titleTpl == "" {
		titleTpl = tpl.TitleI18n["zh-Hans"]
	}
	bodyTpl := tpl.BodyI18n[locale]
	if bodyTpl == "" {
		bodyTpl = tpl.BodyI18n["zh-Hans"]
	}
	return interpolateVars(titleTpl, vars), interpolateVars(bodyTpl, vars)
}

func interpolateVars(tmpl string, vars map[string]any) string {
	return rePlaceholder.ReplaceAllStringFunc(tmpl, func(match string) string {
		sub := rePlaceholder.FindStringSubmatch(match)
		if len(sub) < 2 {
			return match
		}
		key := sub[1]
		if v, ok := vars[key]; ok && v != nil {
			s := strings.TrimSpace(fmt.Sprint(v))
			if s != "" {
				return s
			}
		}
		return "-"
	})
}

func defaultTargetViewForRef(refType, category string) string {
	switch strings.ToUpper(strings.TrimSpace(category)) {
	case "ORACLE_CRASH_STOP", "STRATEGY_A_UNSOLVABLE", "PACK_AUTO_UNPUBLISHED":
		return "pack-studio"
	case "ORACLE_SURGE_HOLD":
		return "ops-oracle"
	case "LOW_STOCK_STOP":
		return "tcg-stock"
	case "EVENT_DEAD_LETTER":
		return "event-center"
	case "COVER_RATIO_LOW":
		return "treasury"
	case "CASHOUT_2ND_SIGN_PENDING":
		return "cashout-review"
	case "SHORTAGE_COMPENSATION_OPEN":
		return "procurement"
	}
	switch strings.ToUpper(strings.TrimSpace(refType)) {
	case "PACK":
		return "pack-studio"
	case "SKU":
		return "tcg-catalog"
	case "EVENT_DELIVERY":
		return "event-center"
	case "CASHOUT":
		return "cashout-review"
	case "PARCEL":
		return "fulfillment"
	default:
		return "ops-notifications"
	}
}

func normalizeLocale(loc string) string {
	switch strings.TrimSpace(loc) {
	case "en", "zh-Hant", "zh-Hans":
		return strings.TrimSpace(loc)
	default:
		return "zh-Hans"
	}
}

func ensureSuperAdminIncluded(roles []string) []string {
	seen := map[string]bool{"SUPER_ADMIN": true}
	out := []string{"SUPER_ADMIN"}
	for _, r := range roles {
		u := strings.ToUpper(strings.TrimSpace(r))
		if u != "" && !seen[u] {
			seen[u] = true
			out = append(out, u)
		}
	}
	return out
}

func sanitizeChannelCodes(chs []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(chs))
	for _, c := range chs {
		u := strings.ToUpper(strings.TrimSpace(c))
		if validChannels[u] && !seen[u] {
			seen[u] = true
			out = append(out, u)
		}
	}
	return out
}

func sanitizeOperatorIDStrings(ids []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(ids))
	for _, raw := range ids {
		t := strings.TrimSpace(raw)
		if t == "" || seen[t] {
			continue
		}
		if _, err := strconv.ParseUint(t, 10, 64); err != nil {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func nullableJSON(b []byte) any {
	if len(b) == 0 {
		return nil
	}
	return string(b)
}

func truncateString(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}
