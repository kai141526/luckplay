package packstudio

import (
	"context"
	"errors"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

func TestBuildUnpublishCoSignTarget_Deterministic(t *testing.T) {
	pid := idgen.ID(123456789)
	t1 := BuildUnpublishCoSignTarget("th", pid, 3, UnpublishGracefulOffline, []string{"MY", "th", "TH"})
	t2 := BuildUnpublishCoSignTarget("TH", pid, 3, UnpublishGracefulOffline, []string{"TH", "MY"})
	if t1 != t2 {
		t.Fatalf("expected identical normalized targets, got %+v vs %+v", t1, t2)
	}
	if _, d1, err := killswitch.ComputeTargetDigest(t1); err != nil || len(d1) != 64 {
		t.Fatalf("ComputeTargetDigest failed: err=%v digest=%q", err, d1)
	}
	tHalt := BuildUnpublishCoSignTarget("TH", pid, 3, UnpublishEmergencyHalt, []string{"TH"})
	if tHalt.DestHash == t1.DestHash {
		t.Fatalf("expected EMERGENCY_HALT dest_hash to differ from GRACEFUL_OFFLINE")
	}
}

func TestUnpublish_RequiresCoSignWhenEnabled(t *testing.T) {
	now := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	repo := NewMemoryRepository(nil, nil, nil, nil)
	gen, _ := idgen.NewGenerator(1)
	svc := NewService(repo, nil, nil, nil, nil, gen, nil, func() time.Time { return now })
	svc.SetUnpublishCoSign(true, true)

	pid, _ := gen.NextID()
	repo.packs[pid] = Pack{
		ID:              pid,
		PackCode:        "PK-COSIGN-TEST",
		OwnerSiteCode:   "TH",
		Status:          PackStatusPublished,
		LatestVersionNo: 2,
		Revision:        3,
	}
	repo.listings[pid] = []PackSiteListing{
		{PackID: pid, SiteCode: "TH", IsPublished: true},
	}

	op := adminauth.Operator{
		ID:           1001,
		Username:     "th_ops",
		IsSuperAdmin: false,
		AllowedSites: []string{"TH"},
	}

	// Missing approval_id MUST fail with ErrCoSignRequired
	_, err := svc.Unpublish(context.Background(), op, pid, UnpublishPackRequest{
		ExpectedRevision: 3,
		Mode:             UnpublishGracefulOffline,
		Reason:           "test missing approval",
	}, "req-1")
	if !errors.Is(err, ErrCoSignRequired) {
		t.Fatalf("expected ErrCoSignRequired when approval_id is omitted, got %v", err)
	}
}
