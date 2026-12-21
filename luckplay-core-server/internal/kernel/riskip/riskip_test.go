package riskip

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestMiddlewareRejectsRawIPLeakAndMissingSite(t *testing.T) {
	curr, prev, err := ComputeDualWindowRiskHashes([]byte("salt-curr"), []byte("salt-prev"), "203.0.113.10")
	if err != nil {
		t.Fatalf("ComputeDualWindowRiskHashes failed: %v", err)
	}
	// IPv4-mapped IPv6 must normalize identically
	currV6, _, err := ComputeDualWindowRiskHashes([]byte("salt-curr"), []byte("salt-prev"), "::ffff:203.0.113.10")
	if err != nil || currV6 != curr {
		t.Fatalf("expected IPv4-mapped IPv6 to produce identical hash")
	}

	var gotInfo RiskInfo
	var gotRemoteAddr string
	mw := NewMiddleware(DefaultMiddlewareConfig())(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotInfo, _ = FromContext(r.Context())
		gotRemoteAddr = r.RemoteAddr
		w.WriteHeader(http.StatusOK)
	}))

	t.Run("valid Zone 1 headers pass and scrub RemoteAddr", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
		req.RemoteAddr = "10.0.0.5:54321"
		req.Header.Set(HeaderRiskIPCurr, curr)
		req.Header.Set(HeaderRiskIPPrev, prev)
		req.Header.Set(HeaderSiteCountry, "th")
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
		}
		if gotInfo.SiteCode != "TH" || gotInfo.CurrHash != curr || gotRemoteAddr != "" {
			t.Fatalf("unexpected extracted info=%+v remote=%q", gotInfo, gotRemoteAddr)
		}
	})

	t.Run("leaked X-Forwarded-For rejected with 400", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
		req.Header.Set("X-Forwarded-For", "1.2.3.4")
		req.Header.Set(HeaderRiskIPCurr, curr)
		req.Header.Set(HeaderSiteCountry, "TH")
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for raw IP leak, got %d", rec.Code)
		}
	})

	t.Run("multi-value X-Forwarded-For with empty first value still rejected", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
		req.Header.Add("X-Forwarded-For", "")
		req.Header.Add("X-Forwarded-For", "1.2.3.4")
		req.Header.Set(HeaderRiskIPCurr, curr)
		req.Header.Set(HeaderSiteCountry, "TH")
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for multi-value raw IP leak, got %d", rec.Code)
		}
	})

	t.Run("missing X-Site-Country fails closed with 400", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
		req.Header.Set(HeaderRiskIPCurr, curr)
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for missing X-Site-Country, got %d", rec.Code)
		}
	})
}

func TestSybilCorrelatorAcrossSaltRotation(t *testing.T) {
	c := NewSybilCorrelator(24*time.Hour, 2)
	saltDay1 := []byte("day1-salt")
	saltDay2 := []byte("day2-salt")

	hDay1, _, _ := ComputeDualWindowRiskHashes(saltDay1, nil, "198.51.100.7")
	hDay2Curr, hDay2Prev, _ := ComputeDualWindowRiskHashes(saltDay2, saltDay1, "198.51.100.7")

	t0 := time.Date(2026, 12, 20, 23, 50, 0, 0, time.UTC)
	a1, err := c.RecordAndEvaluate("user-1", RiskInfo{CurrHash: hDay1, SiteCode: "TH"}, t0)
	if err != nil || a1.SybilFlagged {
		t.Fatalf("unexpected first assessment: %+v, err=%v", a1, err)
	}

	// 20 minutes later, after UTC midnight salt rotation, second account from same IP matches via PrevHash!
	t1 := t0.Add(20 * time.Minute)
	a2, err := c.RecordAndEvaluate("user-2", RiskInfo{CurrHash: hDay2Curr, PrevHash: hDay2Prev, SiteCode: "TH"}, t1)
	if err != nil || !a2.SybilFlagged || a2.DistinctSubjectCount != 2 {
		t.Fatalf("expected cross-rotation sybil correlation, got %+v, err=%v", a2, err)
	}
}
