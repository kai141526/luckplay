package adminauth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/platform/idgen"
)

func TestSessionIdle3hAbsolute12hAndInstantDisable(t *testing.T) {
	now := time.Date(2026, 12, 22, 8, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return now },
	})

	op, err := svc.BootstrapOperator(context.Background(), "alice", "Alice Ops", "StrongPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("BootstrapOperator failed: %v", err)
	}
	loginRes, err := svc.Login(context.Background(), "alice", "StrongPass123!")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}

	// Active request at +2h slides idle window forward
	now = now.Add(2 * time.Hour)
	if _, err := svc.Authenticate(context.Background(), loginRes.Token); err != nil {
		t.Fatalf("expected session valid at +2h, got %v", err)
	}

	// Idle for full 3h since last active touch -> must expire
	now = now.Add(3 * time.Hour)
	if _, err := svc.Authenticate(context.Background(), loginRes.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("expected ErrSessionInvalid after 3h idle, got %v", err)
	}

	// New login: keep sliding every 2h, must still hard-expire at 12h absolute cap!
	now = time.Date(2026, 12, 22, 14, 0, 0, 0, time.UTC)
	login2, _ := svc.Login(context.Background(), "alice", "StrongPass123!")
	for i := 0; i < 5; i++ {
		now = now.Add(2 * time.Hour) // +2, +4, +6, +8, +10h
		if _, err := svc.Authenticate(context.Background(), login2.Token); err != nil {
			t.Fatalf("expected session valid at +%dh, got %v", (i+1)*2, err)
		}
	}
	now = now.Add(2 * time.Hour) // exact +12h absolute cap
	if _, err := svc.Authenticate(context.Background(), login2.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("expected ErrSessionInvalid at 12h absolute cap, got %v", err)
	}

	// Disable operator revokes active sessions immediately
	now = time.Date(2026, 12, 23, 8, 0, 0, 0, time.UTC)
	login3, _ := svc.Login(context.Background(), "alice", "StrongPass123!")
	if err := svc.DisableOperator(context.Background(), op.ID, op); err != nil {
		t.Fatalf("DisableOperator failed: %v", err)
	}
	if _, err := svc.Authenticate(context.Background(), login3.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("expected instant revocation on operator disable, got %v", err)
	}
}

func TestDevDualCoSignDistinctOperatorAndSingleConsume(t *testing.T) {
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return now },
	})

	maker, _ := svc.BootstrapOperator(context.Background(), "maker", "Maker", "MakerPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	checker, _ := svc.BootstrapOperator(context.Background(), "checker", "Checker", "CheckerPass123!", false, []string{"TH"}, []string{"RISK_APPROVER"})
	sgOp, _ := svc.BootstrapOperator(context.Background(), "sg_ops", "SG Ops", "SgOpsPass123!", false, []string{"SG"}, []string{"RISK_APPROVER"})

	destHash := strings.Repeat("c", 64)
	req := CreateApprovalRequest{
		SiteCode:      "TH",
		ActionType:    "FX_RATE_PUBLISH",
		TargetOrderID: "fx:TH:v2",
		AmountMinor:   36000000,
		Currency:      "THB",
		DestHash:      destHash,
	}
	appr, err := svc.CreateDevApproval(context.Background(), maker, req, "req-1")
	if err != nil {
		t.Fatalf("CreateDevApproval failed: %v", err)
	}

	// Same operator self-confirm MUST be rejected
	if _, err := svc.ConfirmDevApproval(context.Background(), maker, appr.ID, "req-2"); !errors.Is(err, ErrSameOperatorCoSign) {
		t.Fatalf("expected ErrSameOperatorCoSign, got %v", err)
	}
	// Cross-site operator confirm MUST be rejected with ErrSiteForbidden
	if _, err := svc.ConfirmDevApproval(context.Background(), sgOp, appr.ID, "req-3"); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for SG operator on TH approval, got %v", err)
	}
	// Distinct authorized checker succeeds
	approved, err := svc.ConfirmDevApproval(context.Background(), checker, appr.ID, "req-4")
	if err != nil || approved.Status != ApprovalApproved {
		t.Fatalf("expected APPROVED, got %+v err=%v", approved, err)
	}

	target := killswitch.CoSignTarget{
		SiteCode:    "TH",
		ActionType:  "FX_RATE_PUBLISH",
		OrderID:     "fx:TH:v2",
		AmountMinor: 36000000,
		Currency:    "THB",
		DestHash:    destHash,
	}
	// Tampered amount target_digest fails consume
	badTarget := target
	badTarget.AmountMinor = 36000001
	if _, err := svc.ConsumeApproval(context.Background(), appr.ID, badTarget, maker); !errors.Is(err, ErrApprovalInvalid) {
		t.Fatalf("expected ErrApprovalInvalid for tampered target_digest, got %v", err)
	}
	// Valid target consumes once
	consumed, err := svc.ConsumeApproval(context.Background(), appr.ID, target, maker)
	if err != nil || consumed.Status != ApprovalConsumed {
		t.Fatalf("expected CONSUMED, got %+v err=%v", consumed, err)
	}
	// Second consume attempt fails (strict one-time consumption)
	if _, err := svc.ConsumeApproval(context.Background(), appr.ID, target, maker); !errors.Is(err, ErrApprovalInvalid) {
		t.Fatalf("expected ErrApprovalInvalid on replay consume, got %v", err)
	}
}

