package adminauth

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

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
		var roleID idgen.ID
		err := tx.QueryRowContext(ctx, `SELECT id FROM sys_roles WHERE role_code = ? AND is_delete = 0 AND is_enabled = 1`, strings.TrimSpace(code)).Scan(&roleID)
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

func (r *MySQLRepository) CreateApproval(ctx context.Context, a Approval, actor string) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO sys_maker_checker_approvals
			(id, approval_no, site_code, action_type, target_order_id, amount_minor, currency, dest_hash, target_digest,
			 auth_mode, maker_operator_id, maker_signed_at, status, expires_at, is_delete, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
		a.ID, a.ApprovalNo, a.SiteCode, a.ActionType, a.TargetOrderID, a.AmountMinor, a.Currency, a.DestHash, a.TargetDigest,
		string(a.AuthMode), a.MakerOperatorID, a.MakerSignedAt.UTC(), string(a.Status), a.ExpiresAt.UTC(), actor, actor,
	)
	return mapMySQLErr(err)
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
	if ApprovalStatus(status) != ApprovalPendingChecker || !signedAt.UTC().Before(expiresAt.UTC()) {
		return Approval{}, ErrApprovalInvalid
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'APPROVED', update_by = ?
		WHERE id = ? AND auth_mode = 'DEV_DUAL_OPERATOR' AND status = 'PENDING_CHECKER' AND maker_operator_id <> ? AND is_delete = 0`,
		checkerID, signedAt.UTC(), actor, id, checkerID,
	)
	if err != nil {
		return Approval{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Approval{}, ErrApprovalInvalid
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
		WHERE id = ? AND status = 'APPROVED' AND consumed_at IS NULL AND is_delete = 0`,
		now.UTC(), actor, id,
	)
	if err != nil {
		return Approval{}, err
	}
	n, _ := res.RowsAffected()
	if n != 1 {
		return Approval{}, ErrApprovalInvalid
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
