package antiabuse_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	_ "github.com/go-sql-driver/mysql"
	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/adminnotif"
	"luckplay-core-server/internal/modules/antiabuse"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

type fakeHub struct {
	mu       sync.Mutex
	sent     []auth.OTPSendRequest
	lastCode string
}

func (f *fakeHub) VerifyCaptcha(_ context.Context, _ auth.CaptchaVerifyRequest) (auth.CaptchaVerifyResult, error) {
	return auth.CaptchaVerifyResult{Success: true, Provider: "MOCK"}, nil
}

func (f *fakeHub) SendOTP(_ context.Context, req auth.OTPSendRequest) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, req)
	f.lastCode = req.Code
	return nil
}

func (f *fakeHub) code() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.lastCode
}

func TestDisposableEmailAndPhoneNormalization(t *testing.T) {
	if blocked, dom := antiabuse.IsDisposableEmail("bot@mailinator.com", nil); !blocked || dom != "mailinator.com" {
		t.Fatalf("expected mailinator.com blocked, got blocked=%v dom=%q", blocked, dom)
	}
	if blocked, dom := antiabuse.IsDisposableEmail("bot@sub.yopmail.com", nil); !blocked || dom != "sub.yopmail.com" {
		t.Fatalf("expected subdomain of yopmail.com blocked, got blocked=%v dom=%q", blocked, dom)
	}
	if blocked, _ := antiabuse.IsDisposableEmail("player@gmail.com", nil); blocked {
		t.Fatalf("expected gmail.com allowed")
	}
	if blocked, dom := antiabuse.IsDisposableEmail("abuser@custom-burner.xyz", []string{"custom-burner.xyz"}); !blocked || dom != "custom-burner.xyz" {
		t.Fatalf("expected custom blocked domain rejected")
	}

	e164, masked, err := antiabuse.NormalizeE164Phone("+66 81-234-5678", []string{"+66"})
	if err != nil || e164 != "+66812345678" || masked != "+66****5678" {
		t.Fatalf("NormalizeE164Phone got e164=%q masked=%q err=%v", e164, masked, err)
	}
	if _, _, err := antiabuse.NormalizeE164Phone("+60123456789", []string{"+66"}); !errors.Is(err, antiabuse.ErrPhoneCallingCodeDenied) {
		t.Fatalf("expected ErrPhoneCallingCodeDenied for +60 on TH site, got %v", err)
	}
	if _, _, err := antiabuse.NormalizeE164Phone("0812345678", []string{"+66"}); !errors.Is(err, antiabuse.ErrInvalidPhone) {
		t.Fatalf("expected ErrInvalidPhone for non-E.164, got %v", err)
	}
}

func TestFailClosedWriteAllowlist(t *testing.T) {
	if !antiabuse.IsWritePathOpenToUnverifiedPhone(http.MethodGet, "/api/v1/packs") {
		t.Fatalf("GET must always be allowed")
	}
	if !antiabuse.IsWritePathOpenToUnverifiedPhone(http.MethodPost, "/api/v1/auth/verification/phone/request") {
		t.Fatalf("phone request must be allowed")
	}
	if !antiabuse.IsWritePathOpenToUnverifiedPhone(http.MethodPost, "/api/v1/auth/logout") {
		t.Fatalf("logout must be allowed")
	}
	for _, blockedPath := range []string{
		"/api/v1/cashier/topup",
		"/api/v1/draws",
		"/api/v1/vault/sellback",
		"/api/v1/cashout/orders",
		"/api/v1/account/payout-accounts",
		"/api/v1/rewards/redeem",
		"/api/v1/rewards/weekly-checkin/claim",
		"/api/v1/referrals/bind",
	} {
		if antiabuse.IsWritePathOpenToUnverifiedPhone(http.MethodPost, blockedPath) {
			t.Fatalf("expected %s to be blocked for unverified phone", blockedPath)
		}
	}
	if !antiabuse.RequiresRecentPhoneReauth(http.MethodPost, "/api/v1/account/payout-accounts") {
		t.Fatalf("expected payout account creation to require recent phone reauth")
	}
}

