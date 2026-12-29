package adminauth

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
)

// MySQLRepository implements Repository using pure database/sql (zero GORM) with strict is_delete = 0 filtering.
type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func (r *MySQLRepository) CreateOperator(ctx context.Context, op Operator, roleCodes []string, actor string) error {
	sitesJSON, err := json.Marshal(op.AllowedSites)
	if err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO sys_operators
			(id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, is_delete, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
		op.ID, op.Username, op.DisplayName, op.PasswordHash, string(op.Status), boolToTinyInt(op.IsSuperAdmin),
		string(sitesJSON), op.PreferredLocale, actor, actor,
	)
	if err != nil {
		return mapMySQLErr(err)
	}

	for _, code := range roleCodes {
		trimmed := strings.TrimSpace(code)
		// 角色旁路兜底：内置 SUPER_ADMIN 角色仅允许绑定到超管账号本身
		if trimmed == "SUPER_ADMIN" && !op.IsSuperAdmin {
			return ErrSuperAdminRequired
		}
		var roleID idgen.ID
		err := tx.QueryRowContext(ctx, `SELECT id FROM sys_roles WHERE role_code = ? AND is_delete = 0 AND is_enabled = 1`, trimmed).Scan(&roleID)
		if err != nil {
			return fmt.Errorf("adminauth: role %q not found: %w", code, err)
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO sys_operator_roles (operator_id, role_id, is_delete, create_by, update_by)
			VALUES (?, ?, 0, ?, ?)
			ON DUPLICATE KEY UPDATE is_delete = 0, update_by = VALUES(update_by)`,
			op.ID, roleID, actor, actor,
		)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) GetOperatorByUsername(ctx context.Context, username string) (Operator, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, last_login_at
		FROM sys_operators
		WHERE active_username = ? AND is_delete = 0`, username)
	return scanOperator(row)
}

func (r *MySQLRepository) GetOperatorByID(ctx context.Context, id idgen.ID) (Operator, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, last_login_at
		FROM sys_operators
		WHERE id = ? AND is_delete = 0`, id)
	return scanOperator(row)
}

func scanOperator(row *sql.Row) (Operator, error) {
	var op Operator
	var status string
	var isSuper int
	var sitesRaw []byte
	var lastLogin sql.NullTime
	if err := row.Scan(&op.ID, &op.Username, &op.DisplayName, &op.PasswordHash, &status, &isSuper, &sitesRaw, &op.PreferredLocale, &lastLogin); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Operator{}, ErrNotFound
		}
		return Operator{}, err
	}
	op.Status = OperatorStatus(status)
	op.IsSuperAdmin = isSuper == 1
	_ = json.Unmarshal(sitesRaw, &op.AllowedSites)
	if lastLogin.Valid {
		t := lastLogin.Time.UTC()
		op.LastLoginAt = &t
	}
	return op, nil
}

func (r *MySQLRepository) UpdateOperatorStatus(ctx context.Context, id idgen.ID, status OperatorStatus, actor string) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE sys_operators SET status = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`, string(status), actor, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *MySQLRepository) UpdateOperatorLastLogin(ctx context.Context, id idgen.ID, at time.Time) error {
	_, err := r.db.ExecContext(ctx, `UPDATE sys_operators SET last_login_at = ? WHERE id = ? AND is_delete = 0`, at.UTC(), id)
	return err
}

func (r *MySQLRepository) ListOperatorMenusAndPerms(ctx context.Context, operatorID idgen.ID, isSuperAdmin bool) ([]MenuItem, map[string]bool, error) {
	var rows *sql.Rows
	var err error
	if isSuperAdmin {
		rows, err = r.db.QueryContext(ctx, `
			SELECT id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order
			FROM sys_menus
			WHERE is_delete = 0 AND is_enabled = 1
			ORDER BY sort_order ASC, id ASC`)
	} else {
		rows, err = r.db.QueryContext(ctx, `
			SELECT DISTINCT m.id, m.parent_id, m.menu_code, m.perm_code, m.menu_type, m.title_i18n, m.route_path, m.sort_order
			FROM sys_operator_roles oor
			JOIN sys_roles r ON r.id = oor.role_id AND r.is_delete = 0 AND r.is_enabled = 1
			JOIN sys_role_menus rm ON rm.role_id = r.id AND rm.is_delete = 0
			JOIN sys_menus m ON m.id = rm.menu_id AND m.is_delete = 0 AND m.is_enabled = 1
			WHERE oor.operator_id = ? AND oor.is_delete = 0
			ORDER BY m.sort_order ASC, m.id ASC`, operatorID)
	}
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	menus := make([]MenuItem, 0)
	perms := make(map[string]bool)
	for rows.Next() {
		var m MenuItem
		var titleRaw []byte
		if err := rows.Scan(&m.ID, &m.ParentID, &m.MenuCode, &m.PermCode, &m.MenuType, &titleRaw, &m.RoutePath, &m.SortOrder); err != nil {
			return nil, nil, err
		}
		m.TitleI18n = json.RawMessage(append([]byte(nil), titleRaw...))
		menus = append(menus, m)
		if m.PermCode != "" {
			perms[m.PermCode] = true
		}
	}
	return menus, perms, rows.Err()
}

func (r *MySQLRepository) CreateSession(ctx context.Context, sess Session, actor string) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO sys_operator_sessions
			(id, operator_id, token_hash, idle_expires_at, absolute_expires_at, last_seen_at, is_delete, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
		sess.ID, sess.OperatorID, sess.TokenHash, sess.IdleExpiresAt.UTC(), sess.AbsoluteExpiresAt.UTC(), sess.LastSeenAt.UTC(), actor, actor,
	)
	return err
}

