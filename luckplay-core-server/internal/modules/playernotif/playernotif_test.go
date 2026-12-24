package playernotif

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

func TestValidateWhitelistRoute(t *testing.T) {
	valid := []string{
		"",
		"/packs",
		"/packs/crown-vault",
		"/orders?tab=shipping&shortage_parcel_id=123",
		"/orders?tab=cashout&order_id=456",
		"/rewards",
		"/vault",
		"/cashier",
		"/faq",
		"/profile",
	}
	for _, r := range valid {
		if _, err := ValidateWhitelistRoute(r); err != nil {
			t.Fatalf("expected valid route %q, got err: %v", r, err)
		}
	}

	invalid := []string{
		"https://evil.example/phish",
		"http://localhost:9999/packs",
		"//evil.example/packs",
		"javascript:alert(1)",
		"/admin/sites",
		"/api/v1/admin/login",
		"packs",
		"/unknown/route",
		"/packs\\..\\admin",
	}
	for _, r := range invalid {
		if _, err := ValidateWhitelistRoute(r); !errors.Is(err, ErrInvalidRoute) {
			t.Fatalf("expected ErrInvalidRoute for %q, got %v", r, err)
		}
	}
}

func TestFlexibleTimestampBangkokAndUIDNorm(t *testing.T) {
	ts, err := parseFlexibleTimestamp("2026-12-24 12:00", "Asia/Bangkok")
	if err != nil {
		t.Fatalf("parseFlexibleTimestamp failed: %v", err)
	}
	if ts.UTC().Format("2006-01-02 15:04") != "2026-12-24 05:00" {
		t.Fatalf("expected Bangkok 12:00 == UTC 05:00, got %s", ts.UTC().Format("2006-01-02 15:04"))
	}

	uids := normalizeUIDList([]string{" usr-1, usr-2\nUSR-1，usr-3 "})
	if len(uids) != 3 || uids[0] != "USR-1" || uids[1] != "USR-2" || uids[2] != "USR-3" {
		t.Fatalf("unexpected normalized uids: %v", uids)
	}
}