func TestMySQLAntiAbuseEndToEnd(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL antiabuse integration test")
	}
	normDSN, err := db.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("normalize dsn: %v", err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	migrationsDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := db.ApplyUp(ctx, conn, migrationsDir); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}

	now := time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, _ := idgen.NewGenerator(31)

	adminRepo := adminauth.NewMySQLRepository(conn)
	adminSvc := adminauth.NewService(adminRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	siteRepo := siteconfig.NewMySQLRepository(conn)
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
	rc := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	defer rc.Close()
	siteSvc.SetPhoneRedis(rc)
	notifSvc := adminnotif.NewService(conn, gen, adminSvc, nil, nil, "https://admin.local", clock)
	hub := &fakeHub{}
	otpStore := auth.NewMemoryOTPStore(clock)

	svc := antiabuse.NewService(conn, siteSvc, adminSvc, hub, otpStore, gen, []byte("test-pii-hmac-key-s86-32bytes!!!"), notifSvc, clock)

	// Seed TH site + publish ANTI_ABUSE policy with phone gate ON
	_, _ = conn.ExecContext(ctx, `INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, calendar_type, languages_json, default_language, settlement_mode, is_enabled, version, is_delete, create_by, update_by)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', JSON_ARRAY('th','en'), 'th', 'LOCAL_CURRENCY', 1, 1, 0, 'sys:test', 'sys:test')`)
	op := adminauth.Operator{
		ID: 99001, Username: "super_test", IsSuperAdmin: true, AllowedSites: []string{"*"},
	}
	polCfg, _ := json.Marshal(siteconfig.AntiAbusePolicyConfig{
		PhoneVerifyGateEnabled:   true,
		PhoneOTPChannel:          "WHATSAPP_OTP",
		AllowedCallingCodes:      []string{"+66"},
		PhoneReauthPayoutMinutes: 30,
		PhoneCooldownSec:         5,
		PhoneDailyUserCap:        5, PhoneDailyDeviceCap: 5, PhoneDailyChannelCap: 300,
		PhoneDailyTargetCap:      5,
		BlockDisposableEmail:     true,
		BlockedEmailDomains:      []string{"burner-th.test"},
		SybilFlagThreshold:       40,
		SybilDeviceCrowdLimit:    5,
		SybilDeviceReferralLimit: 3,
		SybilManyDevicesLimit:    5,
		SybilAutoRestrictEnabled: true,
	})
	// Check active policy version if re-running on existing DB
	activePol, _, _ := siteSvc.GetPolicyState(ctx, op, "TH", siteconfig.PurposeAntiAbuse)
	expVer := uint64(0)
	if activePol != nil {
		expVer = activePol.Version
	}
	if _, err := siteSvc.PublishPolicy(ctx, op, "TH", siteconfig.PurposeAntiAbuse, siteconfig.PublishPolicyRequest{
		ExpectedVersion: expVer,
		ConfigJSON:      polCfg,
	}, "req-s86-pol"); err != nil {
		t.Fatalf("publish ANTI_ABUSE policy: %v", err)
	}
	svc.InvalidatePolicyCache("TH")

	// 1. Disposable email blocked BEFORE OTP
	if err := svc.CheckEmailAllowed(ctx, "TH", "hacker@mailinator.com", "iphash1"); !errors.Is(err, antiabuse.ErrDisposableEmailBlocked) {
		t.Fatalf("expected disposable email blocked, got %v", err)
	}
	if err := svc.CheckEmailAllowed(ctx, "TH", "hacker@burner-th.test", "iphash1"); !errors.Is(err, antiabuse.ErrDisposableEmailBlocked) {
		t.Fatalf("expected custom blocked email rejected, got %v", err)
	}

	// Seed 5 test users for crowded device + phone collision tests
	var uids []idgen.ID
	var pubUIDs []string
	for i := 0; i < 5; i++ {
		uid, _ := gen.NextID()
		puid := "LP86T" + uid.String()[len(uid.String())-6:]
		_, err := conn.ExecContext(ctx, `
			INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, is_frozen, first_deposit_completed, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 'TH', 'THB', 'NORMAL', 0, 1, 'sys:test', 'sys:test', ?, ?)`,
			uid, puid, now.Add(time.Duration(i)*time.Minute), now)
		if err != nil {
			t.Fatalf("insert user %d: %v", i, err)
		}
		uids = append(uids, uid)
		pubUIDs = append(pubUIDs, puid)
	}
	// Make user[2] the highest lifetime top-up so user[2] MUST be chosen as cluster main!
	paID, _ := gen.NextID()
	_, err = conn.ExecContext(ctx, `
		INSERT INTO br_payment_attempts (
			id, attempt_no, site_code, user_id, purpose, rail, channel_code, provider_code, provider_tx_id,
			idempotency_key, wire_currency, wire_amount_minor, credit_currency, credit_amount_minor,
			frozen_micro_usd, status, pay_expires_at, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'TH', ?, 'TOPUP', 'FIAT', 'TH_PROMPTPAY', 'MOCK_PAYIN', ?, ?, 'THB', 500000, 'THB', 500000, 15000000, 'SETTLED', ?, 'sys:test', 'sys:test', ?, ?)`,
		paID, "PAYS86"+paID.String()[len(paID.String())-8:], uids[2], "tx-s86-"+paID.String(), "idem-s86-"+paID.String(), now.Add(15*time.Minute), now, now)
	if err != nil {
		t.Fatalf("seed settled topup: %v", err)
	}

	// 2. Unverified player blocked on write gate, allowed on GET & phone verify
	if err := svc.EnforcePlayerWriteGate(ctx, "TH", uids[0], http.MethodPost, "/api/v1/cashier/topup"); !errors.Is(err, antiabuse.ErrPhoneVerificationRequired) {
		t.Fatalf("expected ErrPhoneVerificationRequired, got %v", err)
	}

	// Complete Mock WhatsApp OTP verification for user[0]
	testPhone := "+6681" + paID.String()[len(paID.String())-7:]
	wantMasked := "+66****" + testPhone[len(testPhone)-4:]
	reqRes, err := svc.RequestPhoneVerificationOTP(ctx, "TH", uids[0], pubUIDs[0], testPhone, "th", "device1", "ip1")
	if err != nil || reqRes.PhoneMasked != wantMasked {
		t.Fatalf("RequestPhoneVerificationOTP: res=%+v err=%v", reqRes, err)
	}
	verRes, err := svc.VerifyPhoneOTP(ctx, "TH", uids[0], pubUIDs[0], testPhone, hub.code())
	if err != nil || !verRes.PhoneVerified || verRes.VerificationRequired {
		t.Fatalf("VerifyPhoneOTP: res=%+v err=%v", verRes, err)
	}
	// Now write gate & payout reauth PASS!
	if err := svc.EnforcePlayerWriteGate(ctx, "TH", uids[0], http.MethodPost, "/api/v1/cashier/topup"); err != nil {
		t.Fatalf("expected write gate pass after phone verify, got %v", err)
	}
	if err := svc.EnforcePlayerWriteGate(ctx, "TH", uids[0], http.MethodPost, "/api/v1/account/payout-accounts"); err != nil {
		t.Fatalf("expected payout reauth pass within 30m window, got %v", err)
	}

	// Advance clock 31 minutes -> payout account bind requires fresh phone reauth!
	now = now.Add(31 * time.Minute)
	if err := svc.EnforcePlayerWriteGate(ctx, "TH", uids[0], http.MethodPost, "/api/v1/account/payout-accounts"); !errors.Is(err, antiabuse.ErrPhoneReauthRequired) {
		t.Fatalf("expected ErrPhoneReauthRequired after 31m, got %v", err)
	}

	// 3. Second user trying same phone number -> 409 PHONE_ALREADY_BOUND + immediate Sybil flag & promo restrict!
	_, err = svc.RequestPhoneVerificationOTP(ctx, "TH", uids[1], pubUIDs[1], testPhone, "th", "device2", "ip2")
	if !errors.Is(err, antiabuse.ErrPhoneAlreadyBound) {
		t.Fatalf("expected ErrPhoneAlreadyBound on duplicate phone, got %v", err)
	}
	if err := svc.CheckPromoEligible(ctx, "TH", uids[1]); !errors.Is(err, antiabuse.ErrPromoRiskRestricted) {
		t.Fatalf("expected colliding user[1] promo restricted, got %v", err)
	}

	// 4. Crowded device cluster: all 5 users login on same device -> scan keeps user[2] as main, restricts others!
	sharedDev := "dev-sybil-cluster-" + paID.String()
	for i := 0; i < 5; i++ {
		svc.RecordLoginDevice(ctx, "TH", uids[i], pubUIDs[i], sharedDev, "ip-shared", "WEB")
	}
	stats, err := svc.RunSybilClusterScan(ctx, "TEST", "sys:test")
	if err != nil {
		t.Fatalf("RunSybilClusterScan failed: %v", err)
	}
	if stats["newly_flagged"].(int) < 1 {
		t.Fatalf("expected newly_flagged >= 1, got %+v", stats)
	}

	// Verify user[2] (highest topup main) is NOT auto_restricted, while user[3] & user[4] ARE auto_restricted!
	dMain, err := svc.GetUserSignals(ctx, op, uids[2])
	if err != nil {
		t.Fatalf("GetUserSignals main: %v", err)
	}
	if dMain.Profile.AutoRestricted {
		t.Fatalf("main account (highest paid topup) must NOT be auto_restricted, got %+v", dMain.Profile)
	}
	dDup, err := svc.GetUserSignals(ctx, op, uids[4])
	if err != nil {
		t.Fatalf("GetUserSignals dup: %v", err)
	}
	if !dDup.Profile.FlaggedSybil || !dDup.Profile.AutoRestricted || !dDup.Profile.PromoRestricted {
		t.Fatalf("duplicate account user[4] must be flagged+auto_restricted+promo_restricted, got %+v", dDup.Profile)
	}
	if len(dDup.SharedPeers) < 4 {
		t.Fatalf("expected >=4 shared device peers, got %d", len(dDup.SharedPeers))
	}

	// 5. Admin marks user[4] as sybil_reviewed=true whitelist -> stays clear across next scan!
	tTrue := true
	reviewed, err := svc.ReviewUser(ctx, op, uids[4], antiabuse.ReviewActionInput{
		SybilReviewed: &tTrue,
		Reason:        "verified legitimate family member",
	}, "req-s86-rev")
	if err != nil || !reviewed.SybilReviewed || reviewed.FlaggedSybil || reviewed.PromoRestricted {
		t.Fatalf("ReviewUser whitelist failed: prof=%+v err=%v", reviewed, err)
	}
	if _, err := svc.RunSybilClusterScan(ctx, "TEST_2", "sys:test"); err != nil {
		t.Fatalf("second scan failed: %v", err)
	}
	dAfter, _ := svc.GetUserSignals(ctx, op, uids[4])
	if dAfter.Profile.FlaggedSybil || dAfter.Profile.AutoRestricted {
		t.Fatalf("whitelisted user[4] must NOT be re-flagged by subsequent scan, got %+v", dAfter.Profile)
	}
}
