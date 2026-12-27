package auth

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/signing"
)

type stubSiteLookup struct {
	sites map[string]SiteInfo
}

func (s stubSiteLookup) GetActiveSite(_ context.Context, siteCode string) (SiteInfo, error) {
	info, ok := s.sites[strings.ToUpper(strings.TrimSpace(siteCode))]
	if !ok {
		return SiteInfo{}, ErrSiteUnavailable
	}
	return info, nil
}

type fakeHubClient struct {
	mu           sync.Mutex
	sentOTPs     []OTPSendRequest
	captchaErr   error
	captchaAllow func(token string) bool
	sendErr      error
}

func (f *fakeHubClient) VerifyCaptcha(_ context.Context, req CaptchaVerifyRequest) (CaptchaVerifyResult, error) {
	if f.captchaErr != nil {
		return CaptchaVerifyResult{}, f.captchaErr
	}
	if f.captchaAllow != nil {
		if !f.captchaAllow(req.Token) {
			return CaptchaVerifyResult{Success: false, Provider: "MOCK", Reason: "MOCK_REJECTED"}, nil
		}
		return CaptchaVerifyResult{Success: true, Provider: "MOCK"}, nil
	}
	if req.Token == "mock-error" {
		return CaptchaVerifyResult{}, errors.New("upstream timeout")
	}
	if req.Token == "mock-fail" || req.Token == "" {
		return CaptchaVerifyResult{Success: false, Provider: "MOCK", Reason: "MOCK_REJECTED"}, nil
	}
	return CaptchaVerifyResult{Success: true, Provider: "MOCK"}, nil
}

func (f *fakeHubClient) SendOTP(_ context.Context, req OTPSendRequest) error {
	if f.sendErr != nil {
		return f.sendErr
	}
	f.mu.Lock()
	f.sentOTPs = append(f.sentOTPs, req)
	f.mu.Unlock()
	return nil
}

func (f *fakeHubClient) lastCode() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.sentOTPs) == 0 {
		return ""
	}
	return f.sentOTPs[len(f.sentOTPs)-1].Code
}

func (f *fakeHubClient) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.sentOTPs)
}

type testHarness struct {
	now    time.Time
	repo   *MemoryRepository
	hub    *fakeHubClient
	svc    *Service
	router *httpx.PublicRouter
	h      http.Handler
}

func newTestHarness(t *testing.T, captchaRequired bool, policy OTPRateLimitPolicy) *testHarness {
	t.Helper()
	th := &testHarness{
		now:  time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC),
		repo: NewMemoryRepository(),
		hub:  &fakeHubClient{},
	}
	clock := func() time.Time { return th.now }
	gen, err := idgen.NewGenerator(1)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	sites := stubSiteLookup{sites: map[string]SiteInfo{
		"TH": {SiteCode: "TH", DefaultCurrency: "THB", IANATimezone: "Asia/Bangkok"},
		"SG": {SiteCode: "SG", DefaultCurrency: "SGD", IANATimezone: "Asia/Singapore"},
	}}
	svc, err := NewService(
		th.repo,
		sites,
		th.hub,
		NewMemoryOTPStore(clock),
		NewMemoryRateLimiter(policy, clock),
		gen,
		ServiceConfig{
			PIIHMACKey:      []byte("test-pii-hmac-secret-32bytes-min!"),
			SignKeyEncKey:   []byte("test-session-aes-256-key-32bytes"),
			CaptchaRequired: captchaRequired,
			Clock:           clock,
		},
	)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	th.svc = svc
	httpH := NewHTTPHandler(svc, HTTPConfig{
		SecureCookie:   false,
		AllowedOrigins: []string{"https://th.luckplay.test", "http://localhost:5173"},
		Nonces:         signing.NewMemoryNonceStore(clock),
		Clock:          clock,
		DefaultSite:    "TH",
	})
	pr := httpx.NewPublicRouter(clock, httpH.PlayerAuthMiddleware)
	httpH.RegisterPublicRoutes(pr)
	th.router = pr
	th.h = pr.Handler()
	return th
}