func (r *MySQLRepository) GetSessionByTokenHash(ctx context.Context, tokenHash string) (Session, error) {
	var s Session
	var revokedAt sql.NullTime
	var reason sql.NullString
	err := r.db.QueryRowContext(ctx, `
		SELECT id, operator_id, token_hash, idle_expires_at, absolute_expires_at, revoked_at, revoke_reason, last_seen_at
		FROM sys_operator_sessions
		WHERE token_hash = ? AND is_delete = 0`, tokenHash).
		Scan(&s.ID, &s.OperatorID, &s.TokenHash, &s.IdleExpiresAt, &s.AbsoluteExpiresAt, &revokedAt, &reason, &s.LastSeenAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Session{}, ErrNotFound
		}
		return Session{}, err
	}
	if revokedAt.Valid {
		t := revokedAt.Time.UTC()
		s.RevokedAt = &t
	}
	s.RevokeReason = reason.String
	return s, nil
}

func (r *MySQLRepository) TouchSession(ctx context.Context, sessionID idgen.ID, newIdleExpiresAt, seenAt time.Time, actor string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE sys_operator_sessions
		SET idle_expires_at = ?, last_seen_at = ?, update_by = ?
		WHERE id = ? AND is_delete = 0 AND revoked_at IS NULL`,
		newIdleExpiresAt.UTC(), seenAt.UTC(), actor, sessionID,
	)
	return err
}

func (r *MySQLRepository) RevokeSession(ctx context.Context, sessionID idgen.ID, reason string, revokedAt time.Time, actor string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE sys_operator_sessions
		SET revoked_at = ?, revoke_reason = ?, update_by = ?
		WHERE id = ? AND is_delete = 0 AND revoked_at IS NULL`,
		revokedAt.UTC(), reason, actor, sessionID,
	)
	return err
}

