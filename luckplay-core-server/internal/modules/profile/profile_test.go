package profile_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/profile"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestNicknameValidationAndAvatarWhitelist(t *testing.T) {
	// Valid NFC normalization (decomposed e + combining acute -> single rune é)
	n, err := profile.ValidateAndNormalizeNickname("  Poke\u0301monFan  ")
	if err != nil || n != "Pok\u00e9monFan" {
		t.Fatalf("NFC normalization failed: %q err=%v", n, err)
	}
	// >32 runes rejected
	if _, err := profile.ValidateAndNormalizeNickname(strings.Repeat("a", 33)); !errors.Is(err, profile.ErrInvalidNickname) {
		t.Fatalf("expected ErrInvalidNickname for 33 chars, got %v", err)
	}
	// Control characters rejected
	if _, err := profile.ValidateAndNormalizeNickname("bad\x00name"); !errors.Is(err, profile.ErrInvalidNickname) {
		t.Fatalf("expected ErrInvalidNickname for control char, got %v", err)
	}
	// Preset whitelist px-01..px-20
	if !profile.ValidPresetAvatarID("px-01") || !profile.ValidPresetAvatarID("px-20") {
		t.Fatalf("px-01 and px-20 must be valid")
	}
	if profile.ValidPresetAvatarID("px-00") || profile.ValidPresetAvatarID("px-21") || profile.ValidPresetAvatarID("px-+1") || profile.ValidPresetAvatarID("px- 1") || profile.ValidPresetAvatarID("../evil") {
		t.Fatalf("invalid preset avatar accepted")
	}
}

type captureHub struct {
	lastCode string
}

func (c *captureHub) VerifyCaptcha(_ context.Context, _ auth.CaptchaVerifyRequest) (auth.CaptchaVerifyResult, error) {
	return auth.CaptchaVerifyResult{Success: true}, nil
}

func (c *captureHub) SendOTP(_ context.Context, req auth.OTPSendRequest) error {
	c.lastCode = req.Code
	return nil
}