func signClientWrite(r *http.Request, signKeyHex string, ts time.Time, nonce, deviceID string, rawBody []byte) {
	tsStr := strconv.FormatInt(ts.UTC().UnixMilli(), 10)
	r.Header.Set(signing.HeaderTimestampMs, tsStr)
	r.Header.Set(signing.HeaderNonce, nonce)
	r.Header.Set(signing.HeaderDeviceID, deviceID)
	r.Header.Set(signing.HeaderSignature, signing.ComputeSignature([]byte(signKeyHex), r.Method, r.URL.Path, tsStr, nonce, rawBody))
}

func TestZeroPIIAndEmailNormalization(t *testing.T) {
	th := newTestHarness(t, false, DefaultOTPRateLimitPolicy())

	// Register with mixed case and surrounding spaces
	reqOTP := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"  Alice.TH@Example.COM  "}`))
	reqOTP.Header.Set(HeaderSiteCountry, "TH")
	reqOTP.Header.Set(HeaderRiskIPHashCurr, "ip-hash-001")
	rec := httptest.NewRecorder()
	th.h.ServeHTTP(rec, reqOTP)
	if rec.Code != http.StatusOK {
		t.Fatalf("otp/request failed: %d %s", rec.Code, rec.Body.String())
	}
	code1 := th.hub.lastCode()

	verReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"alice.th@example.com","code":"`+code1+`","client_type":"WEB","device_id":"dev-1"}`))
	verReq.Header.Set(HeaderSiteCountry, "TH")
	verRec := httptest.NewRecorder()
	th.h.ServeHTTP(verRec, verReq)
	if verRec.Code != http.StatusOK {
		t.Fatalf("otp/verify failed: %d %s", verRec.Code, verRec.Body.String())
	}
	if bytes.Contains(verRec.Body.Bytes(), []byte(`"access_token"`)) {
		t.Fatalf("WEB verify must NOT return access_token in JSON body: %s", verRec.Body.String())
	}

	var env1 struct {
		Data struct {
			IsNewUser bool `json:"is_new_user"`
			User      struct {
				ID        string `json:"id"`
				PublicUID string `json:"public_uid"`
				SiteCode  string `json:"site_code"`
			} `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(verRec.Body.Bytes(), &env1); err != nil {
		t.Fatalf("decode verify1: %v", err)
	}
	if !env1.Data.IsNewUser || env1.Data.User.SiteCode != "TH" || !strings.HasPrefix(env1.Data.User.PublicUID, "LP") {
		t.Fatalf("unexpected user1: %+v", env1.Data)
	}

	// Verify zero plaintext email stored in memory repository
	repoJSON, _ := json.Marshal(struct {
		Users      map[idgen.ID]*User
		Identities map[idgen.ID]Identity
		Claims     []VerificationClaim
	}{th.repo.users, th.repo.identities, th.repo.claims})
	if strings.Contains(strings.ToLower(string(repoJSON)), "alice.th@example.com") || strings.Contains(strings.ToLower(string(repoJSON)), "example.com") {
		t.Fatalf("PII VIOLATION: plaintext email found in core repository: %s", string(repoJSON))
	}

	// Advance past 60s cooldown and login with different casing -> same account!
	th.now = th.now.Add(65 * time.Second)
	reqOTP2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"ALICE.TH@EXAMPLE.COM"}`))
	reqOTP2.Header.Set(HeaderSiteCountry, "TH")
	reqOTP2.Header.Set(HeaderRiskIPHashCurr, "ip-hash-001")
	rec2 := httptest.NewRecorder()
	th.h.ServeHTTP(rec2, reqOTP2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("otp/request 2 failed: %d %s", rec2.Code, rec2.Body.String())
	}
	code2 := th.hub.lastCode()

	verReq2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"  alice.th@example.com ","code":"`+code2+`","client_type":"IOS","device_id":"ios-1"}`))
	verReq2.Header.Set(HeaderSiteCountry, "TH")
	verRec2 := httptest.NewRecorder()
	th.h.ServeHTTP(verRec2, verReq2)
	if verRec2.Code != http.StatusOK {
		t.Fatalf("otp/verify 2 failed: %d %s", verRec2.Code, verRec2.Body.String())
	}
	var env2 struct {
		Data struct {
			IsNewUser   bool   `json:"is_new_user"`
			AccessToken string `json:"access_token"`
			User        struct {
				ID        string `json:"id"`
				PublicUID string `json:"public_uid"`
			} `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(verRec2.Body.Bytes(), &env2); err != nil {
		t.Fatalf("decode verify2: %v", err)
	}
	if env2.Data.IsNewUser {
		t.Fatalf("expected existing user on normalized email re-login")
	}
	if env2.Data.User.ID != env1.Data.User.ID || env2.Data.User.PublicUID != env1.Data.User.PublicUID {
		t.Fatalf("normalized email created different user: %s vs %s", env2.Data.User.ID, env1.Data.User.ID)
	}
	if env2.Data.AccessToken == "" {
		t.Fatalf("IOS login must return access_token in JSON body")
	}
}