func TestMySQLPlayerNotificationsEndToEnd(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL S8.5 integration test")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run live test against non-local DSN")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	gen, err := idgen.NewGenerator(9)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	nowRef := time.Date(2026, 12, 24, 6, 0, 0, 0, time.UTC) // 13:00 Bangkok
	clock := func() time.Time { return nowRef }

	siteRepo := siteconfig.NewMySQLRepository(conn)
	svc := NewService(conn, gen, siteRepo, nil, nil, "http://127.0.0.1:9999/media", clock)

	// Seed two isolated test players in TH site
	uidA, _ := gen.NextID()
	uidB, _ := gen.NextID()
	pubA := "USR-S85A-" + uidA.String()[len(uidA.String())-6:]
	pubB := "USR-S85B-" + uidB.String()[len(uidB.String())-6:]
	defer func() {
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM mkt_cms_popup_dismissals WHERE user_id IN (?, ?)`, uidA, uidB)
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM mkt_cms_popup_targets WHERE user_id IN (?, ?)`, uidA, uidB)
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM br_user_notifications WHERE user_id IN (?, ?)`, uidA, uidB)
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM mkt_player_message_batches WHERE create_by = 'op:99901'`)
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM mkt_cms_popups WHERE create_by = 'op:99901'`)
		_, _ = conn.ExecContext(context.Background(), `DELETE FROM bd_users WHERE id IN (?, ?)`, uidA, uidB)
	}()

	for _, u := range []struct {
		id  idgen.ID
		pub string
	}{{uidA, pubA}, {uidB, pubB}} {
		if _, err := conn.ExecContext(ctx, `
			INSERT INTO bd_users (
				id, public_uid, site_code, home_currency,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 'TH', 'THB', 0, 'sys:s85_test', 'sys:s85_test', ?, ?)`,
			u.id, u.pub, nowRef, nowRef); err != nil {
			t.Fatalf("seed user %s: %v", u.pub, err)
		}
	}

	// 1. Test async business event consumer + duplicate delivery idempotency
	evID1, _ := gen.NextID()
	evID2, _ := gen.NextID()
	ev1 := eventbus.Event{
		ID:          evID1,
		SiteCode:    "TH",
		EventType:   EventShortageChoiceRequired,
		PayloadJSON: json.RawMessage(`{"site_code":"TH","user_id":"` + uidA.String() + `","parcel_id":"55001","parcel_ref":"SHP-S85-01","payable_no":"CMP-01","amount_minor":50000,"currency":"THB"}`),
	}
	if err := svc.handleBusinessEvent(ctx, ev1); err != nil {
		t.Fatalf("handleBusinessEvent shortage: %v", err)
	}
	// Duplicate replay MUST be idempotent
	if err := svc.handleBusinessEvent(ctx, ev1); err != nil {
		t.Fatalf("handleBusinessEvent duplicate: %v", err)
	}
	ev2 := eventbus.Event{
		ID:          evID2,
		SiteCode:    "TH",
		EventType:   EventCashoutLegFailed,
		PayloadJSON: json.RawMessage(`{"site_code":"TH","user_id":"` + uidA.String() + `","order_id":"66001","order_no":"CSH-S85-01","rail":"FIAT","net_minor":120000,"currency":"THB"}`),
	}
	if err := svc.handleBusinessEvent(ctx, ev2); err != nil {
		t.Fatalf("handleBusinessEvent cashout failed: %v", err)
	}

	sumA, err := svc.GetPlayerSummary(ctx, "TH", uidA)
	if err != nil {
		t.Fatalf("GetPlayerSummary A: %v", err)
	}
	if sumA.UnreadCount != 2 || sumA.UrgentUnreadCount != 2 {
		t.Fatalf("expected 2 unread & 2 urgent for A, got %+v", sumA)
	}

	listA, err := svc.ListPlayerNotifications(ctx, "TH", uidA, ListNotificationsFilter{Limit: 20, Locale: "zh-Hans"})
	if err != nil || len(listA.Items) != 2 {
		t.Fatalf("ListPlayerNotifications A: len=%d err=%v", len(listA.Items), err)
	}

	// 2. Cross-user IDOR isolation: Player B CANNOT read or delete Player A's notifications
	if _, err := svc.MarkRead(ctx, "TH", uidB, pubB, listA.Items[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-user MarkRead, got %v", err)
	}
	if _, err := svc.SoftDeleteOne(ctx, "TH", uidB, pubB, listA.Items[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-user SoftDeleteOne, got %v", err)
	}

	// 3. Batch read, clear READ_ONLY, and verify soft-delete preserves row with is_delete=1
	nRead, err := svc.BatchMarkRead(ctx, "TH", uidA, pubA, []idgen.ID{listA.Items[0].ID})
	if err != nil || nRead != 1 {
		t.Fatalf("BatchMarkRead: n=%d err=%v", nRead, err)
	}
	nClearedRead, err := svc.ClearPlayerNotifications(ctx, "TH", uidA, pubA, ClearScopeReadOnly, "")
	if err != nil || nClearedRead != 1 {
		t.Fatalf("ClearPlayerNotifications READ_ONLY: n=%d err=%v", nClearedRead, err)
	}
	// Verify the deleted row still exists in MySQL with is_delete = 1 (zero physical DELETE)
	var isDel int
	if err := conn.QueryRowContext(ctx, `SELECT is_delete FROM br_user_notifications WHERE id = ?`, listA.Items[0].ID).Scan(&isDel); err != nil || isDel != 1 {
		t.Fatalf("expected soft-deleted row is_delete=1, got isDel=%d err=%v", isDel, err)
	}

	// 4. Admin Popups: validation, publish with sync_to_inbox, ONCE & DAILY_ONCE dismissal
	ac := adminauth.AuthContext{
		Operator: adminauth.Operator{
			ID:           99901,
			Username:     "s85_test_admin",
			IsSuperAdmin: true,
			AllowedSites: []string{"*"},
		},
	}
	// Reject unknown target UID
	_, err = svc.CreateAdminPopup(ctx, ac, UpsertPopupRequest{
		SiteCode:         "TH",
		PopupKind:        PopupKindAnnouncement,
		TargetScope:      PopupScopeTargeted,
		TargetUIDs:       []string{pubA, "USR-NONEXISTENT-999"},
		TitleEN:          "Test",
		BodyEN:           "Body",
		DisplayFrequency: PopupFreqOnce,
		StartsAt:         "2026-12-24 00:00",
		EndsAt:           "2026-12-31 23:59",
	}, "req-bad-uid")
	if !errors.Is(err, ErrUnknownTargets) {
		t.Fatalf("expected ErrUnknownTargets, got %v", err)
	}

	// Create valid targeted popup missing Thai translation -> publish MUST fail with ErrMissingLocale
	pop, err := svc.CreateAdminPopup(ctx, ac, UpsertPopupRequest{
		SiteCode:         "TH",
		PopupKind:        PopupKindCampaignPoster,
		TargetScope:      PopupScopeTargeted,
		TargetUIDs:       []string{pubA},
		TitleEN:          "VIP Event",
		TitleI18n:        map[string]string{"en": "VIP Event", "zh-Hans": "VIP活动"},
		BodyEN:           "Welcome",
		BodyI18n:         map[string]string{"en": "Welcome", "zh-Hans": "欢迎"},
		RedirectRoute:    "/rewards",
		DisplayFrequency: PopupFreqDailyOnce,
		Priority:         5,
		StartsAt:         "2026-12-24 00:00",
		EndsAt:           "2026-12-31 23:59",
		SyncToInbox:      true,
	}, "req-create-pop")
	if err != nil {
		t.Fatalf("CreateAdminPopup: %v", err)
	}
	if _, err := svc.PublishAdminPopup(ctx, ac, "TH", pop.ID, "req-pub-fail"); !errors.Is(err, ErrMissingLocale) {
		t.Fatalf("expected ErrMissingLocale on incomplete 4-lang publish, got %v", err)
	}

	// Fill all 4 locales and publish with SyncToInbox = true
	pop, err = svc.UpdateAdminPopup(ctx, ac, pop.ID, UpsertPopupRequest{
		SiteCode:         "TH",
		PopupKind:        PopupKindCampaignPoster,
		TargetScope:      PopupScopeTargeted,
		TargetUIDs:       []string{pubA},
		TitleEN:          "VIP Event",
		TitleI18n:        map[string]string{"en": "VIP Event", "th": "กิจกรรม VIP", "zh-Hans": "VIP活动", "zh-Hant": "VIP活動"},
		BodyEN:           "Welcome",
		BodyI18n:         map[string]string{"en": "Welcome", "th": "ยินดีต้อนรับ", "zh-Hans": "欢迎参加", "zh-Hant": "歡迎參加"},
		CTALabelEN:       "Go",
		CTALabelI18n:     map[string]string{"en": "Go", "th": "ไปเลย", "zh-Hans": "立即查看", "zh-Hant": "立即查看"},
		RedirectRoute:    "/rewards",
		DisplayFrequency: PopupFreqDailyOnce,
		Priority:         5,
		StartsAt:         "2026-12-24 00:00",
		EndsAt:           "2026-12-31 23:59",
		SyncToInbox:      true,
		ExpectedVersion:  pop.Version,
	}, "req-upd-pop")
	if err != nil {
		t.Fatalf("UpdateAdminPopup: %v", err)
	}
	pop, err = svc.PublishAdminPopup(ctx, ac, "TH", pop.ID, "req-pub-ok")
	if err != nil || pop.Status != PopupStatusPublished {
		t.Fatalf("PublishAdminPopup: status=%s err=%v", pop.Status, err)
	}

	// Player A sees targeted popup (and received synced inbox message), Player B does not
	popA, err := svc.ListUserPopups(ctx, "TH", uidA, "th")
	if err != nil {
		t.Fatalf("ListUserPopups A: %v", err)
	}
	foundA := false
	for _, item := range popA.Items {
		if item.ID == pop.ID {
			foundA = true
		}
	}
	if !foundA {
		t.Fatalf("expected Player A to see targeted popup %s", pop.ID)
	}
	popB, _ := svc.ListUserPopups(ctx, "TH", uidB, "en")
	for _, item := range popB.Items {
		if item.ID == pop.ID {
			t.Fatalf("Player B must NOT see targeted popup for Player A")
		}
	}

	// Dismiss DAILY_ONCE -> hidden on 2026-12-24, reappears on 2026-12-25 Bangkok time!
	bucket, err := svc.DismissUserPopup(ctx, "TH", uidA, pubA, pop.ID)
	if err != nil || bucket != "2026-12-24" {
		t.Fatalf("DismissUserPopup: bucket=%q err=%v", bucket, err)
	}
	popAAfter, _ := svc.ListUserPopups(ctx, "TH", uidA, "th")
	for _, item := range popAAfter.Items {
		if item.ID == pop.ID {
			t.Fatalf("popup %s should be hidden after same-day DAILY_ONCE dismissal", pop.ID)
		}
	}
	nowRef = nowRef.Add(24 * time.Hour) // Next day in Bangkok
	popANextDay, _ := svc.ListUserPopups(ctx, "TH", uidA, "th")
	foundNextDay := false
	for _, item := range popANextDay.Items {
		if item.ID == pop.ID {
			foundNextDay = true
		}
	}
	if !foundNextDay {
		t.Fatalf("DAILY_ONCE popup should reappear on next Thailand local day")
	}

	// 5. Admin Proactive Send: SINGLE + ALL_SITE_USERS broadcast fanout
	singleBatch, err := svc.SendPlayerMessage(ctx, ac, SendPlayerMessageRequest{
		SiteCode:    "TH",
		SendScope:   SendScopeSingle,
		TargetUIDs:  []string{pubB},
		Category:    CategoryReward,
		Priority:    PriorityNormal,
		TitleEN:     "Gift",
		TitleI18n:   map[string]string{"en": "Gift", "th": "ของขวัญ", "zh-Hans": "专属好礼", "zh-Hant": "專屬好禮"},
		BodyEN:      "Enjoy!",
		BodyI18n:    map[string]string{"en": "Enjoy!", "th": "สนุกได้เลย", "zh-Hans": "请查收", "zh-Hant": "請查收"},
		ActionRoute: "/rewards",
	}, "req-send-single")
	if err != nil || singleBatch.DeliveredCount != 1 || singleBatch.Status != BatchStatusCompleted {
		t.Fatalf("SendPlayerMessage SINGLE: %+v err=%v", singleBatch, err)
	}

	allBatch, err := svc.SendPlayerMessage(ctx, ac, SendPlayerMessageRequest{
		SiteCode:    "TH",
		SendScope:   SendScopeAllSiteUsers,
		Category:    CategorySystem,
		Priority:    PriorityUrgent,
		TitleEN:     "Campaign",
		TitleI18n:   map[string]string{"en": "Campaign", "th": "แคมเปญ", "zh-Hans": "全站活动", "zh-Hant": "全站活動"},
		BodyEN:      "Join now",
		BodyI18n:    map[string]string{"en": "Join now", "th": "เข้าร่วมเลย", "zh-Hans": "欢迎参加", "zh-Hant": "歡迎參加"},
		ActionRoute: "/packs",
	}, "req-send-all")
	if err != nil || allBatch.Status != BatchStatusQueued {
		t.Fatalf("SendPlayerMessage ALL_SITE_USERS: %+v err=%v", allBatch, err)
	}
	// Run broadcast consumer directly and verify both Player A and Player B receive it
	if err := svc.handleBroadcastEvent(ctx, eventbus.Event{
		SiteCode:    "TH",
		EventType:   EventPlayerBroadcastCreated,
		PayloadJSON: json.RawMessage(`{"batch_id":"` + allBatch.ID.String() + `"}`),
	}); err != nil {
		t.Fatalf("handleBroadcastEvent: %v", err)
	}
	sumB, _ := svc.GetPlayerSummary(ctx, "TH", uidB)
	if sumB.UnreadCount < 2 || sumB.UrgentUnreadCount < 1 {
		t.Fatalf("expected Player B to receive SINGLE + ALL_SITE_USERS broadcast, got %+v", sumB)
	}
	// Clear ALL for Player B
	nAllCleared, err := svc.ClearPlayerNotifications(ctx, "TH", uidB, pubB, ClearScopeAll, "")
	if err != nil || nAllCleared < 2 {
		t.Fatalf("ClearPlayerNotifications ALL for B: n=%d err=%v", nAllCleared, err)
	}
	sumBAfter, _ := svc.GetPlayerSummary(ctx, "TH", uidB)
	if sumBAfter.UnreadCount != 0 {
		t.Fatalf("expected 0 unread after Clear ALL, got %+v", sumBAfter)
	}
}
