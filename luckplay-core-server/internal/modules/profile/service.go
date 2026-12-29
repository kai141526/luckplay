package profile

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
	"golang.org/x/text/unicode/norm"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/i18n"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

const (
	MaxNicknameRunes  = 32
	MaxAvatarBytes    = 2 << 20 // 2 MiB
	AvatarPresetCount = 20
)

var (
	ErrInvalidInput          = errors.New("profile: invalid input")
	ErrInvalidNickname       = errors.New("profile: nickname must be <= 32 characters without control characters")
	ErrInvalidAvatar         = errors.New("profile: invalid preset avatar or unsupported image format")
	ErrNotFound              = errors.New("profile: user not found")
	ErrAccountFrozen         = errors.New("profile: account is frozen")
	ErrInflightCashoutLocked = errors.New("profile: email change is locked while a cashout order is in progress")
	ErrCurrentEmailMismatch  = errors.New("profile: current email does not match this account")
	ErrSameEmail             = errors.New("profile: new email must differ from current email")
	ErrEmailAlreadyInUse     = errors.New("profile: new email is already registered to another account")
	ErrOTPDeliveryFailed     = errors.New("profile: failed to deliver verification code")
)

type ProfileDTO struct {
	PreferredLocale      string   `json:"preferred_locale"`
	UserID               idgen.ID `json:"user_id"`
	PublicUID            string   `json:"public_uid"`
	SiteCode             string   `json:"site_code"`
	Nickname             string   `json:"nickname"`
	DisplayName          string   `json:"display_name"`
	NicknameHidden       bool     `json:"nickname_hidden"`
	NicknameHiddenReason string   `json:"nickname_hidden_reason,omitempty"`
	AvatarKind           string   `json:"avatar_kind"`
	AvatarPresetID       string   `json:"avatar_preset_id"`
	AvatarMediaKey       string   `json:"avatar_media_key,omitempty"`
	AvatarMediaURL       string   `json:"avatar_media_url,omitempty"`
	HasInflightCashout   bool     `json:"has_inflight_cashout"`
	Version              uint64   `json:"version"`
}

type UpdateProfileInput struct {
	PreferredLocale *string `json:"preferred_locale,omitempty"`
	Nickname        *string `json:"nickname,omitempty"`
	AvatarKind      string  `json:"avatar_kind,omitempty"`      // PRESET | UPLOAD
	AvatarPresetID  string  `json:"avatar_preset_id,omitempty"` // px-01..px-20
	AvatarMediaKey  string  `json:"avatar_media_key,omitempty"`
}

func (s *Service) SetEmailDelivery(d auth.EmailDelivery) { s.delivery = d }

type Service struct {
	delivery           auth.EmailDelivery
	db                 *sql.DB
	idGen              *idgen.Generator
	adminAuth          *adminauth.Service
	hub                auth.HubClient
	otps               auth.OTPStore
	objStore           mediastore.ObjectStore
	publicMediaBaseURL string
	piiHMACKey         []byte
	clock              func() time.Time
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	adminAuth *adminauth.Service,
	hub auth.HubClient,
	otps auth.OTPStore,
	objStore mediastore.ObjectStore,
	publicMediaBaseURL string,
	piiHMACKey []byte,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if otps == nil {
		otps = auth.NewMemoryOTPStore(clock)
	}
	return &Service{
		db:                 db,
		idGen:              idGen,
		adminAuth:          adminAuth,
		hub:                hub,
		otps:               otps,
		objStore:           objStore,
		publicMediaBaseURL: strings.TrimRight(strings.TrimSpace(publicMediaBaseURL), "/"),
		piiHMACKey:         append([]byte(nil), piiHMACKey...),
		clock:              clock,
	}
}

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

// ValidateAndNormalizeNickname applies Unicode NFC normalization, trims surrounding whitespace,
// rejects control/format spoofing characters, and enforces <= 32 runes.
func ValidateAndNormalizeNickname(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", ErrInvalidNickname
	}
	nfc := strings.TrimSpace(norm.NFC.String(raw))
	if nfc == "" {
		return "", nil
	}
	if utf8.RuneCountInString(nfc) > MaxNicknameRunes {
		return "", ErrInvalidNickname
	}
	for _, r := range nfc {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return "", ErrInvalidNickname
		}
	}
	return nfc, nil
}