func TestOTPExpiryAndMaxAttemptsLockout(t *testing.T) {
	th := newTestHarness(t, false, DefaultOTPRateLimitPolicy())

	// 1. Expired OTP rejected
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"exp@example.com"}`))
	req.Header.Set(HeaderSiteCountry, "TH")
	rec := httptest.NewRecorder()
	th.h.ServeHTTP(rec, req)
	code := th.hub.lastCode()

	th.now = th.now.Add(5*time.Minute + time.Second)
	ver := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"exp@example.com","code":"`+code+`"}`))
	ver.Header.Set(HeaderSiteCountry, "TH")
	verRec := httptest.NewRecorder()
	th.h.ServeHTTP(verRec, ver)
	if verRec.Code != http.StatusUnauthorized || !strings.Contains(verRec.Body.String(), "OTP_EXPIRED") {
		t.Fatalf("expected 401 OTP_EXPIRED, got %d %s", verRec.Code, verRec.Body.String())
	}

	// 2. 5 wrong attempts invalidate the OTP immediately
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"brute@example.com"}`))
	req2.Header.Set(HeaderSiteCountry, "TH")
	rec2 := httptest.NewRecorder()
	th.h.ServeHTTP(rec2, req2)
	realCode := th.hub.lastCode()
	wrongCode := "000000"
	if realCode == wrongCode {
		wrongCode = "999999"
	}

	for i := 1; i <= 5; i++ {
		v := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"brute@example.com","code":"`+wrongCode+`"}`))
		v.Header.Set(HeaderSiteCountry, "TH")
		r := httptest.NewRecorder()
		th.h.ServeHTTP(r, v)
		if i < 5 && r.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i, r.Code)
		}
		if i == 5 && r.Code != http.StatusTooManyRequests {
			t.Fatalf("attempt 5: expected 429 OTP_MAX_ATTEMPTS, got %d %s", r.Code, r.Body.String())
		}
	}

	// Even with the real code on attempt 6, it is already purged!
	v6 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"brute@example.com","code":"`+realCode+`"}`))
	v6.Header.Set(HeaderSiteCountry, "TH")
	r6 := httptest.NewRecorder()
	th.h.ServeHTTP(r6, v6)
	if r6.Code != http.StatusUnauthorized {
		t.Fatalf("attempt 6 after lockout must fail 401 OTP_EXPIRED, got %d %s", r6.Code, r6.Body.String())
	}
}

func TestCaptchaFailClosedAnd4DimRateLimits(t *testing.T) {
	policy := OTPRateLimitPolicy{
		IPWindow:       10 * time.Minute,
		IPMax:          3,
		CooldownWindow: 60 * time.Second,
		TargetDailyMax: 2,
		SiteHourlyMax:  4,
	}
	th := newTestHarness(t, true, policy)

	postOTP := func(email, captchaTok, ipHash string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"`+email+`"}`))
		req.Header.Set(HeaderSiteCountry, "TH")
		if captchaTok != "" {
			req.Header.Set(HeaderCaptchaResponse, captchaTok)
		}
		if ipHash != "" {
			req.Header.Set(HeaderRiskIPHashCurr, ipHash)
		}
		rec := httptest.NewRecorder()
		th.h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Missing captcha -> 400 CAPTCHA_FAILED, 0 OTP sent
	r := postOTP("u1@example.com", "", "ip-1")
	if r.Code != http.StatusBadRequest || !strings.Contains(r.Body.String(), "CAPTCHA_FAILED") {
		t.Fatalf("expected 400 CAPTCHA_FAILED, got %d %s", r.Code, r.Body.String())
	}
	// 2. Rejected captcha -> 403 CAPTCHA_FAILED, 0 OTP sent
	r = postOTP("u1@example.com", "mock-fail", "ip-1")
	if r.Code != http.StatusForbidden || !strings.Contains(r.Body.String(), "CAPTCHA_FAILED") {
		t.Fatalf("expected 403 CAPTCHA_FAILED, got %d %s", r.Code, r.Body.String())
	}
	// 3. Upstream error -> 500 Fail-Closed, 0 OTP sent
	r = postOTP("u1@example.com", "mock-error", "ip-1")
	if r.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 fail-closed, got %d %s", r.Code, r.Body.String())
	}
	if th.hub.count() != 0 {
		t.Fatalf("expected 0 OTPs sent on captcha failures, got %d", th.hub.count())
	}

	// 4. Pass #1 -> OK; immediate retry hits 60s TARGET_COOLDOWN
	if rec := postOTP("u1@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := postOTP("u1@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), "OTP_COOLDOWN") {
		t.Fatalf("expected 429 OTP_COOLDOWN, got %d %s", rec.Code, rec.Body.String())
	}

	// 5. After 61s, pass #2 -> OK; after another 61s hits TARGET_DAILY (max=2)
	th.now = th.now.Add(61 * time.Second)
	if rec := postOTP("u1@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 #2, got %d %s", rec.Code, rec.Body.String())
	}
	th.now = th.now.Add(61 * time.Second)
	if rec := postOTP("u1@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), "OTP_RATE_LIMITED") || rec.Header().Get("Retry-After") != "3600" {
		t.Fatalf("expected 429 OTP_RATE_LIMITED TARGET_DAILY(Retry-After=3600), got %d %s retry=%q", rec.Code, rec.Body.String(), rec.Header().Get("Retry-After"))
	}

	// 6. Same IP different email #3 passes (IP hits = 3), #4 hits RISK_IP (max=3, Retry-After=600s)
	if rec := postOTP("u2@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 u2, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := postOTP("u3@example.com", "mock-pass", "ip-1"); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), "OTP_RATE_LIMITED") || rec.Header().Get("Retry-After") != "600" {
		t.Fatalf("expected 429 OTP_RATE_LIMITED RISK_IP(Retry-After=600), got %d %s retry=%q", rec.Code, rec.Body.String(), rec.Header().Get("Retry-After"))
	}

	// 7. New IP passes #4 (site hits = 4), #5 hits SITE_HOURLY circuit breaker (max=4, Retry-After=300s)
	if rec := postOTP("u4@example.com", "mock-pass", "ip-2"); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 u4, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := postOTP("u5@example.com", "mock-pass", "ip-3"); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), "OTP_RATE_LIMITED") || rec.Header().Get("Retry-After") != "300" {
		t.Fatalf("expected 429 OTP_RATE_LIMITED SITE_HOURLY(Retry-After=300), got %d %s retry=%q", rec.Code, rec.Body.String(), rec.Header().Get("Retry-After"))
	}
}

