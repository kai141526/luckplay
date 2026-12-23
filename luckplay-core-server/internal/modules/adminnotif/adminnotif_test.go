package adminnotif_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/adminnotif"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

type fakeNotifyHub struct {
	mu           sync.Mutex
	probeFn      func(code, mode string) (adminnotif.HubProbeResponse, error)
	dispatchFn   func(req adminnotif.HubDispatchRequest) (adminnotif.HubDispatchResponse, error)
	dispatchedTo []string
}

func (f *fakeNotifyHub) ProbeChannel(_ context.Context, code string, req adminnotif.HubProbeRequest) (adminnotif.HubProbeResponse, error) {
	if f.probeFn != nil {
		return f.probeFn(code, req.AdapterMode)
	}
	if req.AdapterMode == adminnotif.ModeMockSandbox {
		return adminnotif.HubProbeResponse{
			ChannelCode:  code,
			AdapterMode:  req.AdapterMode,
			OK:           true,
			HealthStatus: adminnotif.HealthReady,
		}, nil
	}
	return adminnotif.HubProbeResponse{
		ChannelCode:    code,
		AdapterMode:    req.AdapterMode,
		OK:             false,
		HealthStatus:   adminnotif.HealthUnavailable,
		MissingEnvVars: []string{"SLACK_OPS_WEBHOOK_URL"},
		Reason:         "缺少 Zone 3 环境变量: SLACK_OPS_WEBHOOK_URL",
	}, nil
}

func (f *fakeNotifyHub) Dispatch(_ context.Context, req adminnotif.HubDispatchRequest) (adminnotif.HubDispatchResponse, error) {
	f.mu.Lock()
	f.dispatchedTo = append(f.dispatchedTo, req.ChannelCode)
	f.mu.Unlock()
	if f.dispatchFn != nil {
		return f.dispatchFn(req)
	}
	return adminnotif.HubDispatchResponse{
		ChannelCode:   req.ChannelCode,
		AdapterMode:   req.AdapterMode,
		Status:        adminnotif.DispatchMockSent,
		ProviderMsgID: "mock-1",
		PreviewText:   req.Title + "\n" + req.Body,
	}, nil
}

func TestEmitAlertBestEffortNeverFailsOrPanicsCaller(t *testing.T) {
	// Even with a nil DB/Hub, EmitAlertBestEffort must never panic or block caller business TX.
	svc := adminnotif.NewService(nil, nil, nil, nil, nil, "", nil)
	svc.EmitAlertBestEffort(context.Background(), adminnotif.EmitAlertInput{
		SiteCode: "TH",
		Category: "ORACLE_CRASH_STOP",
		RefID:    "PACK-1",
	})
}

