package antiabuse

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestProviderRules(t *testing.T) {
	v := providerSnapshot{providerRules: providerRules{Enabled: true, Sync: true, Allow: []string{"+65"}, Deny: []string{"+60"}}, Sources: map[string][]string{"+66": {"TH"}, "+60": {"MY"}}}
	if v.resolve() != nil || !slices.Equal(v.Effective, []string{"+65", "+66"}) {
		t.Fatal(v)
	}
	v.Sync = false
	if v.resolve() != nil || !slices.Equal(v.Effective, []string{"+65"}) {
		t.Fatal(v)
	}
	v.Enabled = false
	if v.resolve() != nil || len(v.Effective) > 0 {
		t.Fatal(v)
	}
	for _, invalid := range []string{"+6", "+0", "60", "+60, +66", "+999"} {
		v.Allow = []string{invalid}
		if v.resolve() == nil {
			t.Fatal(invalid)
		}
	}
}

type testSMSHub struct {
	auth.HubClient
	sent []auth.OTPSendRequest
}

func (h *testSMSHub) SendOTP(_ context.Context, r auth.OTPSendRequest) error {
	h.sent = append(h.sent, r)
	return nil
}

// Explicit opt-in, loopback only. Create a fresh schema, never use the application DSN.
func TestUEasyProviderMySQL(t *testing.T) {
	port, err := strconv.Atoi(os.Getenv("OTP_PROVIDER_TEST_PORT"))
	if err != nil {
		t.Skip("requires isolated local MySQL")
	}
	prefix := fmt.Sprintf("root@tcp(127.0.0.1:%d)/", port)
	ctx := context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	root, err := sql.Open("mysql", prefix)
	must(err)
	defer root.Close()
	schema := fmt.Sprintf("otp_provider_test_%d", time.Now().UnixNano())
	_, err = root.Exec("CREATE DATABASE " + schema)
	must(err)
	defer root.Exec("DROP DATABASE " + schema)
	dsn, err := db.NormalizeMySQLUTCDSN(prefix + schema + "?parseTime=true")
	must(err)
	conn, err := sql.Open("mysql", dsn)
	must(err)
	defer conn.Close()
	_, err = db.ApplyUp(ctx, conn, "../../../migrations")
	must(err)
	rc := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	defer rc.Close()
	gen, err := idgen.NewGenerator(44)
	must(err)
	au := adminauth.NewService(adminauth.NewMySQLRepository(conn), gen, adminauth.ServiceConfig{})
	sc := siteconfig.NewService(siteconfig.NewMySQLRepository(conn), gen, au, time.Now)
	sc.SetPhoneRedis(rc)
	hub := &testSMSHub{}
	store := auth.NewRedisOTPStore(rc, "otp-test:")
	svc := NewService(conn, sc, au, hub, store, gen, []byte("test only"), nil, time.Now)
	h := NewHTTPHandler(svc, sc, "TH")
	op := adminauth.Operator{ID: 456, IsSuperAdmin: true, Username: "test"}
	_, err = conn.Exec(`INSERT INTO sys_operators
		(id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, create_by, update_by)
		VALUES (456,'test','Test','disabled','ACTIVE',1,JSON_ARRAY(),'en','test','test')`)
	must(err)
	read := func() providerSnapshot { v, _, err := svc.provider(ctx); must(err); return v }
	site := siteconfig.UpsertSiteRequest{SiteCode: "TH", SiteNameI18n: json.RawMessage(`{"en":"Test"}`), Currency: "THB", DisplaySymbol: "THB", Languages: []string{"en"}, DefaultLanguage: "en", IANATimezone: "Asia/Bangkok", IsEnabled: true}
	publish := func(site, cc string, ver uint64) {
		c := siteconfig.DefaultAntiAbusePolicy()
		c.PhoneOTPChannel = "PHONE_SMS_OTP"
		c.AllowedCallingCodes = []string{cc}
		raw, _ := json.Marshal(c)
		_, err := sc.PublishPolicy(ctx, op, site, siteconfig.PurposeAntiAbuse, siteconfig.PublishPolicyRequest{ConfigJSON: raw, ExpectedVersion: ver}, "test")
		must(err)
	}
	_, err = sc.CreateSite(ctx, op, site, "test")
	must(err)
	publish("TH", "+66", 0)
	v := read()
	if !slices.Equal(v.Effective, []string{"+66"}) {
		t.Fatal(v)
	}
	v.Options = &smsOptions{SenderID: "Test", TimeoutMS: 2500}
	v.Allow = []string{"+60"}
	must(svc.saveProvider(ctx, op, v.providerRules, "test"))
	if !errors.Is(svc.saveProvider(ctx, op, v.providerRules, "test"), siteconfig.ErrVersionConflict) {
		t.Fatal("stale version")
	}
	test := func(op adminauth.Operator, status int) {
		req := httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"site_code":" th ","phone":"+60123456789","version":%d,"confirm":true}`, read().Version)))
		rr := httptest.NewRecorder()
		h.handleProviderTest(rr, req.WithContext(adminauth.WithAuthContext(ctx, adminauth.AuthContext{Operator: op})))
		if rr.Code != status {
			t.Fatalf("expected %d got %d %s", status, rr.Code, rr.Body.String())
		}
	}
	test(adminauth.Operator{}, 403)
	_, err = svc.RequestPhoneVerificationOTP(ctx, "TH", 1, "p", "+60123456789", "en", "dev", "")
	if !errors.Is(err, ErrPhoneCallingCodeDenied) {
		t.Fatal("site bypass", err)
	}
	test(op, 200)
	test(op, 429)
	if len(hub.sent) != 1 || !hub.sent[0].AdminTest || hub.sent[0].Code != "" || hub.sent[0].CallingCode != "+60" || hub.sent[0].SenderID != "Test" || hub.sent[0].TimeoutMS != 2500 {
		t.Fatal("test sent OTP or retried")
	}
	var n int
	must(conn.QueryRow("SELECT COUNT(*) FROM br_otp_delivery_logs WHERE purpose='ADMIN_TEST' AND user_id IS NULL AND target_masked<>?", "+60123456789").Scan(&n))
	if n != 2 {
		t.Fatal("missing test logs", n)
	}
	v = read()
	v.Allow = []string{}
	v.Deny = []string{"+60"}
	must(svc.saveProvider(ctx, op, v.providerRules, "test"))
	test(op, 400) // PHONE_CALLING_CODE_DENIED
	site.SiteCode = "MY"
	site.Currency = "MYR"
	site.IANATimezone = "Asia/Kuala_Lumpur"
	_, err = sc.CreateSite(ctx, op, site, "test")
	must(err)
	publish("MY", "+60", 0)
	v = read()
	if !slices.Equal(v.Sources["+60"], []string{"MY"}) || slices.Contains(v.Effective, "+60") {
		t.Fatal("deny lost", v)
	}
	v.Deny = []string{}
	must(svc.saveProvider(ctx, op, v.providerRules, "test"))
	if !slices.Contains(read().Effective, "+60") {
		t.Fatal("missing MY")
	}
	site.ExpectedVersion = 1
	site.IsEnabled = false
	_, err = sc.UpdateSite(ctx, op, site, "test")
	must(err)
	if slices.Contains(read().Effective, "+60") {
		t.Fatal("disabled site still synced")
	}

	// WhatsApp is simulated only. Verify the same accounting path without using any real adapter.
	whatsapp := siteconfig.DefaultAntiAbusePolicy()
	whatsapp.PhoneOTPChannel = "WHATSAPP_OTP"
	whatsapp.AllowedCallingCodes = []string{"+66"}
	raw, _ := json.Marshal(whatsapp)
	_, err = sc.PublishPolicy(ctx, op, "TH", siteconfig.PurposeAntiAbuse, siteconfig.PublishPolicyRequest{ConfigJSON: raw, ExpectedVersion: 1}, "test")
	must(err)
	_, err = svc.RequestPhoneVerificationOTP(ctx, "TH", 42, "test", "+66812345678", "en", "device", "")
	must(err)
	must(conn.QueryRow("SELECT COUNT(*) FROM br_otp_delivery_logs WHERE channel='WHATSAPP_OTP' AND purpose='PHONE_VERIFY' AND provider='MOCK' AND delivery_status='ACCEPTED'").Scan(&n))
	if n != 1 {
		t.Fatal("WhatsApp record", n)
	}
	draft := emailDraft{Provider: "SMTP", Options: &emailOptions{From: "test@example.com", TimeoutMS: 3500}}
	must(svc.saveEmailDraft(ctx, op, draft, "test"))
	saved, err := svc.emailDraft(ctx, "SMTP")
	must(err)
	if saved.Version != 1 || *saved.Options != *draft.Options {
		t.Fatal(saved)
	}
	if !errors.Is(svc.saveEmailDraft(ctx, op, draft, "test"), siteconfig.ErrVersionConflict) {
		t.Fatal("expected conflict")
	}
	bad := httptest.NewRequest("PUT", "/?provider_code=SMTP", strings.NewReader(`{"provider_code":"SMTP","version":1,"config_json":{"password":"invalid"}}`))
	resp := httptest.NewRecorder()
	h.handleEmailProvider(resp, bad.WithContext(adminauth.WithAuthContext(ctx, adminauth.AuthContext{Operator: op})))
	if resp.Code != 400 {
		t.Fatal(resp.Code)
	}
	player, err := auth.NewService(auth.NewMemoryRepository(), testEmailSites{}, hub, store, nil, gen, auth.ServiceConfig{PIIHMACKey: svc.piiHMACKey, SignKeyEncKey: make([]byte, 32)})
	must(err)
	player.SetEmailDelivery(svc)
	input := auth.RequestOTPInput{SiteCode: "TH", Email: "tester@example.com", RiskIPHash: "test"}
	_, err = player.RequestOTP(ctx, input)
	must(err)
	_, err = player.RequestOTP(ctx, input)
	if !errors.Is(err, auth.ErrOTPCooldown) {
		t.Fatal(err)
	}
	_, err = player.VerifyOTP(ctx, auth.VerifyOTPInput{SiteCode: "TH", Email: input.Email, Code: hub.sent[len(hub.sent)-1].Code, DeviceID: "tester"})
	must(err)
	for _, kind := range []string{"SEND", "BLOCK"} {
		page, err := svc.otpPage(ctx, "TH", "EMAIL_OTP", kind, "", 20, time.Now())
		must(err)
		if len(page.Rows) != 1 || page.Rows[0][4] != "t***@example.com" || page.Rows[0][5] != "EMAIL_LOGIN" {
			t.Fatal(page)
		}
	}
	var submitted, verified, blocked int
	must(conn.QueryRow("SELECT SUM(submitted_count),SUM(verified_count),SUM(blocked_count) FROM br_otp_daily_stats WHERE channel='EMAIL_OTP'").Scan(&submitted, &verified, &blocked))
	if submitted != 1 || verified != 1 || blocked != 1 {
		t.Fatal(submitted, verified, blocked)
	}
	for _, purpose := range []string{"EMAIL_CHANGE_OLD", "EMAIL_CHANGE_NEW"} {
		must(svc.SendEmailOTP(ctx, purpose, purpose, 42, auth.OTPSendRequest{SiteCode: "TH", Channel: "EMAIL_OTP", Destination: input.Email, Code: "123456"}))
		must(auth.ConsumeChallenge(ctx, svc, store, purpose, "123456"))
	}
	must(conn.QueryRow("SELECT COUNT(*) FROM br_otp_delivery_logs WHERE channel='EMAIL_OTP' AND user_id=42 AND verified_at IS NOT NULL").Scan(&n))
	if n != 2 {
		t.Fatal(n)
	}
	early, err := svc.emailAttempt("TH", "Asia/Bangkok", input.Email, "EMAIL_LOGIN", 0)
	must(err)
	must(svc.insertAttempt(ctx, &early, "SEND", "RESERVED", ""))
	svc.RecordVerified(ctx, early.id.String())
	must(svc.finishOTP(ctx, &early, auth.DeliveryResult{Provider: "MOCK"}, "ACCEPTED", 1, 0))
	svc.RecordVerified(ctx, early.id.String())
	must(conn.QueryRow("SELECT SUM(verified_count) FROM br_otp_daily_stats WHERE purpose='EMAIL_LOGIN'").Scan(&n))
	if n != 2 {
		t.Fatal("early verification not counted exactly once", n)
	}
}

type testEmailSites struct{}

func (testEmailSites) GetActiveSite(context.Context, string) (auth.SiteInfo, error) {
	return auth.SiteInfo{SiteCode: "TH", IANATimezone: "Asia/Bangkok", DefaultCurrency: "THB"}, nil
}

func TestTrackedResend(t *testing.T) {
	ctx := context.Background()
	rc := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	defer rc.Close()
	for _, store := range []auth.OTPStore{auth.NewMemoryOTPStore(time.Now), auth.NewRedisOTPStore(rc, "test:")} {
		for _, id := range []string{"1", "2"} {
			if err := store.SaveTracked(ctx, "key", "123456", time.Minute, 5, id); err != nil {
				t.Fatal(err)
			}
		}
		if err := store.DeleteTracked(ctx, "key", "1"); err != nil {
			t.Fatal(err)
		}
		if id, err := store.ConsumeTracked(ctx, "key", "123456"); err != nil || id != "2" {
			t.Fatal(id, err)
		}
		if _, err := store.ConsumeTracked(ctx, "key", "123456"); err == nil {
			t.Fatal("double consume")
		}
	}
}