func TestDualTransportOriginCSRFWriteHMACFreezeAndExpiry(t *testing.T) {
	th := newTestHarness(t, false, DefaultOTPRateLimitPolicy())

	login := func(email, clientType, deviceID string) (*http.Cookie, string, string, idgen.ID) {
		r1 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/request", bytes.NewBufferString(`{"email":"`+email+`"}`))
		r1.Header.Set(HeaderSiteCountry, "TH")
		rec1 := httptest.NewRecorder()
		th.h.ServeHTTP(rec1, r1)
		if rec1.Code != http.StatusOK {
			t.Fatalf("otp request failed: %d %s", rec1.Code, rec1.Body.String())
		}
		code := th.hub.lastCode()

		r2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", bytes.NewBufferString(`{"email":"`+email+`","code":"`+code+`","client_type":"`+clientType+`","device_id":"`+deviceID+`"}`))
		r2.Header.Set(HeaderSiteCountry, "TH")
		rec2 := httptest.NewRecorder()
		th.h.ServeHTTP(rec2, r2)
		if rec2.Code != http.StatusOK {
			t.Fatalf("otp verify failed: %d %s", rec2.Code, rec2.Body.String())
		}
		var env struct {
			Data struct {
				AccessToken    string   `json:"access_token"`
				SessionSignKey string   `json:"session_sign_key"`
				User           struct {
					ID idgen.ID `json:"id"`
				} `json:"user"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec2.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode verify: %v", err)
		}
		var ck *http.Cookie
		for _, c := range rec2.Result().Cookies() {
			if c.Name == SessionCookieDevName || c.Name == SessionCookieSecureName {
				ck = c
				break
			}
		}
		return ck, env.Data.AccessToken, env.Data.SessionSignKey, env.Data.User.ID
	}

	// Web login
	webCookie, _, webSignKey, userID := login("dual@example.com", "WEB", "web-dev-1")
	if webCookie == nil || !webCookie.HttpOnly || webCookie.SameSite != http.SameSiteStrictMode {
		t.Fatalf("expected HttpOnly SameSite=Strict cookie")
	}

	// App login (after cooldown)
	th.now = th.now.Add(65 * time.Second)
	_, appToken, appSignKey, _ := login("dual@example.com", "IOS", "ios-dev-1")
	if appToken == "" || appSignKey == "" {
		t.Fatalf("expected app token and sign key")
	}

	// 1. Web Cookie GET /me with disallowed Origin -> 403 ORIGIN_FORBIDDEN
	badOriginMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	badOriginMe.AddCookie(webCookie)
	badOriginMe.Header.Set("Origin", "https://evil.attacker.com")
	rec := httptest.NewRecorder()
	th.h.ServeHTTP(rec, badOriginMe)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 bad origin, got %d", rec.Code)
	}

	// 2. Web Cookie GET /me with allowed Origin -> 200 with iana_timezone & X-Server-Time-Ms
	okMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	okMe.AddCookie(webCookie)
	okMe.Header.Set("Origin", "https://th.luckplay.test")
	rec = httptest.NewRecorder()
	th.h.ServeHTTP(rec, okMe)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Asia/Bangkok") {
		t.Fatalf("expected 200 web /me with Asia/Bangkok, got %d %s", rec.Code, rec.Body.String())
	}

	// 3. App Bearer GET /me (no Origin required) -> 200
	appMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	appMe.Header.Set("Authorization", "Bearer "+appToken)
	rec = httptest.NewRecorder()
	th.h.ServeHTTP(rec, appMe)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "BEARER") {
		t.Fatalf("expected 200 app /me, got %d %s", rec.Code, rec.Body.String())
	}

	// 4. Web Cookie POST /logout without Origin -> 403 CSRF blocked
	noOriginLogout := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	noOriginLogout.AddCookie(webCookie)
	signClientWrite(noOriginLogout, webSignKey, th.now, "n-csrf-1", "web-dev-1", nil)
	rec = httptest.NewRecorder()
	th.h.ServeHTTP(rec, noOriginLogout)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 missing origin on cookie write, got %d", rec.Code)
	}

	// 5. Write request with bad X-Signature -> 401
	badSig := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	badSig.AddCookie(webCookie)
	badSig.Header.Set("Origin", "https://th.luckplay.test")
	signClientWrite(badSig, "wrong-sign-key", th.now, "n-bad-1", "web-dev-1", nil)
	rec = httptest.NewRecorder()
	th.h.ServeHTTP(rec, badSig)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 bad signature, got %d", rec.Code)
	}

	// 6. Sliding renewal after 2h + absolute 30d expiry test on a dedicated user
	th.now = th.now.Add(65 * time.Second)
	_, slideToken, slideKey, _ := login("slide@example.com", "ANDROID", "and-1")
	// Advance 2 hours -> touch should extend idle_expires_at
	th.now = th.now.Add(2 * time.Hour)
	rSlide := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	rSlide.Header.Set("Authorization", "Bearer "+slideToken)
	recSlide := httptest.NewRecorder()
	th.h.ServeHTTP(recSlide, rSlide)
	if recSlide.Code != http.StatusOK {
		t.Fatalf("expected 200 after 2h, got %d", recSlide.Code)
	}
	// Advance 6 days (within renewed 7d window) -> still OK!
	th.now = th.now.Add(6 * 24 * time.Hour)
	rSlide2 := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	rSlide2.Header.Set("Authorization", "Bearer "+slideToken)
	recSlide2 := httptest.NewRecorder()
	th.h.ServeHTTP(recSlide2, rSlide2)
	if recSlide2.Code != http.StatusOK {
		t.Fatalf("expected 200 within renewed 7d idle window, got %d", recSlide2.Code)
	}
	// Advance 7d + 1m without activity -> idle expired -> 401
	th.now = th.now.Add(7*24*time.Hour + time.Minute)
	rSlideExp := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	rSlideExp.Header.Set("Authorization", "Bearer "+slideToken)
	recSlideExp := httptest.NewRecorder()
	th.h.ServeHTTP(recSlideExp, rSlideExp)
	if recSlideExp.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after 7d idle, got %d", recSlideExp.Code)
	}
	_ = slideKey

	// Absolute 30d cap: active every 5 days -> still rejected after 30d + 1m
	_, absToken, _, _ := login("abs30@example.com", "ANDROID", "and-30")
	for step := 0; step < 5; step++ {
		th.now = th.now.Add(5 * 24 * time.Hour)
		reqAbs := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		reqAbs.Header.Set("Authorization", "Bearer "+absToken)
		recAbs := httptest.NewRecorder()
		th.h.ServeHTTP(recAbs, reqAbs)
		if recAbs.Code != http.StatusOK {
			t.Fatalf("step %d (day %d): expected 200 before 30d absolute cap, got %d", step, (step+1)*5, recAbs.Code)
		}
	}
	th.now = th.now.Add(5*24*time.Hour + time.Minute) // day 30 + 1m
	reqAbsExp := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqAbsExp.Header.Set("Authorization", "Bearer "+absToken)
	recAbsExp := httptest.NewRecorder()
	th.h.ServeHTTP(recAbsExp, reqAbsExp)
	if recAbsExp.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after 30d absolute cap even with continuous activity, got %d", recAbsExp.Code)
	}

	// 7. Re-login dual user & test Nonce replay (409) + logout-all + freeze instant revocation
	_, appTok2, appKey2, _ := login("dual@example.com", "IOS", "ios-dev-2")
	// Use valid write signature on /logout-all -> 200
	lo1 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout-all", nil)
	lo1.Header.Set("Authorization", "Bearer "+appTok2)
	signClientWrite(lo1, appKey2, th.now, "replay-nonce-1", "ios-dev-2", nil)
	recLO1 := httptest.NewRecorder()
	th.h.ServeHTTP(recLO1, lo1)
	if recLO1.Code != http.StatusOK {
		t.Fatalf("expected 200 signed logout-all, got %d %s", recLO1.Code, recLO1.Body.String())
	}
	// Now appTok2 is revoked -> 401
	meAfterLO := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	meAfterLO.Header.Set("Authorization", "Bearer "+appTok2)
	recAfterLO := httptest.NewRecorder()
	th.h.ServeHTTP(recAfterLO, meAfterLO)
	if recAfterLO.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout-all, got %d", recAfterLO.Code)
	}

	// Test Nonce replay on active session (register dummy write route on router to test replay while session stays active)
	th.router.RegisterPublicRoute(http.MethodPost, "/api/v1/test/write-ping", httpx.AuthPlayer, func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]any{"pong": true})
	})
	th.now = th.now.Add(65 * time.Second)
	_, appTok3, appKey3, _ := login("dual@example.com", "IOS", "ios-dev-3")
	ping1 := httptest.NewRequest(http.MethodPost, "/api/v1/test/write-ping", bytes.NewBufferString(`{"x":1}`))
	ping1.Header.Set("Authorization", "Bearer "+appTok3)
	signClientWrite(ping1, appKey3, th.now, "fixed-nonce-99", "ios-dev-3", []byte(`{"x":1}`))
	recP1 := httptest.NewRecorder()
	th.h.ServeHTTP(recP1, ping1)
	if recP1.Code != http.StatusOK {
		t.Fatalf("expected 200 first signed write, got %d %s", recP1.Code, recP1.Body.String())
	}
	pingReplay := httptest.NewRequest(http.MethodPost, "/api/v1/test/write-ping", bytes.NewBufferString(`{"x":1}`))
	pingReplay.Header.Set("Authorization", "Bearer "+appTok3)
	signClientWrite(pingReplay, appKey3, th.now, "fixed-nonce-99", "ios-dev-3", []byte(`{"x":1}`))
	recReplay := httptest.NewRecorder()
	th.h.ServeHTTP(recReplay, pingReplay)
	if recReplay.Code != http.StatusConflict {
		t.Fatalf("expected 409 nonce replay, got %d %s", recReplay.Code, recReplay.Body.String())
	}

	// 8. Account freeze immediately blocks active session (403 ACCOUNT_FROZEN)
	if err := th.svc.SetUserFrozen(context.Background(), userID, true, "op:1"); err != nil {
		t.Fatalf("SetUserFrozen failed: %v", err)
	}
	frozenMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	frozenMe.Header.Set("Authorization", "Bearer "+appTok3)
	recFrozen := httptest.NewRecorder()
	th.h.ServeHTTP(recFrozen, frozenMe)
	if recFrozen.Code != http.StatusForbidden || !strings.Contains(recFrozen.Body.String(), "ACCOUNT_FROZEN") {
		t.Fatalf("expected 403 ACCOUNT_FROZEN, got %d %s", recFrozen.Code, recFrozen.Body.String())
	}
}

func TestHTTPHubClientS2SSigningAndTimeout(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	secret := "hub-shared-s2s-secret-32-bytes!!!"
	nonces := signing.NewMemoryNonceStore(func() time.Time { return fixed })

	s2sMW := signing.S2SMiddleware(signing.S2SConfig{
		LookupKey: func(_ context.Context, keyID string) ([]byte, bool) {
			if keyID == "hub-local-v1" {
				return []byte(secret), true
			}
			return nil, false
		},
		Nonces: nonces,
		Clock:  func() time.Time { return fixed },
	})
	mux := http.NewServeMux()
	mux.Handle("POST /internal/v1/captcha/verify", s2sMW(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":"OK","data":{"success":true,"provider":"MOCK"}}`))
	})))
	mux.Handle("POST /internal/v1/otp/send", s2sMW(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":"OK","data":{"provider":"MOCK","message_id":"m1"}}`))
	})))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := NewHTTPHubClient(srv.URL, "hub-local-v1", secret, DefaultHubTimeout, func() time.Time { return fixed })
	capRes, err := client.VerifyCaptcha(context.Background(), CaptchaVerifyRequest{Token: "mock-pass", SiteCode: "TH", Action: "otp_request"})
	if err != nil || !capRes.Success {
		t.Fatalf("VerifyCaptcha failed: res=%+v err=%v", capRes, err)
	}
	if err := client.SendOTP(context.Background(), OTPSendRequest{
		Channel: ProviderEmailOTP, Destination: "a@example.com", Code: "123456", SiteCode: "TH", TTLSeconds: 300,
	}); err != nil {
		t.Fatalf("SendOTP failed: %v", err)
	}
}