// ValidPresetAvatarID enforces strict whitelist px-01 .. px-20 with ASCII digits only.
func ValidPresetAvatarID(id string) bool {
	id = strings.TrimSpace(id)
	if len(id) != 5 || id[0] != 'p' || id[1] != 'x' || id[2] != '-' {
		return false
	}
	if id[3] < '0' || id[3] > '9' || id[4] < '0' || id[4] > '9' {
		return false
	}
	n := int(id[3]-'0')*10 + int(id[4]-'0')
	return n >= 1 && n <= AvatarPresetCount
}

func formatDisplayName(publicUID, nickname string, hidden bool) string {
	if !hidden && strings.TrimSpace(nickname) != "" {
		return strings.TrimSpace(nickname)
	}
	suffix := publicUID
	if len(suffix) > 4 {
		suffix = suffix[len(suffix)-4:]
	}
	return "Player #" + suffix
}

func (s *Service) resolveMediaURL(key string) string {
	k := strings.TrimLeft(strings.TrimSpace(key), "/")
	if k == "" {
		return ""
	}
	if s.publicMediaBaseURL != "" {
		return s.publicMediaBaseURL + "/" + k
	}
	return "/api/v1/public/avatars/" + k
}

// OpenPublicAvatar validates and opens an uploaded avatar object with strict MIME derived from extension.
func (s *Service) OpenPublicAvatar(ctx context.Context, rawKey string) (io.ReadCloser, string, error) {
	if s.objStore == nil {
		return nil, "", ErrNotFound
	}
	clean, err := mediastore.CleanKey(strings.TrimLeft(strings.TrimSpace(rawKey), "/"))
	if err != nil || !strings.HasPrefix(clean, "perm/avatars/") {
		return nil, "", ErrNotFound
	}
	var mimeType string
	switch strings.ToLower(path.Ext(clean)) {
	case ".png":
		mimeType = "image/png"
	case ".jpg", ".jpeg":
		mimeType = "image/jpeg"
	case ".webp":
		mimeType = "image/webp"
	default:
		return nil, "", ErrNotFound
	}
	rc, err := s.objStore.Open(ctx, clean)
	if err != nil {
		if errors.Is(err, mediastore.ErrNotFound) {
			return nil, "", ErrNotFound
		}
		return nil, "", err
	}
	return rc, mimeType, nil
}

func (s *Service) hasInflightCashout(ctx context.Context, q interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}, userID idgen.ID, forUpdate bool) (bool, error) {
	sqlStr := `SELECT COUNT(*) FROM br_buyback_orders WHERE user_id = ? AND status NOT IN ('COMPLETED','REJECTED','CANCELLED') AND is_delete = 0`
	if forUpdate {
		sqlStr += ` FOR UPDATE`
	}
	var cnt int
	if err := q.QueryRowContext(ctx, sqlStr, userID).Scan(&cnt); err != nil {
		return false, err
	}
	return cnt > 0, nil
}

func (s *Service) GetProfile(ctx context.Context, siteCode string, userID idgen.ID, publicUID string) (ProfileDTO, error) {
	out := ProfileDTO{
		UserID:         userID,
		PublicUID:      publicUID,
		SiteCode:       strings.ToUpper(strings.TrimSpace(siteCode)),
		AvatarKind:     "PRESET",
		AvatarPresetID: "px-01",
		Version:        0,
	}
	var hiddenInt int
	err := s.db.QueryRowContext(ctx, `
		SELECT nickname, nickname_hidden, nickname_hidden_reason, avatar_kind, avatar_preset_id, avatar_media_key, version, COALESCE(preferred_locale, 'en')
		FROM bd_user_profiles WHERE user_id = ? AND is_delete = 0`, userID).
		Scan(&out.Nickname, &hiddenInt, &out.NicknameHiddenReason, &out.AvatarKind, &out.AvatarPresetID, &out.AvatarMediaKey, &out.Version, &out.PreferredLocale)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ProfileDTO{}, err
	}
	out.PreferredLocale = i18n.Locale(out.PreferredLocale)
	out.NicknameHidden = hiddenInt == 1
	out.DisplayName = formatDisplayName(publicUID, out.Nickname, out.NicknameHidden)
	if out.AvatarKind == "UPLOAD" && out.AvatarMediaKey != "" {
		out.AvatarMediaURL = s.resolveMediaURL(out.AvatarMediaKey)
	}
	inflight, err := s.hasInflightCashout(ctx, s.db, userID, false)
	if err == nil {
		out.HasInflightCashout = inflight
	}
	return out, nil
}