func TestMySQLProfileModerationAndTwoStepEmailChange(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL profile test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = db.Close() }()

	ctx := context.Background()
	if _, err := platformdb.ApplyUp(ctx, db, filepath.Join("..", "..", "..", "migrations")); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}
	now := time.Date(2026, 6, 15, 5, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(39)
	clock := func() time.Time { return now }

	authRepo := adminauth.NewMySQLRepository(db)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	hub := &captureHub{}
	piiKey := []byte("profile-test-pii-hmac-32-bytes!!")
	profSvc := profile.NewService(db, gen, adminSvc, hub, auth.NewMemoryOTPStore(clock), nil, "", piiKey, clock)

	_, _ = db.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by, created_at, updated_at)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en','zh-Hans','zh-Hant'), 'th', 'LOCAL_CURRENCY', 1, 'test', 'test', ?, ?)`, now, now)

	uid, _ := gen.NextID()
	pub := fmt.Sprintf("LPP%d", uint64(uid)%10000000)
	oldEmail := fmt.Sprintf("old_%d@example.com", uid)
	newEmail := fmt.Sprintf("new_%d@example.com", uid)
	oldSubj := auth.ComputeSubjectKey(piiKey, oldEmail)
	newSubj := auth.ComputeSubjectKey(piiKey, newEmail)

	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'TH', 'THB', 0, 1, 0, 'test', 'test', ?, ?)`, uid, pub, now, now)
	if err != nil {
		t.Fatalf("seed user: %v", err)
	}
	identID, _ := gen.NextID()
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_user_identities (id, user_id, provider_namespace, subject_key, verified_at, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'EMAIL_OTP', ?, ?, 0, 'test', 'test', ?, ?)`, identID, uid, oldSubj, now, now, now)
	if err != nil {
		t.Fatalf("seed identity: %v", err)
	}

	// 1. Set nickname & pixel avatar, then admin hides nickname (must display anonymous Player #xxxx), then user updates compliant name to recover
	initial, err := profSvc.GetProfile(ctx, "TH", uid, pub)
	if err != nil || initial.PreferredLocale != "en" {
		t.Fatalf("default locale %v %v", initial, err)
	}
	lang := "th"
	saved, err := profSvc.UpdateProfile(ctx, "TH", uid, pub, profile.UpdateProfileInput{PreferredLocale: &lang})
	if err != nil || saved.PreferredLocale != "th" {
		t.Fatalf("locale update %v %v", saved, err)
	}
	nick1 := "CardMasterTH"
	p1, err := profSvc.UpdateProfile(ctx, "TH", uid, pub, profile.UpdateProfileInput{
		Nickname:       &nick1,
		AvatarKind:     "PRESET",
		AvatarPresetID: "px-12",
	})
	if err != nil || p1.PreferredLocale != "th" || p1.DisplayName != "CardMasterTH" || p1.AvatarPresetID != "px-12" {
		t.Fatalf("UpdateProfile #1 failed: %+v err=%v", p1, err)
	}

	opID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `
		INSERT INTO sys_operators (id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'Mod', 'h', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?)`,
		opID, fmt.Sprintf("mod_%d", opID), now, now)
	op := adminauth.Operator{ID: opID, Username: "mod", AllowedSites: []string{"TH"}}

	hidden, err := profSvc.AdminHideNickname(ctx, op, pub, "offensive nickname", "req-hide")
	if err != nil || !hidden.NicknameHidden || !strings.HasPrefix(hidden.DisplayName, "Player #") {
		t.Fatalf("AdminHideNickname failed: %+v err=%v", hidden, err)
	}
	nick2 := "CleanCollector"
	recovered, err := profSvc.UpdateProfile(ctx, "TH", uid, pub, profile.UpdateProfileInput{Nickname: &nick2})
	if err != nil || recovered.NicknameHidden || recovered.DisplayName != "CleanCollector" {
		t.Fatalf("nickname recovery failed: %+v err=%v", recovered, err)
	}

	// 2. Two-step email change blocked while inflight cashout exists
	fxID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'THB', ?, 34000000, 35000000, ?, 'test', 'test', ?, ?)`, fxID, uint64(fxID)%1000000000, now.Add(-time.Hour), now, now)
	ordID, _ := gen.NextID()
	_, err = db.ExecContext(ctx, `
		INSERT INTO br_buyback_orders (id, order_no, site_code, user_id, fx_rate_snapshot_id, policy_version, currency, item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor, leg_count, approval_tier, risk_flags_json, status, idempotency_key, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'TH', ?, ?, 1, 'THB', 1, 10000, 285714, 500, 9500, 1, 'SINGLE_1_OF_1', JSON_ARRAY(), 'PENDING_APPROVAL', ?, 'test', 'test', ?, ?)`,
		ordID, fmt.Sprintf("CSH%d", ordID), uid, fxID, fmt.Sprintf("csh-%d", ordID), now, now)
	if err != nil {
		t.Fatalf("seed inflight cashout: %v", err)
	}
	if _, err := profSvc.StartEmailChange(ctx, "TH", uid, oldEmail, "en"); !errors.Is(err, profile.ErrInflightCashoutLocked) {
		t.Fatalf("expected ErrInflightCashoutLocked, got %v", err)
	}

	// Complete the cashout order -> two-step email change now succeeds and revokes old email identity!
	_, _ = db.ExecContext(ctx, `UPDATE br_buyback_orders SET status = 'COMPLETED' WHERE id = ?`, ordID)

	if _, err := profSvc.StartEmailChange(ctx, "TH", uid, oldEmail, "en"); err != nil {
		t.Fatalf("StartEmailChange: %v", err)
	}
	oldOTP := hub.lastCode
	changeTok, _, err := profSvc.VerifyOldAndSendNewOTP(ctx, "TH", uid, oldEmail, oldOTP, newEmail, "en")
	if err != nil {
		t.Fatalf("VerifyOldAndSendNewOTP: %v", err)
	}
	newOTP := hub.lastCode
	if err := profSvc.CompleteEmailChange(ctx, uid, 0, pub, changeTok, newEmail, newOTP); err != nil {
		t.Fatalf("CompleteEmailChange: %v", err)
	}

	// Verify old email identity is soft-deleted & new email points to SAME uid
	var oldActive, newActive int
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM bd_user_identities WHERE subject_key = ? AND is_delete = 0`, oldSubj).Scan(&oldActive)
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM bd_user_identities WHERE user_id = ? AND subject_key = ? AND is_delete = 0`, uid, newSubj).Scan(&newActive)
	if oldActive != 0 || newActive != 1 {
		t.Fatalf("email swap integrity failed: oldActive=%d newActive=%d", oldActive, newActive)
	}
}
