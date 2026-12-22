package auth

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/platform/idgen"
)

type Repository interface {
	FindUserByIdentity(ctx context.Context, providerNamespace, subjectKey string) (*User, error)
	FindUserByID(ctx context.Context, userID idgen.ID) (*User, error)
	CreateUserWithIdentityAndClaimTx(ctx context.Context, user User, identity Identity, claim VerificationClaim) (*User, bool, error)
	CreateSession(ctx context.Context, session Session, actor string) error
	FindActiveSessionByTokenHash(ctx context.Context, tokenHash string) (*Session, *User, error)
	TouchSessionIdle(ctx context.Context, sessionID idgen.ID, newIdleExpiresAt, nowUTC time.Time) error
	RevokeSession(ctx context.Context, sessionID idgen.ID, actor string, nowUTC time.Time) error
	RevokeAllUserSessions(ctx context.Context, userID idgen.ID, actor string, nowUTC time.Time) error
	SetUserFrozen(ctx context.Context, userID idgen.ID, frozen bool, actor string, nowUTC time.Time) error
}

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func isMySQLDuplicateErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func (r *MySQLRepository) FindUserByIdentity(ctx context.Context, providerNamespace, subjectKey string) (*User, error) {
	const q = `
SELECT u.id, u.public_uid, u.site_code, u.home_currency, u.account_mode,
       u.is_frozen, u.first_deposit_completed, u.active_primary_rail, u.first_deposit_rail,
       u.created_at, u.updated_at
FROM bd_user_identities i
INNER JOIN bd_users u ON u.id = i.user_id AND u.is_delete = 0
WHERE i.active_identity_key = ? AND i.is_delete = 0
LIMIT 1`
	activeKey := providerNamespace + ":" + subjectKey
	var u User
	var frozenInt, firstDepInt int
	err := r.db.QueryRowContext(ctx, q, activeKey).Scan(
		&u.ID, &u.PublicUID, &u.SiteCode, &u.HomeCurrency, &u.AccountMode,
		&frozenInt, &firstDepInt, &u.ActivePrimaryRail, &u.FirstDepositRail,
		&u.CreatedAt, &u.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	u.IsFrozen = frozenInt == 1
	u.FirstDepositCompleted = firstDepInt == 1
	return &u, nil
}

func (r *MySQLRepository) FindUserByID(ctx context.Context, userID idgen.ID) (*User, error) {
	const q = `
SELECT id, public_uid, site_code, home_currency, account_mode,
       is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail,
       created_at, updated_at
FROM bd_users
WHERE id = ? AND is_delete = 0
LIMIT 1`
	var u User
	var frozenInt, firstDepInt int
	err := r.db.QueryRowContext(ctx, q, userID).Scan(
		&u.ID, &u.PublicUID, &u.SiteCode, &u.HomeCurrency, &u.AccountMode,
		&frozenInt, &firstDepInt, &u.ActivePrimaryRail, &u.FirstDepositRail,
		&u.CreatedAt, &u.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	u.IsFrozen = frozenInt == 1
	u.FirstDepositCompleted = firstDepInt == 1
	return &u, nil
}

func (r *MySQLRepository) CreateUserWithIdentityAndClaimTx(ctx context.Context, user User, identity Identity, claim VerificationClaim) (*User, bool, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()

	actor := "usr:" + user.PublicUID
	const insUser = `
INSERT INTO bd_users (
    id, public_uid, site_code, home_currency, account_mode,
    is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, 0, 0, '', '', 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, insUser,
		user.ID, user.PublicUID, user.SiteCode, user.HomeCurrency, user.AccountMode,
		actor, actor, user.CreatedAt.UTC(), user.UpdatedAt.UTC(),
	); err != nil {
		return nil, false, err
	}

	const insIdent = `
INSERT INTO bd_user_identities (
    id, user_id, provider_namespace, subject_key, verified_at,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, insIdent,
		identity.ID, identity.UserID, identity.ProviderNamespace, identity.SubjectKey, identity.VerifiedAt.UTC(),
		actor, actor, user.CreatedAt.UTC(), user.UpdatedAt.UTC(),
	); err != nil {
		if isMySQLDuplicateErr(err) {
			_ = tx.Rollback()
			existing, findErr := r.FindUserByIdentity(ctx, identity.ProviderNamespace, identity.SubjectKey)
			if findErr != nil {
				return nil, false, findErr
			}
			return existing, false, nil
		}
		return nil, false, err
	}

	const insClaim = `
INSERT INTO bd_user_verification_claims (
    id, user_id, claim_type, claim_hmac, assurance_level, verified_at,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, insClaim,
		claim.ID, claim.UserID, claim.ClaimType, claim.ClaimHMAC, claim.AssuranceLevel, claim.VerifiedAt.UTC(),
		actor, actor, user.CreatedAt.UTC(), user.UpdatedAt.UTC(),
	); err != nil {
		return nil, false, err
	}

	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	uCopy := user
	return &uCopy, true, nil
}

func (r *MySQLRepository) CreateSession(ctx context.Context, s Session, actor string) error {
	const q = `
INSERT INTO bd_user_sessions (
    id, user_id, site_code, token_hash, sign_key_cipher, device_id, client_type,
    idle_expires_at, absolute_expires_at, last_touched_at, revoked_at,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`
	_, err := r.db.ExecContext(ctx, q,
		s.ID, s.UserID, s.SiteCode, s.TokenHash, s.SignKeyCipher, s.DeviceID, s.ClientType,
		s.IdleExpiresAt.UTC(), s.AbsoluteExpiresAt.UTC(), s.LastTouchedAt.UTC(),
		actor, actor, s.CreatedAt.UTC(), s.CreatedAt.UTC(),
	)
	return err
}

func (r *MySQLRepository) FindActiveSessionByTokenHash(ctx context.Context, tokenHash string) (*Session, *User, error) {
	const q = `
SELECT s.id, s.user_id, s.site_code, s.token_hash, s.sign_key_cipher, s.device_id, s.client_type,
       s.idle_expires_at, s.absolute_expires_at, s.last_touched_at, s.revoked_at, s.created_at,
       u.id, u.public_uid, u.site_code, u.home_currency, u.account_mode,
       u.is_frozen, u.first_deposit_completed, u.active_primary_rail, u.first_deposit_rail,
       u.created_at, u.updated_at
FROM bd_user_sessions s
INNER JOIN bd_users u ON u.id = s.user_id AND u.is_delete = 0
WHERE s.token_hash = ? AND s.is_delete = 0
LIMIT 1`
	var s Session
	var u User
	var revoked sql.NullTime
	var frozenInt, firstDepInt int
	err := r.db.QueryRowContext(ctx, q, tokenHash).Scan(
		&s.ID, &s.UserID, &s.SiteCode, &s.TokenHash, &s.SignKeyCipher, &s.DeviceID, &s.ClientType,
		&s.IdleExpiresAt, &s.AbsoluteExpiresAt, &s.LastTouchedAt, &revoked, &s.CreatedAt,
		&u.ID, &u.PublicUID, &u.SiteCode, &u.HomeCurrency, &u.AccountMode,
		&frozenInt, &firstDepInt, &u.ActivePrimaryRail, &u.FirstDepositRail,
		&u.CreatedAt, &u.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, err
	}
	if revoked.Valid {
		t := revoked.Time.UTC()
		s.RevokedAt = &t
	}
	u.IsFrozen = frozenInt == 1
	u.FirstDepositCompleted = firstDepInt == 1
	return &s, &u, nil
}

func (r *MySQLRepository) TouchSessionIdle(ctx context.Context, sessionID idgen.ID, newIdleExpiresAt, nowUTC time.Time) error {
	const q = `
UPDATE bd_user_sessions
SET idle_expires_at = ?, last_touched_at = ?, updated_at = ?
WHERE id = ? AND is_delete = 0 AND revoked_at IS NULL`
	_, err := r.db.ExecContext(ctx, q, newIdleExpiresAt.UTC(), nowUTC.UTC(), nowUTC.UTC(), sessionID)
	return err
}

func (r *MySQLRepository) RevokeSession(ctx context.Context, sessionID idgen.ID, actor string, nowUTC time.Time) error {
	const q = `
UPDATE bd_user_sessions
SET revoked_at = ?, update_by = ?, updated_at = ?
WHERE id = ? AND is_delete = 0 AND revoked_at IS NULL`
	_, err := r.db.ExecContext(ctx, q, nowUTC.UTC(), strings.TrimSpace(actor), nowUTC.UTC(), sessionID)
	return err
}

func (r *MySQLRepository) RevokeAllUserSessions(ctx context.Context, userID idgen.ID, actor string, nowUTC time.Time) error {
	const q = `
UPDATE bd_user_sessions
SET revoked_at = ?, update_by = ?, updated_at = ?
WHERE user_id = ? AND is_delete = 0 AND revoked_at IS NULL`
	_, err := r.db.ExecContext(ctx, q, nowUTC.UTC(), strings.TrimSpace(actor), nowUTC.UTC(), userID)
	return err
}

func (r *MySQLRepository) SetUserFrozen(ctx context.Context, userID idgen.ID, frozen bool, actor string, nowUTC time.Time) error {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	val := 0
	if frozen {
		val = 1
	}
	const updUser = `
UPDATE bd_users
SET is_frozen = ?, update_by = ?, updated_at = ?
WHERE id = ? AND is_delete = 0`
	res, err := tx.ExecContext(ctx, updUser, val, strings.TrimSpace(actor), nowUTC.UTC(), userID)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	if frozen {
		const revAll = `
UPDATE bd_user_sessions
SET revoked_at = ?, update_by = ?, updated_at = ?
WHERE user_id = ? AND is_delete = 0 AND revoked_at IS NULL`
		if _, err := tx.ExecContext(ctx, revAll, nowUTC.UTC(), strings.TrimSpace(actor), nowUTC.UTC(), userID); err != nil {
			return err
		}
	}
	return tx.Commit()
}