func (s *Service) UpdateProfile(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, in UpdateProfileInput) (ProfileDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + publicUID

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ProfileDTO{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1a] Lock bd_users
	var frozenInt int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&frozenInt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ProfileDTO{}, ErrNotFound
		}
		return ProfileDTO{}, err
	}
	if frozenInt == 1 {
		return ProfileDTO{}, ErrAccountFrozen
	}

	// Ensure profile row exists and lock it
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_profiles (
			user_id, site_code, nickname, nickname_hidden, nickname_hidden_reason,
			avatar_kind, avatar_preset_id, avatar_media_key, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, '', 0, '', 'PRESET', 'px-01', '', 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`,
		userID, site, actor, actor, now, now); err != nil {
		return ProfileDTO{}, err
	}

	var curNick, curReason, curKind, curPreset, curMedia string
	var curHiddenInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT nickname, nickname_hidden, nickname_hidden_reason, avatar_kind, avatar_preset_id, avatar_media_key
		FROM bd_user_profiles WHERE user_id = ? FOR UPDATE`, userID).
		Scan(&curNick, &curHiddenInt, &curReason, &curKind, &curPreset, &curMedia); err != nil {
		return ProfileDTO{}, err
	}

	var locale *string
	if in.PreferredLocale != nil {
		resolved := i18n.Locale(*in.PreferredLocale)
		locale = &resolved
	}
	nextNick := curNick
	nextHidden := curHiddenInt
	nextReason := curReason
	if in.Nickname != nil {
		normNick, err := ValidateAndNormalizeNickname(*in.Nickname)
		if err != nil {
			return ProfileDTO{}, err
		}
		// Player changing their nickname to a fresh compliant value clears prior moderation hide flag
		if normNick != curNick {
			nextNick = normNick
			if normNick != "" {
				nextHidden = 0
				nextReason = ""
			}
		}
	}

	nextKind := curKind
	nextPreset := curPreset
	nextMedia := curMedia
	if kind := strings.ToUpper(strings.TrimSpace(in.AvatarKind)); kind != "" {
		switch kind {
		case "PRESET":
			preset := strings.TrimSpace(in.AvatarPresetID)
			if !ValidPresetAvatarID(preset) {
				return ProfileDTO{}, ErrInvalidAvatar
			}
			nextKind = "PRESET"
			nextPreset = preset
		case "UPLOAD":
			mk, err := mediastore.CleanKey(strings.TrimLeft(strings.TrimSpace(in.AvatarMediaKey), "/"))
			expectedPrefix := fmt.Sprintf("perm/avatars/%s/%s_", strings.ToLower(site), userID.String())
			if err != nil || !strings.HasPrefix(mk, expectedPrefix) {
				return ProfileDTO{}, ErrInvalidAvatar
			}
			nextKind = "UPLOAD"
			nextMedia = mk
		default:
			return ProfileDTO{}, ErrInvalidAvatar
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_profiles
		SET preferred_locale = COALESCE(?, preferred_locale), nickname = ?, nickname_hidden = ?, nickname_hidden_reason = ?,
		    avatar_kind = ?, avatar_preset_id = ?, avatar_media_key = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE user_id = ?`,
		locale, nextNick, nextHidden, nextReason, nextKind, nextPreset, nextMedia, actor, now, userID); err != nil {
		return ProfileDTO{}, err
	}

	if err := tx.Commit(); err != nil {
		return ProfileDTO{}, err
	}
	return s.GetProfile(ctx, site, userID, publicUID)
}

func detectSafeAvatarExt(raw []byte) (string, string, bool) {
	if len(raw) < 16 {
		return "", "", false
	}
	// PNG: exact 8-byte signature + valid decoded image header
	if bytes.Equal(raw[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
		if err == nil && format == "png" && cfg.Width > 0 && cfg.Height > 0 {
			return ".png", "image/png", true
		}
		return "", "", false
	}
	// JPEG: SOI + valid decoded image header
	if raw[0] == 0xFF && raw[1] == 0xD8 && raw[2] == 0xFF {
		cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
		if err == nil && format == "jpeg" && cfg.Width > 0 && cfg.Height > 0 {
			return ".jpg", "image/jpeg", true
		}
		return "", "", false
	}
	// WebP: RIFF....WEBP + valid VP8/VP8L/VP8X chunk marker
	if string(raw[0:4]) == "RIFF" && string(raw[8:12]) == "WEBP" {
		chunk := string(raw[12:16])
		if chunk == "VP8 " || chunk == "VP8L" || chunk == "VP8X" {
			return ".webp", "image/webp", true
		}
	}
	return "", "", false
}

func (s *Service) UploadAvatar(ctx context.Context, siteCode string, userID idgen.ID, publicUID string, raw []byte) (ProfileDTO, error) {
	if s.objStore == nil || len(raw) == 0 || len(raw) > MaxAvatarBytes {
		return ProfileDTO{}, ErrInvalidAvatar
	}
	ext, mimeType, ok := detectSafeAvatarExt(raw)
	if !ok {
		return ProfileDTO{}, ErrInvalidAvatar
	}
	var rnd [6]byte
	_, _ = rand.Read(rnd[:])
	site := strings.ToLower(strings.TrimSpace(siteCode))
	key := filepath.ToSlash(fmt.Sprintf("perm/avatars/%s/%s_%s%s", site, userID.String(), hex.EncodeToString(rnd[:]), ext))
	if err := s.objStore.Put(ctx, key, mimeType, raw); err != nil {
		return ProfileDTO{}, err
	}
	return s.UpdateProfile(ctx, siteCode, userID, publicUID, UpdateProfileInput{
		AvatarKind:     "UPLOAD",
		AvatarMediaKey: key,
	})
}

// ==================== Two-Step Email Change (Inflight Cashout Guarded, Zero-PII) ====================

func (s *Service) StartEmailChange(ctx context.Context, siteCode string, userID idgen.ID, currentEmail, locale string) (int, error) {
	normOld, err := auth.NormalizeEmail(currentEmail)
	if err != nil {
		return 0, auth.ErrInvalidEmail
	}
	var frozenInt int
	if err := s.db.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0`, userID).Scan(&frozenInt); err != nil {
		return 0, ErrNotFound
	}
	if frozenInt == 1 {
		return 0, ErrAccountFrozen
	}
	if inflight, err := s.hasInflightCashout(ctx, s.db, userID, false); err != nil {
		return 0, err
	} else if inflight {
		return 0, ErrInflightCashoutLocked
	}

	oldSubject := auth.ComputeSubjectKey(s.piiHMACKey, normOld)
	var matchCnt int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM bd_user_identities
		WHERE user_id = ? AND provider_namespace = ? AND subject_key = ? AND is_delete = 0`,
		userID, auth.ProviderEmailOTP, oldSubject).Scan(&matchCnt); err != nil {
		return 0, err
	}
	if matchCnt == 0 {
		return 0, ErrCurrentEmailMismatch
	}

	code, err := auth.GenerateOTPCode()
	if err != nil {
		return 0, err
	}
	key := fmt.Sprintf("chgemail:old:%d:%s", userID, oldSubject)
	if err := auth.SendEmailChallenge(ctx, s.delivery, s.otps, s.hub, key, "EMAIL_CHANGE_OLD", userID, auth.OTPSendRequest{
		Channel:     auth.ProviderEmailOTP,
		Destination: normOld,
		Code:        code,
		SiteCode:    strings.ToUpper(strings.TrimSpace(siteCode)),
		Locale:      strings.TrimSpace(locale),
		TTLSeconds:  int(auth.OTPTTL.Seconds()),
	}); err != nil {
		return 0, ErrOTPDeliveryFailed
	}
	return int(auth.OTPTTL.Seconds()), nil
}

func (s *Service) VerifyOldAndSendNewOTP(ctx context.Context, siteCode string, userID idgen.ID, currentEmail, oldCode, newEmail, locale string) (string, int, error) {
	normOld, err := auth.NormalizeEmail(currentEmail)
	if err != nil {
		return "", 0, auth.ErrInvalidEmail
	}
	normNew, err := auth.NormalizeEmail(newEmail)
	if err != nil {
		return "", 0, auth.ErrInvalidEmail
	}
	if normOld == normNew {
		return "", 0, ErrSameEmail
	}
	var frozenInt int
	if err := s.db.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0`, userID).Scan(&frozenInt); err != nil {
		return "", 0, ErrNotFound
	}
	if frozenInt == 1 {
		return "", 0, ErrAccountFrozen
	}
	if inflight, err := s.hasInflightCashout(ctx, s.db, userID, false); err != nil {
		return "", 0, err
	} else if inflight {
		return "", 0, ErrInflightCashoutLocked
	}

	// Verify ownership of current email via old OTP BEFORE probing new email availability (prevents registration oracle)
	oldSubject := auth.ComputeSubjectKey(s.piiHMACKey, normOld)
	oldKey := fmt.Sprintf("chgemail:old:%d:%s", userID, oldSubject)
	if err := auth.ConsumeChallenge(ctx, s.delivery, s.otps, oldKey, strings.TrimSpace(oldCode)); err != nil {
		return "", 0, err
	}

	newSubject := auth.ComputeSubjectKey(s.piiHMACKey, normNew)
	var usedCnt int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM bd_user_identities
		WHERE provider_namespace = ? AND subject_key = ? AND is_delete = 0`,
		auth.ProviderEmailOTP, newSubject).Scan(&usedCnt); err != nil {
		return "", 0, err
	}
	if usedCnt > 0 {
		return "", 0, ErrEmailAlreadyInUse
	}

	var tokBytes [16]byte
	if _, err := rand.Read(tokBytes[:]); err != nil {
		return "", 0, err
	}
	changeToken := hex.EncodeToString(tokBytes[:])
	newCode, err := auth.GenerateOTPCode()
	if err != nil {
		return "", 0, err
	}
	newKey := fmt.Sprintf("chgemail:new:%d:%s:%s", userID, changeToken, newSubject)
	if err := auth.SendEmailChallenge(ctx, s.delivery, s.otps, s.hub, newKey, "EMAIL_CHANGE_NEW", userID, auth.OTPSendRequest{
		Channel:     auth.ProviderEmailOTP,
		Destination: normNew,
		Code:        newCode,
		SiteCode:    strings.ToUpper(strings.TrimSpace(siteCode)),
		Locale:      strings.TrimSpace(locale),
		TTLSeconds:  int(auth.OTPTTL.Seconds()),
	}); err != nil {
		return "", 0, ErrOTPDeliveryFailed
	}
	return changeToken, int(auth.OTPTTL.Seconds()), nil
}

func (s *Service) CompleteEmailChange(ctx context.Context, userID, currentSessionID idgen.ID, publicUID, changeToken, newEmail, newCode string) error {
	normNew, err := auth.NormalizeEmail(newEmail)
	if err != nil {
		return auth.ErrInvalidEmail
	}
	newSubject := auth.ComputeSubjectKey(s.piiHMACKey, normNew)
	newKey := fmt.Sprintf("chgemail:new:%d:%s:%s", userID, strings.TrimSpace(changeToken), newSubject)
	if err := auth.ConsumeChallenge(ctx, s.delivery, s.otps, newKey, strings.TrimSpace(newCode)); err != nil {
		return err
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := "usr:" + publicUID

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1a] Lock bd_users
	var frozenInt int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&frozenInt); err != nil {
		return ErrNotFound
	}
	if frozenInt == 1 {
		return ErrAccountFrozen
	}

	// [T0-1 Layer 2] Authoritative in-lock check: ZERO inflight cashout orders allowed
	if inflight, err := s.hasInflightCashout(ctx, tx, userID, true); err != nil {
		return err
	} else if inflight {
		return ErrInflightCashoutLocked
	}

	// Soft-delete old EMAIL_OTP identity (frees active_identity_key cleanly; old email can no longer sign into this account)
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_identities
		SET is_delete = 1, update_by = ?, updated_at = ?
		WHERE user_id = ? AND provider_namespace = ? AND is_delete = 0`,
		actor, now, userID, auth.ProviderEmailOTP); err != nil {
		return err
	}

	// Insert new EMAIL_OTP identity (UNIQUE(active_identity_key) guards concurrency)
	identID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_identities (
			id, user_id, provider_namespace, subject_key, verified_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		identID, userID, auth.ProviderEmailOTP, newSubject, now, actor, actor, now, now); err != nil {
		if isMySQLDup(err) {
			return ErrEmailAlreadyInUse
		}
		return err
	}

	// Record zero-PII verification claim
	claimID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_verification_claims (
			id, user_id, claim_type, claim_hmac, assurance_level, verified_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		claimID, userID, auth.ClaimTypeEmailVerified, newSubject, auth.AssuranceLow, now, actor, actor, now, now); err != nil {
		return err
	}

	// Revoke all other active sessions for this user (keep current session alive)
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_sessions
		SET revoked_at = ?, update_by = ?, updated_at = ?
		WHERE user_id = ? AND id <> ? AND revoked_at IS NULL AND is_delete = 0`,
		now, actor, now, userID, currentSessionID); err != nil {
		return err
	}

	return tx.Commit()
}

// ==================== Admin Risk Moderation (Hide Nickname Only — Never Edit on User's Behalf) ====================

func (s *Service) AdminHideNickname(ctx context.Context, op adminauth.Operator, publicUID, reason, requestID string) (ProfileDTO, error) {
	pub := strings.ToUpper(strings.TrimSpace(publicUID))
	rsn := strings.TrimSpace(reason)
	if pub == "" || rsn == "" || len(rsn) > 255 {
		return ProfileDTO{}, fmt.Errorf("%w: public_uid and reason required", ErrInvalidInput)
	}
	var userID idgen.ID
	var siteCode string
	if err := s.db.QueryRowContext(ctx, `
		SELECT id, site_code FROM bd_users WHERE public_uid = ? AND is_delete = 0`, pub).
		Scan(&userID, &siteCode); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ProfileDTO{}, ErrNotFound
		}
		return ProfileDTO{}, err
	}
	if !op.CanAccessSite(siteCode) {
		return ProfileDTO{}, adminauth.ErrSiteForbidden
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO bd_user_profiles (
			user_id, site_code, nickname, nickname_hidden, nickname_hidden_reason,
			avatar_kind, avatar_preset_id, avatar_media_key, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, '', 1, ?, 'PRESET', 'px-01', '', 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			nickname_hidden = 1,
			nickname_hidden_reason = VALUES(nickname_hidden_reason),
			version = version + 1,
			update_by = VALUES(update_by),
			updated_at = VALUES(updated_at)`,
		userID, siteCode, rsn, actor, actor, now, now); err != nil {
		return ProfileDTO{}, err
	}

	prof, err := s.GetProfile(ctx, siteCode, userID, pub)
	if err != nil {
		return ProfileDTO{}, err
	}
	if s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, siteCode, "PROFILE_NICKNAME_HIDE", "USER_PROFILE", pub, requestID, nil, map[string]any{
			"public_uid": pub, "reason": rsn, "nickname_hidden": true,
		})
	}
	return prof, nil
}
