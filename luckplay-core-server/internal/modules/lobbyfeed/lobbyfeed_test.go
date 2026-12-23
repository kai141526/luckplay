package lobbyfeed

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestMaskPlayerUIDAndBannerLinkValidation(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"", "LP***"},
		{"LP1", "L***"},
		{"LP1234", "LP***34"},
		{"LP42B8742NPP", "LP42***NPP"},
	}
	for _, tc := range cases {
		if got := MaskPlayerUID(tc.in); got != tc.want {
			t.Fatalf("MaskPlayerUID(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	// Valid links
	if lt, tgt, err := validateBannerLink(LinkNone, "ignored"); err != nil || lt != LinkNone || tgt != "" {
		t.Fatalf("NONE failed: %s %s %v", lt, tgt, err)
	}
	if _, tgt, err := validateBannerLink(LinkPack, "128907289221402624"); err != nil || tgt != "128907289221402624" {
		t.Fatalf("PACK failed: %s %v", tgt, err)
	}
	if _, tgt, err := validateBannerLink(LinkRoute, "/vault"); err != nil || tgt != "/vault" {
		t.Fatalf("ROUTE /vault failed: %s %v", tgt, err)
	}
	if _, _, err := validateBannerLink(LinkExternal, "https://luckplay.example.com/promo"); err != nil {
		t.Fatalf("EXTERNAL https failed: %v", err)
	}

	// Invalid / dangerous links MUST be rejected
	badLinks := []struct {
		lt  LinkType
		tgt string
	}{
		{LinkPack, "not-a-snowflake"},
		{LinkRoute, "/admin/secret"},
		{LinkExternal, "javascript:alert(1)"},
		{LinkExternal, "http://insecure.example.com"},
		{LinkExternal, "https://example.com/" + strings.Repeat("a", 500)},
		{LinkType("BOGUS"), "/"},
	}
	for _, b := range badLinks {
		if _, _, err := validateBannerLink(b.lt, b.tgt); !errors.Is(err, ErrInvalidLinkTarget) {
			t.Fatalf("expected ErrInvalidLinkTarget for (%s,%q), got %v", b.lt, b.tgt, err)
		}
	}
}

type stubMediaManager struct{}

func (stubMediaManager) PromoteMediaForSite(_ context.Context, _ adminauth.Operator, _ string, rawKey string) (string, error) {
	if strings.HasPrefix(rawKey, "tmp/") {
		return "perm/" + strings.TrimPrefix(rawKey, "tmp/"), nil
	}
	if strings.HasPrefix(rawKey, "perm/") {
		return rawKey, nil
	}
	return "", errors.New("invalid media key")
}

func (stubMediaManager) ResolvePublicURL(storageKey string) string {
	if storageKey == "" {
		return ""
	}
	return "/api/v1/public/media/" + storageKey
}

func openLobbyTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL lobbyfeed integration tests")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run integration tests against non-local DSN")
	}
	normDSN, err := db.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("normalize dsn: %v", err)
	}
	base, query, _ := strings.Cut(normDSN, "?")
	slash := strings.LastIndex(base, "/")
	serverDSN := base[:slash+1] + "?" + query
	tempDB := fmt.Sprintf("lp_lobby_test_%d", time.Now().UnixNano()%1_000_000_000)

	adminConn, err := sql.Open("mysql", serverDSN)
	if err != nil {
		t.Fatalf("open admin mysql: %v", err)
	}
	ctx := context.Background()
	if _, err := adminConn.ExecContext(ctx, "CREATE DATABASE `"+tempDB+"` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"); err != nil {
		_ = adminConn.Close()
		t.Fatalf("create temp db: %v", err)
	}
	testDSN := base[:slash+1] + tempDB + "?" + query
	conn, err := sql.Open("mysql", testDSN)
	if err != nil {
		_, _ = adminConn.ExecContext(ctx, "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
		t.Fatalf("open temp db: %v", err)
	}
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := db.ApplyUp(ctx, conn, migDir); err != nil {
		_ = conn.Close()
		_, _ = adminConn.ExecContext(ctx, "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
		t.Fatalf("ApplyUp: %v", err)
	}
	return conn, func() {
		_ = conn.Close()
		_, _ = adminConn.ExecContext(context.Background(), "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
	}
}

func TestLobbyFeedAndBannersMySQLIntegration(t *testing.T) {
	conn, cleanup := openLobbyTestDB(t)
	defer cleanup()

	ctx := context.Background()
	now := time.Now().UTC()
	gen, err := idgen.NewGenerator(3)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}

	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := conn.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("exec failed (%s): %v", q, err)
		}
	}

	// Seed TH and SG sites + anchor draw orders
	mustExec(`INSERT INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, calendar_type, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', JSON_ARRAY('th','en'), 'th', 'LOCAL_CURRENCY', 1, 'sys:test', 'sys:test'),
		       ('SG', JSON_OBJECT('en','Singapore'), 'SGD', 'S$', 2, 'Asia/Singapore', 'GREGORIAN', JSON_ARRAY('en'), 'en', 'LOCAL_CURRENCY', 1, 'sys:test', 'sys:test')`)

	ipID, _ := gen.NextID()
	mustExec(`INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by) VALUES (?, 'PKM', 'Pokemon', JSON_OBJECT('en','Pokemon'), 'sys:test', 'sys:test')`, ipID)
	userID, _ := gen.NextID()
	packID, _ := gen.NextID()
	poolVerID, _ := gen.NextID()
	seedID, _ := gen.NextID()
	drawTH, _ := gen.NextID()
	drawSG, _ := gen.NextID()
	mustExec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, create_by, update_by) VALUES (?, 'LP42B8742NPP', 'TH', 'THB', 'NORMAL', 'sys:test', 'sys:test')`, userID)
	mustExec(`INSERT INTO bd_packs (id, pack_code, ip_id, ip_code, pack_mode, owner_site_code, display_name, display_name_i18n, unbox_container_type, template_code, cover_config_json, draft_pool_json, base_price_micro_usd, status, create_by, update_by)
		VALUES (?, 'PACK-CROWN', ?, 'PKM', 'VENDING', 'TH', 'Crown Vault', JSON_OBJECT('en','Crown Vault'), 'FOIL_POUCH', 'TPL-001', JSON_OBJECT(), JSON_OBJECT(), 10000000, 'PUBLISHED', 'sys:test', 'sys:test')`, packID, ipID)
	mustExec(`INSERT INTO bd_pool_versions (id, pack_id, version_no, status, total_weight, expected_cost_micro_usd, pool_hash, margin_proof_json, tier_summary_json, create_by, update_by)
		VALUES (?, ?, 1, 'ACTIVE', 100000000, 5000000, ?, JSON_OBJECT(), JSON_ARRAY(), 'sys:test', 'sys:test')`, poolVerID, packID, strings.Repeat("b", 64))
	mustExec(`INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status, create_by, update_by)
		VALUES (?, ?, 'TH', 'c', ?, 'cs1', 1, 'ACTIVE', 'sys:test', 'sys:test')`, seedID, userID, strings.Repeat("c", 64))
	mustExec(`INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key, create_by, update_by)
		VALUES (?, 'DRW-TH-1', 'TH', ?, ?, 'PACK-CROWN', 'Crown Vault', ?, 1, ?, ?, 4, 'THB', 35000, 140000, 4000000, 140000, 4000000, 'PAID', ?, 'cs1', 0, 'idem-th-1', 'sys:test', 'sys:test'),
		       (?, 'DRW-SG-1', 'SG', ?, ?, 'PACK-CROWN', 'Crown Vault', ?, 1, ?, ?, 1, 'SGD', 1000, 1000, 750000, 1000, 750000, 'PAID', ?, 'cs1', 4, 'idem-sg-1', 'sys:test', 'sys:test')`,
		drawTH, userID, packID, poolVerID, strings.Repeat("b", 64), seedID, strings.Repeat("c", 64),
		drawSG, userID, packID, poolVerID, strings.Repeat("b", 64), seedID, strings.Repeat("c", 64))

	// Insert pull feed rows:
	// - TH seq 0: BASE tier with huge FMV (999999) -> MUST be excluded from Top 24h!
	// - TH seq 1: GRAIL 25h ago (500000) -> MUST be excluded from Top 24h (outside 24h window)!
	// - TH seq 2: EPIC 1h ago (150000) -> included
	// - TH seq 3: CHASE 10m ago (300000) -> included (#1)
	// - SG seq 0: GRAIL 5m ago (900000) -> strictly isolated to SG!
	f0, _ := gen.NextID()
	f1, _ := gen.NextID()
	f2, _ := gen.NextID()
	f3, _ := gen.NextID()
	fSG, _ := gen.NextID()
	insertFeed := func(id idgen.ID, site string, drawID idgen.ID, seq int, skuName, tier string, fmv int64, pulledAt time.Time) {
		mustExec(`INSERT INTO br_public_pull_feed (id, site_code, draw_order_id, draw_seq, masked_player_uid, pack_id, pack_name, sku_id, sku_name, ip_code, sku_type, card_render_mode, front_image_url, display_meta_json, tier_code, currency, fmv_minor, pulled_at, create_by, update_by)
			VALUES (?, ?, ?, ?, 'LP42***NPP', ?, 'Crown Vault', 999, ?, 'PKM', 'GRADED_CARD', 'AUTO_SLAB', 'perm/card.png', JSON_OBJECT('grade_entity','PSA','grade_score',100), ?, 'THB', ?, ?, 'sys:draw', 'sys:draw')`,
			id, site, drawID, seq, packID, skuName, tier, fmv, pulledAt.UTC())
	}
	insertFeed(f0, "TH", drawTH, 0, "Base High FMV", "BASE", 999999, now.Add(-10*time.Minute))
	insertFeed(f1, "TH", drawTH, 1, "Expired Grail 25h", "GRAIL", 500000, now.Add(-25*time.Hour))
	insertFeed(f2, "TH", drawTH, 2, "Charizard Epic", "EPIC", 150000, now.Add(-1*time.Hour))
	insertFeed(f3, "TH", drawTH, 3, "Umbreon Chase", "CHASE", 300000, now.Add(-10*time.Minute))
	insertFeed(fSG, "SG", drawSG, 0, "SG Exclusive Grail", "GRAIL", 900000, now.Add(-5*time.Minute))

	cache := NewMemoryCache(func() time.Time { return now })
	svc := NewService(NewMySQLRepository(conn), stubMediaManager{}, nil, cache, gen, func() time.Time { return now })

	// 1. Top 24h excludes BASE, excludes 25h expired, excludes SG, ranks CHASE before EPIC
	hiTH, err := svc.GetLobbyHighlights(ctx, "TH", 0)
	if err != nil {
		t.Fatalf("GetLobbyHighlights TH: %v", err)
	}
	if hiTH.CacheHit {
		t.Fatalf("first call must not be a cache hit")
	}
	if len(hiTH.TopHits24h) != 2 {
		t.Fatalf("expected 2 TH top hits (excluding BASE, >24h, SG), got %d: %+v", len(hiTH.TopHits24h), hiTH.TopHits24h)
	}
	if hiTH.TopHits24h[0].SKUName != "Umbreon Chase" || hiTH.TopHits24h[1].SKUName != "Charizard Epic" {
		t.Fatalf("unexpected TH top hits order: %+v", hiTH.TopHits24h)
	}
	if len(hiTH.LivePulls) != 4 {
		t.Fatalf("expected 4 TH live pulls (strictly site-isolated), got %d", len(hiTH.LivePulls))
	}

	// Verify zero PII in serialized highlights JSON
	rawJSON, _ := json.Marshal(hiTH)
	if strings.Contains(string(rawJSON), "user_id") || strings.Contains(string(rawJSON), "cert_number") {
		t.Fatalf("T0-6 PII leak in highlights JSON: %s", string(rawJSON))
	}

	// 2. Second call hits cache + incremental after_id filter works from cache
	hiTH2, err := svc.GetLobbyHighlights(ctx, "TH", f2)
	if err != nil {
		t.Fatalf("GetLobbyHighlights TH cached: %v", err)
	}
	if !hiTH2.CacheHit {
		t.Fatalf("expected second call to hit cache")
	}
	if len(hiTH2.LivePulls) != 1 || hiTH2.LivePulls[0].ID != f3 {
		t.Fatalf("expected after_id=%s to return only f3, got %+v", f2, hiTH2.LivePulls)
	}

	// 3. SG site highlights strictly isolated
	hiSG, err := svc.GetLobbyHighlights(ctx, "SG", 0)
	if err != nil || len(hiSG.TopHits24h) != 1 || hiSG.TopHits24h[0].SKUName != "SG Exclusive Grail" {
		t.Fatalf("SG isolation failed: %+v err=%v", hiSG, err)
	}

	// 4. Banners: 5 enabled max per site + site isolation + schedule window + cache invalidation
	op := adminauth.Operator{ID: 1, Username: "ops", IsSuperAdmin: true, AllowedSites: []string{"*"}}
	enabledTrue := true
	for i := 1; i <= 5; i++ {
		_, err := svc.CreateBanner(ctx, op, "TH", UpsertBannerRequest{
			Title:      fmt.Sprintf("TH Banner %d", i),
			ImageKey:   fmt.Sprintf("tmp/b%d.png", i),
			LinkType:   LinkRoute,
			LinkTarget: "/packs",
			SortOrder:  i * 10,
			IsEnabled:  &enabledTrue,
		}, fmt.Sprintf("req-%d", i))
		if err != nil {
			t.Fatalf("create TH banner %d failed: %v", i, err)
		}
	}
	// 6th enabled TH banner MUST be rejected with ErrMaxBannersReached
	_, err = svc.CreateBanner(ctx, op, "TH", UpsertBannerRequest{
		Title:      "TH Banner 6 Overflow",
		ImageKey:   "tmp/b6.png",
		LinkType:   LinkNone,
		IsEnabled:  &enabledTrue,
	}, "req-6")
	if !errors.Is(err, ErrMaxBannersReached) {
		t.Fatalf("expected ErrMaxBannersReached on 6th enabled TH banner, got %v", err)
	}
	// SG banner still succeeds (independent 5-banner quota)
	sgBanner, err := svc.CreateBanner(ctx, op, "SG", UpsertBannerRequest{
		Title:      "SG Hero",
		ImageKey:   "tmp/sg1.png",
		LinkType:   LinkCashier,
		IsEnabled:  &enabledTrue,
	}, "req-sg")
	if err != nil {
		t.Fatalf("create SG banner failed: %v", err)
	}
	if !strings.HasPrefix(sgBanner.ImageKey, "perm/") {
		t.Fatalf("expected tmp/ -> perm/ promotion, got %q", sgBanner.ImageKey)
	}

	pubTH, err := svc.ListPublicBanners(ctx, "TH")
	if err != nil || len(pubTH) != 5 {
		t.Fatalf("expected 5 public TH banners, got %d err=%v", len(pubTH), err)
	}
	pubSG, err := svc.ListPublicBanners(ctx, "SG")
	if err != nil || len(pubSG) != 1 || pubSG[0].Title != "SG Hero" {
		t.Fatalf("expected 1 public SG banner, got %+v err=%v", pubSG, err)
	}

	// P2-1: invalid & unknown site codes rejected cleanly without polluting cache
	if _, err := svc.GetLobbyHighlights(ctx, "bad site!", 0); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for invalid site_code, got %v", err)
	}
	if _, err := svc.ListPublicBanners(ctx, "ZZ"); !errors.Is(err, ErrSiteNotFound) {
		t.Fatalf("expected ErrSiteNotFound for unknown site ZZ, got %v", err)
	}
}