func (r *MySQLRepository) RevokeAllOperatorSessions(ctx context.Context, operatorID idgen.ID, reason string, revokedAt time.Time, actor string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE sys_operator_sessions
		SET revoked_at = ?, revoke_reason = ?, update_by = ?
		WHERE operator_id = ? AND is_delete = 0 AND revoked_at IS NULL`,
		revokedAt.UTC(), reason, actor, operatorID,
	)
	return err
}

// errOpenApprovalExists 描述同目标未完结审批单冲突（包裹 ErrConflict，HTTP 层映射 409 APPROVAL_CONFLICT）。
// 与 MemoryRepository.CreateApproval 的拦截语义严格一致：同 site+action+target+digest 且
// 处于 PENDING_CHECKER / APPROVED（已通过未消费）且未过期时，禁止重复发起 1签。
var errOpenApprovalExists = fmt.Errorf("%w: 同一目标已存在未完结的 2签审批单（待复核或已通过未消费），请直接对原单完成 2签复核，或修改请求参数后重新发起", ErrConflict)

func (r *MySQLRepository) CreateApproval(ctx context.Context, a Approval, actor string, gen *idgen.Generator) error {
	// 原子防重：INSERT ... WHERE NOT EXISTS 在语句级挡住同目标未完结重复单，避免「先查后插」的竞态窗口。
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// 扫描间隔内旧单仍占用 open_target_digest 唯一键。仅释放同目标的过期通用单。
	_, err = tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status='EXPIRED',update_by=?
 WHERE site_code=? AND action_type=? AND target_order_id=? AND target_digest=?
 AND auth_mode='DEV_DUAL_OPERATOR' AND approval_no=CONCAT('APR-',id) AND is_delete=0
 AND status IN ('PENDING_CHECKER','APPROVED') AND consumed_at IS NULL AND expires_at<=UTC_TIMESTAMP(6)`,
		actor, a.SiteCode, a.ActionType, a.TargetOrderID, a.TargetDigest)
	if err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `
        INSERT INTO sys_maker_checker_approvals
			(id, approval_no, site_code, action_type, target_order_id, amount_minor, currency, dest_hash, target_digest,
			 auth_mode, maker_operator_id, maker_signed_at, status, expires_at, is_delete, create_by, update_by)
		SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?
		WHERE NOT EXISTS (
			SELECT 1 FROM sys_maker_checker_approvals
			WHERE site_code = ? AND action_type = ? AND target_order_id = ? AND target_digest = ?
			  AND status IN ('PENDING_CHECKER', 'APPROVED')
			  AND expires_at > UTC_TIMESTAMP(6)
			  AND is_delete = 0
		)`,
		a.ID, a.ApprovalNo, a.SiteCode, a.ActionType, a.TargetOrderID, a.AmountMinor, a.Currency, a.DestHash, a.TargetDigest,
		string(a.AuthMode), a.MakerOperatorID, a.MakerSignedAt.UTC(), string(a.Status), a.ExpiresAt.UTC(), actor, actor,
		a.SiteCode, a.ActionType, a.TargetOrderID, a.TargetDigest,
	)
	if err != nil {
		return mapMySQLErr(err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return errOpenApprovalExists
	}
	if err := deadline.Schedule(ctx, tx, gen, deadline.Approval, a.SiteCode, a.ID, a.ExpiresAt, actor); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *MySQLRepository) GetApprovalByID(ctx context.Context, id idgen.ID) (Approval, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT a.id, a.approval_no, a.site_code, a.action_type, a.target_order_id, a.amount_minor, a.currency, a.dest_hash, a.target_digest,
		       a.auth_mode, a.maker_operator_id, COALESCE(mk.username, ''), COALESCE(mk.display_name, ''), a.maker_signed_at,
		       a.checker_operator_id, COALESCE(ck.username, ''), COALESCE(ck.display_name, ''), a.checker_signed_at,
		       a.status, a.expires_at, a.consumed_at
		FROM sys_maker_checker_approvals a
		LEFT JOIN sys_operators mk ON mk.id = a.maker_operator_id
		LEFT JOIN sys_operators ck ON ck.id = a.checker_operator_id
		WHERE a.id = ? AND a.is_delete = 0`, id)
	return scanApproval(row)
}

func scanApproval(s interface{ Scan(...any) error }) (Approval, error) {
	var a Approval
	var authMode, status string
	var checkerID sql.NullInt64
	var checkerSignedAt, consumedAt sql.NullTime
	if err := s.Scan(
		&a.ID, &a.ApprovalNo, &a.SiteCode, &a.ActionType, &a.TargetOrderID, &a.AmountMinor, &a.Currency, &a.DestHash, &a.TargetDigest,
		&authMode, &a.MakerOperatorID, &a.MakerUsername, &a.MakerDisplayName, &a.MakerSignedAt,
		&checkerID, &a.CheckerUsername, &a.CheckerDisplayName, &checkerSignedAt,
		&status, &a.ExpiresAt, &consumedAt,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Approval{}, ErrNotFound
		}
		return Approval{}, err
	}
	a.AuthMode = ApprovalAuthMode(authMode)
	a.Status = ApprovalStatus(status)
	if checkerID.Valid {
		cid := idgen.ID(checkerID.Int64)
		a.CheckerOperatorID = &cid
	}
	if checkerSignedAt.Valid {
		t := checkerSignedAt.Time.UTC()
		a.CheckerSignedAt = &t
	}
	if consumedAt.Valid {
		t := consumedAt.Time.UTC()
		a.ConsumedAt = &t
	}
	return a, nil
}

func (r *MySQLRepository) ListApprovals(ctx context.Context, siteCode string, limit int) ([]Approval, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT a.id, a.approval_no, a.site_code, a.action_type, a.target_order_id, a.amount_minor, a.currency, a.dest_hash, a.target_digest,
		       a.auth_mode, a.maker_operator_id, COALESCE(mk.username, ''), COALESCE(mk.display_name, ''), a.maker_signed_at,
		       a.checker_operator_id, COALESCE(ck.username, ''), COALESCE(ck.display_name, ''), a.checker_signed_at,
		       a.status, a.expires_at, a.consumed_at
		FROM sys_maker_checker_approvals a
		LEFT JOIN sys_operators mk ON mk.id = a.maker_operator_id
		LEFT JOIN sys_operators ck ON ck.id = a.checker_operator_id
		WHERE a.site_code = ? AND a.is_delete = 0
		ORDER BY a.id DESC
		LIMIT ?`, siteCode, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Approval, 0)
	for rows.Next() {
		a, err := scanApproval(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) ConfirmApprovalChecker(ctx context.Context, id, checkerID idgen.ID, signedAt time.Time, actor string) (Approval, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Approval{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock row per T0-1: sys_maker_checker_approvals(id ASC)
	var makerID idgen.ID
	var authMode, status string
	var expiresAt time.Time
	err = tx.QueryRowContext(ctx, `
		SELECT maker_operator_id, auth_mode, status, expires_at
		FROM sys_maker_checker_approvals
		WHERE id = ? AND is_delete = 0
		FOR UPDATE`, id).Scan(&makerID, &authMode, &status, &expiresAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Approval{}, ErrApprovalInvalid
		}
		return Approval{}, err
	}
	if ApprovalAuthMode(authMode) != AuthModeDevDualOperator {
		return Approval{}, ErrApprovalInvalid
	}
	if makerID == checkerID {
		return Approval{}, ErrSameOperatorCoSign
	}
	if ApprovalStatus(status) == ApprovalExpired || !signedAt.UTC().Before(expiresAt.UTC()) {
		return Approval{}, ErrApprovalExpired
	}
	if ApprovalStatus(status) != ApprovalPendingChecker {
		return Approval{}, ErrApprovalInvalid
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'APPROVED', update_by = ?
		WHERE id = ? AND auth_mode = 'DEV_DUAL_OPERATOR' AND status = 'PENDING_CHECKER' AND maker_operator_id <> ? AND expires_at > UTC_TIMESTAMP(6) AND is_delete = 0`,
		checkerID, signedAt.UTC(), actor, id, checkerID,
	)
	if err != nil {
		return Approval{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Approval{}, ErrApprovalExpired
	}
	if err := tx.Commit(); err != nil {
		return Approval{}, err
	}
	return r.GetApprovalByID(ctx, id)
}

func (r *MySQLRepository) ConsumeApproval(ctx context.Context, id idgen.ID, siteCode, actionType, targetDigest string, allowDevDualCoSign bool, now time.Time, actor string) (Approval, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Approval{}, err
	}
	defer func() { _ = tx.Rollback() }()

	appr, err := ConsumeApprovalTx(ctx, tx, id, siteCode, actionType, targetDigest, allowDevDualCoSign, now, actor)
	if err != nil {
		return Approval{}, err
	}
	if err := tx.Commit(); err != nil {
		return Approval{}, err
	}
	return appr, nil
}

// ConsumeApprovalTx atomically locks and consumes a 2/2 approval inside a caller's SQL transaction
// (following T0-1 lock order: sys_maker_checker_approvals(id ASC)).
// Rejects DEV_DUAL_OPERATOR rows whenever allowDevDualCoSign is false, and requires hardware proofs for WEBAUTHN_HARDWARE.
func ConsumeApprovalTx(ctx context.Context, tx *sql.Tx, id idgen.ID, siteCode, actionType, targetDigest string, allowDevDualCoSign bool, now time.Time, actor string) (Approval, error) {
	var a Approval
	var authMode, status string
	var checkerID sql.NullInt64
	var checkerSignedAt, consumedAt sql.NullTime
	var makerKeyID, checkerKeyID sql.NullString
	var makerSig, checkerSig []byte
	err := tx.QueryRowContext(ctx, `
		SELECT id, approval_no, site_code, action_type, target_order_id, amount_minor, currency, dest_hash, target_digest,
		       auth_mode, maker_operator_id, maker_key_id, maker_signature, maker_signed_at,
		       checker_operator_id, checker_key_id, checker_signature, checker_signed_at, status, expires_at, consumed_at
		FROM sys_maker_checker_approvals
		WHERE id = ? AND is_delete = 0
		FOR UPDATE`, id).Scan(
		&a.ID, &a.ApprovalNo, &a.SiteCode, &a.ActionType, &a.TargetOrderID, &a.AmountMinor, &a.Currency, &a.DestHash, &a.TargetDigest,
		&authMode, &a.MakerOperatorID, &makerKeyID, &makerSig, &a.MakerSignedAt,
		&checkerID, &checkerKeyID, &checkerSig, &checkerSignedAt, &status, &a.ExpiresAt, &consumedAt,
	)
	if err != nil {
		return Approval{}, ErrApprovalInvalid
	}
	a.AuthMode = ApprovalAuthMode(authMode)
	a.Status = ApprovalStatus(status)
	if checkerID.Valid {
		cid := idgen.ID(checkerID.Int64)
		a.CheckerOperatorID = &cid
	}
	if checkerSignedAt.Valid {
		t := checkerSignedAt.Time.UTC()
		a.CheckerSignedAt = &t
	}
	if consumedAt.Valid {
		t := consumedAt.Time.UTC()
		a.ConsumedAt = &t
	}
	if a.AuthMode == AuthModeDevDualOperator && !allowDevDualCoSign {
		return Approval{}, ErrApprovalInvalid
	}
	if a.AuthMode == AuthModeWebAuthnHardware {
		if !makerKeyID.Valid || len(makerSig) == 0 || !checkerKeyID.Valid || len(checkerSig) == 0 {
			return Approval{}, ErrApprovalInvalid
		}
	}
	if a.Status != ApprovalApproved ||
		a.ConsumedAt != nil ||
		a.CheckerOperatorID == nil ||
		*a.CheckerOperatorID == a.MakerOperatorID ||
		a.SiteCode != siteCode ||
		a.ActionType != actionType ||
		a.TargetDigest != targetDigest ||
		!now.UTC().Before(a.ExpiresAt.UTC()) {
		return Approval{}, ErrApprovalInvalid
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET status = 'CONSUMED', consumed_at = ?, update_by = ?
		WHERE id = ? AND status = 'APPROVED' AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(6) AND is_delete = 0`,
		now.UTC(), actor, id,
	)
	if err != nil {
		return Approval{}, err
	}
	n, _ := res.RowsAffected()
	if n != 1 {
		return Approval{}, ErrApprovalInvalid
	}
	if err := deadline.Cancel(ctx, tx, deadline.Approval, a.SiteCode, a.ID, actor); err != nil {
		return Approval{}, err
	}
	ts := now.UTC()
	a.Status = ApprovalConsumed
	a.ConsumedAt = &ts
	return a, nil
}

func (r *MySQLRepository) AppendAuditLog(ctx context.Context, entry AuditLogEntry) error {
	var beforeArg, afterArg any
	if len(entry.BeforeJSON) > 0 {
		beforeArg = string(entry.BeforeJSON)
	}
	if len(entry.AfterJSON) > 0 {
		afterArg = string(entry.AfterJSON)
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO sys_audit_logs
			(id, operator_id, site_code, action, resource_type, resource_id, request_id, before_json, after_json, is_delete, create_by, update_by, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
		entry.ID, entry.OperatorID, entry.SiteCode, entry.Action, entry.ResourceType, entry.ResourceID, entry.RequestID,
		beforeArg, afterArg, entry.CreateBy, entry.CreateBy, entry.CreatedAt.UTC(),
	)
	return err
}

func boolToTinyInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func mapMySQLErr(err error) error {
	if err == nil {
		return nil
	}
	if strings.Contains(err.Error(), "1062") || strings.Contains(strings.ToLower(err.Error()), "duplicate") {
		return ErrConflict
	}
	return err
}

func (r *MySQLRepository) ListOperators(ctx context.Context, search, status string) ([]OperatorSummary, error) {
	where := []string{"is_delete = 0"}
	args := make([]any, 0, 4)
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" && st != "ALL" {
		where = append(where, "status = ?")
		args = append(args, st)
	}
	query := `
		SELECT id, username, display_name, status, is_super_admin, allowed_sites_json, preferred_locale, last_login_at
		FROM sys_operators
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY id ASC`
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ops := make([]OperatorSummary, 0)
	byID := make(map[idgen.ID]int)
	for rows.Next() {
		var op Operator
		var stStr string
		var isSuper int
		var sitesRaw []byte
		var lastLogin sql.NullTime
		if err := rows.Scan(&op.ID, &op.Username, &op.DisplayName, &stStr, &isSuper, &sitesRaw, &op.PreferredLocale, &lastLogin); err != nil {
			return nil, err
		}
		op.Status = OperatorStatus(stStr)
		op.IsSuperAdmin = isSuper == 1
		_ = json.Unmarshal(sitesRaw, &op.AllowedSites)
		if op.AllowedSites == nil {
			op.AllowedSites = []string{}
		}
		if lastLogin.Valid {
			t := lastLogin.Time.UTC()
			op.LastLoginAt = &t
		}
		byID[op.ID] = len(ops)
		ops = append(ops, OperatorSummary{Operator: op, RoleCodes: []string{}})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rRows, err := r.db.QueryContext(ctx, `
		SELECT oor.operator_id, r.role_code
		FROM sys_operator_roles oor
		JOIN sys_roles r ON r.id = oor.role_id AND r.is_delete = 0
		WHERE oor.is_delete = 0
		ORDER BY r.id ASC`)
	if err != nil {
		return nil, err
	}
	defer rRows.Close()
	for rRows.Next() {
		var opID idgen.ID
		var rc string
		if err := rRows.Scan(&opID, &rc); err != nil {
			return nil, err
		}
		if idx, ok := byID[opID]; ok {
			ops[idx].RoleCodes = append(ops[idx].RoleCodes, rc)
		}
	}
	if err := rRows.Err(); err != nil {
		return nil, err
	}

	q := strings.ToLower(strings.TrimSpace(search))
	if q == "" {
		return ops, nil
	}
	filtered := make([]OperatorSummary, 0, len(ops))
	for _, item := range ops {
		if strings.Contains(strings.ToLower(item.Username), q) ||
			strings.Contains(strings.ToLower(item.DisplayName), q) ||
			strings.Contains(strings.ToLower(strings.Join(item.RoleCodes, ",")), q) {
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (r *MySQLRepository) GetOperatorRoleCodes(ctx context.Context, id idgen.ID) ([]string, error) {
	var exists int
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM sys_operators WHERE id = ? AND is_delete = 0`, id).Scan(&exists); err != nil {
		return nil, err
	}
	if exists == 0 {
		return nil, ErrNotFound
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT r.role_code
		FROM sys_operator_roles or2
		JOIN sys_roles r ON r.id = or2.role_id
		WHERE or2.operator_id = ? AND or2.is_delete = 0 AND r.is_delete = 0
		ORDER BY r.id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]string, 0, 4)
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			return nil, err
		}
		out = append(out, code)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) UpdateOperator(ctx context.Context, op Operator, roleCodes []string, actor string) error {
	sitesJSON, err := json.Marshal(op.AllowedSites)
	if err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var curIsSuper int
	var curStatus string
	err = tx.QueryRowContext(ctx, `
		SELECT is_super_admin, status FROM sys_operators
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, op.ID).Scan(&curIsSuper, &curStatus)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if curIsSuper == 1 && OperatorStatus(curStatus) == OperatorActive && !op.IsSuperAdmin {
		if err := ensureMoreThanOneActiveSuperTx(ctx, tx); err != nil {
			return err
		}
	}
	// 角色旁路兜底：内置 SUPER_ADMIN 角色仅允许绑定到超管账号本身
	for _, code := range roleCodes {
		if strings.TrimSpace(code) == "SUPER_ADMIN" && !op.IsSuperAdmin {
			return ErrSuperAdminRequired
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_operators
		SET display_name = ?, is_super_admin = ?, allowed_sites_json = ?, preferred_locale = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`,
		op.DisplayName, boolToTinyInt(op.IsSuperAdmin), string(sitesJSON), op.PreferredLocale, actor, op.ID,
	); err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_operator_roles SET is_delete = 1, update_by = ?
		WHERE operator_id = ? AND is_delete = 0`, actor, op.ID,
	); err != nil {
		return err
	}
	for _, code := range roleCodes {
		rc := strings.TrimSpace(code)
		if rc == "" {
			continue
		}
		var roleID idgen.ID
		err := tx.QueryRowContext(ctx, `SELECT id FROM sys_roles WHERE role_code = ? AND is_delete = 0`, rc).Scan(&roleID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("%w: role %q not found", ErrInvalidInput, rc)
			}
			return err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sys_operator_roles (operator_id, role_id, is_delete, create_by, update_by)
			VALUES (?, ?, 0, ?, ?)
			ON DUPLICATE KEY UPDATE is_delete = 0, update_by = VALUES(update_by)`,
			op.ID, roleID, actor, actor,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) UpdateOperatorPassword(ctx context.Context, id idgen.ID, passwordHash, revokeReason string, revokedAt time.Time, actor string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `
		UPDATE sys_operators SET password_hash = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`, passwordHash, actor, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		var exists int
		if qErr := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM sys_operators WHERE id = ? AND is_delete = 0`, id).Scan(&exists); qErr != nil {
			return qErr
		}
		if exists == 0 {
			return ErrNotFound
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_operator_sessions
		SET revoked_at = ?, revoke_reason = ?, update_by = ?
		WHERE operator_id = ? AND is_delete = 0 AND revoked_at IS NULL`,
		revokedAt.UTC(), revokeReason, actor, id,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *MySQLRepository) UpdateOperatorStatusWithRevoke(ctx context.Context, id idgen.ID, status OperatorStatus, revokeReason string, revokedAt time.Time, actor string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var curIsSuper int
	var curStatus string
	err = tx.QueryRowContext(ctx, `
		SELECT is_super_admin, status FROM sys_operators
		WHERE id = ? AND is_delete = 0 FOR UPDATE`, id).Scan(&curIsSuper, &curStatus)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if curIsSuper == 1 && OperatorStatus(curStatus) == OperatorActive && status != OperatorActive {
		if err := ensureMoreThanOneActiveSuperTx(ctx, tx); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_operators SET status = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`, string(status), actor, id,
	); err != nil {
		return err
	}
	if status != OperatorActive {
		if _, err := tx.ExecContext(ctx, `
			UPDATE sys_operator_sessions
			SET revoked_at = ?, revoke_reason = ?, update_by = ?
			WHERE operator_id = ? AND is_delete = 0 AND revoked_at IS NULL`,
			revokedAt.UTC(), revokeReason, actor, id,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func ensureMoreThanOneActiveSuperTx(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `
		SELECT id FROM sys_operators
		WHERE is_super_admin = 1 AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC
		FOR UPDATE`)
	if err != nil {
		return err
	}
	count := 0
	for rows.Next() {
		count++
	}
	closeErr := rows.Err()
	_ = rows.Close()
	if closeErr != nil {
		return closeErr
	}
	if count <= 1 {
		return ErrLastSuperAdmin
	}
	return nil
}

func (r *MySQLRepository) ListRoles(ctx context.Context) ([]RoleSummary, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, role_code, role_name, description, is_enabled
		FROM sys_roles
		WHERE is_delete = 0
		ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	roles := make([]RoleSummary, 0)
	byID := make(map[idgen.ID]int)
	for rows.Next() {
		var rs RoleSummary
		var en int
		if err := rows.Scan(&rs.ID, &rs.RoleCode, &rs.RoleName, &rs.Description, &en); err != nil {
			return nil, err
		}
		rs.IsEnabled = en == 1
		rs.Builtin = rs.RoleCode == "SUPER_ADMIN"
		rs.MenuIDs = []idgen.ID{}
		byID[rs.ID] = len(roles)
		roles = append(roles, rs)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	cntRows, err := r.db.QueryContext(ctx, `
		SELECT oor.role_id, COUNT(DISTINCT oor.operator_id)
		FROM sys_operator_roles oor
		JOIN sys_operators o ON o.id = oor.operator_id AND o.is_delete = 0
		WHERE oor.is_delete = 0
		GROUP BY oor.role_id`)
	if err != nil {
		return nil, err
	}
	defer cntRows.Close()
	for cntRows.Next() {
		var rid idgen.ID
		var cnt int
		if err := cntRows.Scan(&rid, &cnt); err != nil {
			return nil, err
		}
		if idx, ok := byID[rid]; ok {
			roles[idx].OperatorCount = cnt
		}
	}
	if err := cntRows.Err(); err != nil {
		return nil, err
	}

	rmRows, err := r.db.QueryContext(ctx, `
		SELECT rm.role_id, rm.menu_id
		FROM sys_role_menus rm
		JOIN sys_menus m ON m.id = rm.menu_id AND m.is_delete = 0
		WHERE rm.is_delete = 0
		ORDER BY rm.menu_id ASC`)
	if err != nil {
		return nil, err
	}
	defer rmRows.Close()
	for rmRows.Next() {
		var rid, mid idgen.ID
		if err := rmRows.Scan(&rid, &mid); err != nil {
			return nil, err
		}
		if idx, ok := byID[rid]; ok {
			roles[idx].MenuIDs = append(roles[idx].MenuIDs, mid)
		}
	}
	return roles, rmRows.Err()
}

func (r *MySQLRepository) CreateRole(ctx context.Context, role RoleSummary, actor string) (RoleSummary, error) {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO sys_roles (id, role_code, role_name, description, is_enabled, is_delete, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
		role.ID, role.RoleCode, role.RoleName, role.Description, boolToTinyInt(role.IsEnabled), actor, actor,
	)
	if err != nil {
		return RoleSummary{}, mapMySQLErr(err)
	}
	role.Builtin = role.RoleCode == "SUPER_ADMIN"
	role.MenuIDs = []idgen.ID{}
	return role, nil
}

func (r *MySQLRepository) UpdateRole(ctx context.Context, role RoleSummary, actor string) (RoleSummary, error) {
	var code string
	err := r.db.QueryRowContext(ctx, `SELECT role_code FROM sys_roles WHERE id = ? AND is_delete = 0`, role.ID).Scan(&code)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return RoleSummary{}, ErrNotFound
		}
		return RoleSummary{}, err
	}
	if code == "SUPER_ADMIN" {
		return RoleSummary{}, ErrProtectedResource
	}
	if _, err := r.db.ExecContext(ctx, `
		UPDATE sys_roles SET role_name = ?, description = ?, is_enabled = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`,
		role.RoleName, role.Description, boolToTinyInt(role.IsEnabled), actor, role.ID,
	); err != nil {
		return RoleSummary{}, err
	}
	role.RoleCode = code
	role.Builtin = false
	return role, nil
}

func (r *MySQLRepository) ReplaceRoleMenus(ctx context.Context, roleID idgen.ID, menuIDs []idgen.ID, actor string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var code string
	err = tx.QueryRowContext(ctx, `SELECT role_code FROM sys_roles WHERE id = ? AND is_delete = 0 FOR UPDATE`, roleID).Scan(&code)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if code == "SUPER_ADMIN" {
		return ErrProtectedResource
	}
	if _, err := tx.ExecContext(ctx, `UPDATE sys_role_menus SET is_delete = 1, update_by = ? WHERE role_id = ? AND is_delete = 0`, actor, roleID); err != nil {
		return err
	}
	seen := make(map[idgen.ID]bool, len(menuIDs))
	for _, mid := range menuIDs {
		if seen[mid] {
			continue
		}
		seen[mid] = true
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM sys_menus WHERE id = ? AND is_delete = 0`, mid).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sys_role_menus (role_id, menu_id, is_delete, create_by, update_by)
			VALUES (?, ?, 0, ?, ?)
			ON DUPLICATE KEY UPDATE is_delete = 0, update_by = VALUES(update_by)`,
			roleID, mid, actor, actor,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) ListAllMenus(ctx context.Context) ([]MenuAdminItem, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled
		FROM sys_menus
		WHERE is_delete = 0
		ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]MenuAdminItem, 0)
	for rows.Next() {
		var item MenuAdminItem
		var titleRaw []byte
		var en int
		if err := rows.Scan(&item.ID, &item.ParentID, &item.MenuCode, &item.PermCode, &item.MenuType, &titleRaw, &item.RoutePath, &item.SortOrder, &en); err != nil {
			return nil, err
		}
		item.TitleI18n = json.RawMessage(append([]byte(nil), titleRaw...))
		item.IsEnabled = en == 1
		item.Protected = isProtectedMenuCode(item.MenuCode)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) UpdateMenu(ctx context.Context, id idgen.ID, titleI18n json.RawMessage, sortOrder int, isEnabled bool, actor string) (MenuAdminItem, error) {
	var item MenuAdminItem
	var titleRaw []byte
	var curEn int
	err := r.db.QueryRowContext(ctx, `
		SELECT id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled
		FROM sys_menus WHERE id = ? AND is_delete = 0`, id).
		Scan(&item.ID, &item.ParentID, &item.MenuCode, &item.PermCode, &item.MenuType, &titleRaw, &item.RoutePath, &item.SortOrder, &curEn)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return MenuAdminItem{}, ErrNotFound
		}
		return MenuAdminItem{}, err
	}
	item.Protected = isProtectedMenuCode(item.MenuCode)
	if item.Protected && !isEnabled {
		return MenuAdminItem{}, ErrProtectedResource
	}
	nextTitle := json.RawMessage(append([]byte(nil), titleRaw...))
	if len(titleI18n) > 0 {
		nextTitle = titleI18n
	}
	if _, err := r.db.ExecContext(ctx, `
		UPDATE sys_menus SET title_i18n = ?, sort_order = ?, is_enabled = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`,
		string(nextTitle), sortOrder, boolToTinyInt(isEnabled), actor, id,
	); err != nil {
		return MenuAdminItem{}, err
	}
	item.TitleI18n = nextTitle
	item.SortOrder = sortOrder
	item.IsEnabled = isEnabled
	return item, nil
}