func TestMySQLRepositoryRoundTripLocalMySQL(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping local MySQL auth repository test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	dbConn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = dbConn.Close() }()

	ctx := context.Background()
	if err := platformdb.VerifySessionUTC(ctx, dbConn); err != nil {
		t.Fatalf("VerifySessionUTC: %v", err)
	}

	now := time.Now().UTC().Truncate(time.Microsecond)
	clock := func() time.Time { return now }
	gen, err := idgen.NewGenerator(2)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}

	repo := NewMySQLRepository(dbConn)
	hub := &fakeHubClient{}
	svc, err := NewService(
		repo,
		stubSiteLookup{sites: map[string]SiteInfo{"TH": {SiteCode: "TH", DefaultCurrency: "THB", IANATimezone: "Asia/Bangkok"}}},
		hub,
		NewMemoryOTPStore(clock),
		NewMemoryRateLimiter(DefaultOTPRateLimitPolicy(), clock),
		gen,
		ServiceConfig{
			PIIHMACKey:    []byte("mysql-test-pii-key-32bytes-min!!"),
			SignKeyEncKey: []byte("mysql-test-aes-key-32bytes-min!!"),
			Clock:         clock,
		},
	)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	testEmail := "s12_mysql_test_" + strconv.FormatInt(now.UnixNano(), 10) + "@example.com"
	if _, err := svc.RequestOTP(ctx, RequestOTPInput{SiteCode: "TH", Email: testEmail, RiskIPHash: "h1"}); err != nil {
		t.Fatalf("RequestOTP: %v", err)
	}
	out, err := svc.VerifyOTP(ctx, VerifyOTPInput{SiteCode: "TH", Email: strings.ToUpper(testEmail), Code: hub.lastCode(), ClientType: ClientTypeIOS, DeviceID: "dev-mysql"})
	if err != nil {
		t.Fatalf("VerifyOTP: %v", err)
	}

	// Cleanup created test rows at end of test so luckplay_local stays clean!
	defer func() {
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_user_verification_claims WHERE user_id = ?", out.User.ID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_user_sessions WHERE user_id = ?", out.User.ID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_user_identities WHERE user_id = ?", out.User.ID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_users WHERE id = ?", out.User.ID)
	}()

	// Verify authenticate, touch, and zero plaintext email in DB
	p, err := svc.AuthenticateSession(ctx, out.RawAccessToken, AuthTransportBearer)
	if err != nil || p.User.ID != out.User.ID {
		t.Fatalf("AuthenticateSession failed: p=%+v err=%v", p, err)
	}
	var subjectKey string
	if err := dbConn.QueryRowContext(ctx, "SELECT subject_key FROM bd_user_identities WHERE user_id = ?", out.User.ID).Scan(&subjectKey); err != nil {
		t.Fatalf("select subject_key: %v", err)
	}
	if strings.Contains(strings.ToLower(subjectKey), "@") || len(subjectKey) != 64 {
		t.Fatalf("PII violation or malformed subject_key: %q", subjectKey)
	}

	if err := svc.LogoutAll(ctx, p); err != nil {
		t.Fatalf("LogoutAll: %v", err)
	}
	if _, err := svc.AuthenticateSession(ctx, out.RawAccessToken, AuthTransportBearer); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized after LogoutAll, got %v", err)
	}
}