func TestMySQLAdminNotificationsEndToEnd(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL adminnotif integration test")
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

	now := time.Date(2026, 12, 23, 16, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, _ := idgen.NewGenerator(44)
	authRepo := adminauth.NewMySQLRepository(db)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: clock})

	superOp, err := adminSvc.BootstrapOperator(ctx, "notif_super_test", "Notif Super", "Passw0rd!123", true, []string{"*"}, []string{"SUPER_ADMIN"})
	if err != nil {
		t.Fatalf("bootstrap super: %v", err)
	}
	whOp, err := adminSvc.BootstrapOperator(ctx, "notif_wh_test", "Notif Warehouse", "Passw0rd!123", false, []string{"TH"}, []string{"WAREHOUSE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap warehouse: %v", err)
	}
	myOp, err := adminSvc.BootstrapOperator(ctx, "notif_my_test", "Notif MY Ops", "Passw0rd!123", false, []string{"MY"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap my ops: %v", err)
	}

	acSuper := adminauth.AuthContext{Operator: superOp}
	acWH := adminauth.AuthContext{Operator: whOp}
	acMY := adminauth.AuthContext{Operator: myOp}

	hub := &fakeNotifyHub{}
	bus := eventbus.NewBus(db, gen, eventbus.Config{Clock: clock})
	svc := adminnotif.NewService(db, gen, adminSvc, hub, bus, "https://admin.luckplay.test", clock)
	if err := svc.RegisterConsumers(bus); err != nil {
		t.Fatalf("RegisterConsumers: %v", err)
	}

	var createdAlertIDs []uint64
	t.Cleanup(func() {
		for _, id := range createdAlertIDs {
			_, _ = db.Exec(`DELETE FROM sys_notification_dispatches WHERE alert_id = ?`, id)
			_, _ = db.Exec(`DELETE FROM sys_notification_reads WHERE alert_id = ?`, id)
			_, _ = db.Exec(`DELETE FROM sys_risk_alerts WHERE id = ?`, id)
			_, _ = db.Exec(`DELETE FROM br_event_deliveries WHERE event_id IN (SELECT id FROM br_outbox_events WHERE aggregate_id = ?)`, id)
			_, _ = db.Exec(`DELETE FROM br_outbox_events WHERE aggregate_id = ?`, id)
		}
		// Reset Slack channel state to default
		_, _ = db.Exec(`UPDATE sys_notification_channels SET adapter_mode='RESERVED', is_enabled=0, health_status='UNCHECKED', health_error='' WHERE channel_code='SLACK'`)
	})

	// 1. Locked CRITICAL template cannot be disabled
	tpls, err := svc.ListTemplates(ctx)
	if err != nil || len(tpls) < 9 {
		t.Fatalf("expected >= 9 seeded templates, got %d err=%v", len(tpls), err)
	}
	_, err = svc.UpdateTemplate(ctx, acSuper, "ORACLE_CRASH_STOP", adminnotif.UpdateTemplateInput{
		TitleI18n:        map[string]string{"zh-Hans": "test"},
		BodyI18n:         map[string]string{"zh-Hans": "test"},
		CooldownSec:      300,
		VisibleRoles:     []string{"SUPER_ADMIN"},
		ExternalChannels: []string{"WHATSAPP"},
		IsEnabled:        false,
	})
	if !errors.Is(err, adminnotif.ErrTemplateLocked) {
		t.Fatalf("expected ErrTemplateLocked when disabling CRITICAL template, got %v", err)
	}

	// 2. EmitAlert + Role/Site audience isolation + Personal read/unread vs Team ACK/RESOLVE
	a1, err := svc.EmitAlert(ctx, adminnotif.EmitAlertInput{
		SiteCode:     "TH",
		TemplateCode: "LOW_STOCK_STOP",
		Category:     "LOW_STOCK_STOP",
		Severity:     adminnotif.SeverityCritical,
		RefType:      "SKU",
		RefID:        "SKU-TEST-01",
		DedupKey:     "TEST_LOW_STOCK_SKU_01",
		Vars: map[string]any{
			"sku_code":   "SKU-TEST-01",
			"sku_name":   "Pikachu AR 151",
			"remain_qty": 0,
			"pack_name":  "PKM-151",
		},
		Actor: "sys:test",
	})
	if err != nil {
		t.Fatalf("EmitAlert a1: %v", err)
	}
	createdAlertIDs = append(createdAlertIDs, uint64(a1))

	// Warehouse op in TH sees LOW_STOCK_STOP; MY op does NOT see TH alert
	whList, err := svc.ListNotifications(ctx, acWH, adminnotif.ListNotificationsFilter{SiteCode: "TH", Query: "SKU-TEST-01"})
	if err != nil || len(whList.Items) != 1 || whList.Items[0].ReadByMe {
		t.Fatalf("expected WH TH op to see 1 unread alert, got %+v err=%v", whList.Items, err)
	}
	myList, err := svc.ListNotifications(ctx, acMY, adminnotif.ListNotificationsFilter{SiteCode: "ALL", Query: "SKU-TEST-01"})
	if err != nil || len(myList.Items) != 0 {
		t.Fatalf("expected MY op NOT to see TH alert, got %+v err=%v", myList.Items, err)
	}

	// Super marks read -> Super sees ReadByMe=true, WH still sees ReadByMe=false
	if err := svc.MarkRead(ctx, superOp.ID, a1); err != nil {
		t.Fatalf("MarkRead: %v", err)
	}
	supList, _ := svc.ListNotifications(ctx, acSuper, adminnotif.ListNotificationsFilter{SiteCode: "TH", Query: "SKU-TEST-01"})
	whListAfter, _ := svc.ListNotifications(ctx, acWH, adminnotif.ListNotificationsFilter{SiteCode: "TH", Query: "SKU-TEST-01"})
	if !supList.Items[0].ReadByMe || whListAfter.Items[0].ReadByMe {
		t.Fatalf("personal read state leaked across operators: super=%v wh=%v", supList.Items[0].ReadByMe, whListAfter.Items[0].ReadByMe)
	}

	// WH ACKs and Super sees ACKED; WH Resolves and Super sees RESOLVED + note
	if err := svc.AckAlert(ctx, acWH, a1); err != nil {
		t.Fatalf("AckAlert: %v", err)
	}
	if err := svc.ResolveAlert(ctx, acWH, a1, "已补仓恢复"); err != nil {
		t.Fatalf("ResolveAlert: %v", err)
	}
	supResolved, _ := svc.ListNotifications(ctx, acSuper, adminnotif.ListNotificationsFilter{SiteCode: "TH", Query: "SKU-TEST-01"})
	if supResolved.Items[0].Status != adminnotif.StatusResolved || supResolved.Items[0].ResolveNote != "已补仓恢复" {
		t.Fatalf("expected team RESOLVED + note visible to super, got %+v", supResolved.Items[0])
	}

	// 3. Cooldown deduplication on async external dispatch via EventBus
	if _, err := bus.FanoutOnce(ctx); err != nil {
		t.Fatalf("FanoutOnce 1: %v", err)
	}
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("ProcessBatchOnce 1: %v", err)
	}
	a2, err := svc.EmitAlert(ctx, adminnotif.EmitAlertInput{
		SiteCode:     "TH",
		TemplateCode: "LOW_STOCK_STOP",
		Category:     "LOW_STOCK_STOP",
		Severity:     adminnotif.SeverityCritical,
		RefType:      "SKU",
		RefID:        "SKU-TEST-01",
		DedupKey:     "TEST_LOW_STOCK_SKU_01", // same dedup key within 180s cooldown!
		Vars:         map[string]any{"sku_code": "SKU-TEST-01", "sku_name": "Pikachu AR 151", "remain_qty": 0},
		Actor:        "sys:test",
	})
	if err != nil {
		t.Fatalf("EmitAlert a2: %v", err)
	}
	createdAlertIDs = append(createdAlertIDs, uint64(a2))
	if _, err := bus.FanoutOnce(ctx); err != nil {
		t.Fatalf("FanoutOnce 2: %v", err)
	}
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("ProcessBatchOnce 2: %v", err)
	}
	var cdStatus string
	if err := db.QueryRowContext(ctx, `SELECT status FROM sys_notification_dispatches WHERE alert_id = ? AND channel_code = 'WHATSAPP'`, uint64(a2)).Scan(&cdStatus); err != nil {
		t.Fatalf("query cooldown dispatch: %v", err)
	}
	if cdStatus != adminnotif.DispatchCooldownDedup {
		t.Fatalf("expected COOLDOWN_DEDUPED for 2nd alert within cooldown, got %s", cdStatus)
	}

	// 4. Enabling channel with missing Zone 3 env vars -> automatically UNAVAILABLE + is_enabled=0 + explicit reason
	probeRes, err := svc.ToggleChannel(ctx, acSuper, "SLACK", true)
	if err != nil {
		t.Fatalf("ToggleChannel SLACK: %v", err)
	}
	if probeRes.OK || probeRes.Channel.IsEnabled || probeRes.Channel.HealthStatus != adminnotif.HealthUnavailable || !strings.Contains(probeRes.Channel.HealthError, "SLACK_OPS_WEBHOOK_URL") {
		t.Fatalf("expected SLACK auto-degraded to UNAVAILABLE with missing env var reason, got %+v", probeRes)
	}

	// 5. Legacy sys_risk_alerts row (template_code='') still renders cleanly
	legID, _ := gen.NextID()
	createdAlertIDs = append(createdAlertIDs, uint64(legID))
	_, err = db.ExecContext(ctx, `
		INSERT INTO sys_risk_alerts (id, site_code, category, severity, ref_type, ref_id, detail_json, status, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'EVENT_DEAD_LETTER', 'WARN', 'EVENT_DELIVERY', 'DEL-LEGACY-99', '{"event_type":"PACK_DRAWN","business_no":"DRW-99","consumer_name":"rpt"}', 'OPEN', 0, 'sys:legacy', 'sys:legacy', ?, ?)`,
		uint64(legID), now, now)
	if err != nil {
		t.Fatalf("insert legacy alert: %v", err)
	}
	legList, err := svc.ListNotifications(ctx, acSuper, adminnotif.ListNotificationsFilter{SiteCode: "TH", Query: "DEL-LEGACY-99"})
	if err != nil || len(legList.Items) != 1 || legList.Items[0].TargetView != "event-center" || !strings.Contains(legList.Items[0].Title, "DRW-99") {
		t.Fatalf("legacy alert fallback rendering failed: %+v err=%v", legList.Items, err)
	}
}