func TestCreateDevApprovalRejectsDuplicateOpenApproval(t *testing.T) {
	start := time.Date(2026, 12, 28, 1, 0, 0, 0, time.UTC)
	clock := start
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return clock },
	})

	maker, _ := svc.BootstrapOperator(context.Background(), "dup-maker", "Dup Maker", "MakerPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	checker, _ := svc.BootstrapOperator(context.Background(), "dup-checker", "Dup Checker", "CheckerPass123!", false, []string{"TH"}, []string{"RISK_APPROVER"})

	req := CreateApprovalRequest{
		SiteCode:      "TH",
		ActionType:    "PACK_UNPUBLISH",
		TargetOrderID: "pack-dup-1",
		AmountMinor:   1,
		Currency:      "USD",
		DestHash:      strings.Repeat("a", 64),
	}
	if _, err := svc.CreateDevApproval(context.Background(), maker, req, "req-dup-1"); err != nil {
		t.Fatalf("first maker approval failed: %v", err)
	}

	// 同目标同参数，即使换人重复发起 1签也必须被拦截（ErrConflict → HTTP 409 APPROVAL_CONFLICT）
	if _, err := svc.CreateDevApproval(context.Background(), checker, req, "req-dup-2"); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict for duplicate open approval by another operator, got %v", err)
	}
	payload, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", "/api/v1/admin/approvals", strings.NewReader(string(payload)))
	w := httptest.NewRecorder()
	(&HTTPHandler{svc: svc}).handleCreateApproval(w, r.WithContext(WithAuthContext(r.Context(), AuthContext{Operator: checker})))
	if w.Code != 409 || !strings.Contains(w.Body.String(), "APPROVAL_CONFLICT") || strings.Contains(w.Body.String(), "adminauth:") || !strings.Contains(w.Body.String(), "审批单") {
		t.Fatalf("unexpected conflict response: %s", w.Body.String())
	}

	// 修改请求参数（dest_hash 变化 → target_digest 不同）允许重新发起
	req2 := req
	req2.DestHash = strings.Repeat("b", 64)
	if _, err := svc.CreateDevApproval(context.Background(), checker, req2, "req-dup-3"); err != nil {
		t.Fatalf("approval with different digest should be allowed: %v", err)
	}

	// 原单过期后，同参数可以重新发起
	clock = start.Add(ApprovalDefaultTTL + time.Minute)
	if _, err := svc.CreateDevApproval(context.Background(), maker, req, "req-dup-4"); err != nil {
		t.Fatalf("approval after expiry of the open one should be allowed: %v", err)
	}
}

func TestConfirmDevApprovalRejectsExpired(t *testing.T) {
	start := time.Date(2026, 12, 28, 2, 0, 0, 0, time.UTC)
	clock := start
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return clock },
	})

	maker, _ := svc.BootstrapOperator(context.Background(), "exp-maker", "Exp Maker", "MakerPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	checker, _ := svc.BootstrapOperator(context.Background(), "exp-checker", "Exp Checker", "CheckerPass123!", false, []string{"TH"}, []string{"RISK_APPROVER"})

	appr, err := svc.CreateDevApproval(context.Background(), maker, CreateApprovalRequest{
		SiteCode: "TH", ActionType: "PACK_UNPUBLISH", TargetOrderID: "pack-exp-1",
		AmountMinor: 1, Currency: "USD", DestHash: strings.Repeat("e", 64),
	}, "req-exp-1")
	if err != nil {
		t.Fatalf("CreateDevApproval failed: %v", err)
	}

	// 过期后 2签必须返回专门的 ErrApprovalExpired（而非笼统的 ErrApprovalInvalid）
	clock = start.Add(ApprovalDefaultTTL + time.Second)
	if _, err := svc.ConfirmDevApproval(context.Background(), checker, appr.ID, "req-exp-2"); !errors.Is(err, ErrApprovalExpired) {
		t.Fatalf("expected ErrApprovalExpired, got %v", err)
	}
}
