package cms_test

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
	"luckplay-core-server/internal/modules/cms"
	"luckplay-core-server/internal/modules/siteconfig"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestFAQPlaceholderValidationAndRendering(t *testing.T) {
	if err := cms.ValidatePlaceholders("Minimum first deposit is {{min_first_deposit}} ({{currency}}), ship within {{ship_deadline_days}} days."); err != nil {
		t.Fatalf("valid placeholders rejected: %v", err)
	}
	if err := cms.ValidatePlaceholders("Unknown token {{secret_key}}!"); err == nil {
		t.Fatalf("unknown placeholder must be rejected")
	}
	if err := cms.ValidatePlaceholders("Unclosed brace {{currency"); err == nil {
		t.Fatalf("unclosed placeholder must be rejected")
	}
	rendered := cms.RenderPlaceholders("Pay in {{currency}} ({{currency_symbol}}), min {{min_first_deposit}}", map[string]string{
		"currency":          "THB",
		"currency_symbol":   "฿",
		"min_first_deposit": "฿100",
	})
	if rendered != "Pay in THB (฿), min ฿100" {
		t.Fatalf("unexpected rendered FAQ: %q", rendered)
	}
}

func TestMySQLFAQPublishGateDynamicRenderAndArchiveSync(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL CMS FAQ test")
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
	gen, _ := idgen.NewGenerator(38)
	clock := func() time.Time { return now }

	authRepo := adminauth.NewMySQLRepository(db)
	siteRepo := siteconfig.NewMySQLRepository(db)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	cmsSvc := cms.NewService(db, gen, siteRepo, adminSvc, clock)

	_, _ = db.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by, created_at, updated_at)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en','zh-Hans','zh-Hant'), 'th', 'LOCAL_CURRENCY', 1, 'test', 'test', ?, ?)`, now, now)
	opID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `
		INSERT INTO sys_operators (id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'CMS', 'h', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?)`,
		opID, fmt.Sprintf("cms_%d", opID), now, now)
	op := adminauth.Operator{ID: opID, Username: "cms", AllowedSites: []string{"TH"}}

	// 1. Missing required locale MUST be rejected on publish
	if _, err := cmsSvc.UpsertAdminFAQ(ctx, op, cms.UpsertFAQRequest{
		SiteCode:   "TH",
		Category:   "GENERAL",
		QuestionEN: "What currency?",
		AnswerEN:   "We use {{currency}}.",
		Status:     "PUBLISHED",
	}, "f1"); !errors.Is(err, cms.ErrMissingLocale) {
		t.Fatalf("expected ErrMissingLocale, got %v", err)
	}

	// 2. Complete 4 locales publishes and renders {{currency}} dynamically across home & vault
	created, err := cmsSvc.UpsertAdminFAQ(ctx, op, cms.UpsertFAQRequest{
		SiteCode:   "TH",
		Category:   "GENERAL",
		QuestionEN: "What currency?",
		AnswerEN:   "Site uses {{currency}} ({{currency_symbol}}).",
		QuestionI18n: map[string]string{
			"en":      "What currency?",
			"th":      "ใช้สกุลเงินใด?",
			"zh-Hans": "使用什么币种？",
			"zh-Hant": "使用什麼幣種？",
		},
		AnswerI18n: map[string]string{
			"en":      "Site uses {{currency}} ({{currency_symbol}}).",
			"th":      "ใช้ {{currency}} ({{currency_symbol}})",
			"zh-Hans": "本站使用 {{currency}}（{{currency_symbol}}）。",
			"zh-Hant": "本站使用 {{currency}}（{{currency_symbol}}）。",
		},
		ShowOnHome:  true,
		ShowInVault: true,
		SortOrder:   10,
		Status:      "PUBLISHED",
	}, "f2")
	if err != nil {
		t.Fatalf("UpsertAdminFAQ publish: %v", err)
	}

	homeList, err := cmsSvc.ListPublicFAQs(ctx, "TH", "home", "zh-Hans")
	if err != nil {
		t.Fatalf("ListPublicFAQs home: %v", err)
	}
	foundRendered := false
	for _, it := range homeList {
		if it.ID == created.ID && strings.Contains(it.Answer, "THB（฿）") {
			foundRendered = true
		}
	}
	if !foundRendered {
		t.Fatalf("expected dynamically rendered FAQ on home, got %+v", homeList)
	}

	// 3. Archive hides from BOTH home and vault immediately
	if _, err := cmsSvc.UpsertAdminFAQ(ctx, op, cms.UpsertFAQRequest{
		ID:           created.ID,
		SiteCode:     "TH",
		Category:     "GENERAL",
		QuestionEN:   created.QuestionEN,
		AnswerEN:     created.AnswerEN,
		QuestionI18n: created.QuestionI18n,
		AnswerI18n:   created.AnswerI18n,
		ShowOnHome:   true,
		ShowInVault:  true,
		SortOrder:    10,
		Status:       "ARCHIVED",
	}, "f3"); err != nil {
		t.Fatalf("archive FAQ: %v", err)
	}
	vaultList, _ := cmsSvc.ListPublicFAQs(ctx, "TH", "vault", "en")
	for _, it := range vaultList {
		if it.ID == created.ID {
			t.Fatalf("archived FAQ leaked into vault list")
		}
	}
}
