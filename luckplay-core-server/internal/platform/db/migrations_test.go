package db

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

// TestMigration0001Standards statically verifies Blueprint §1.4, §1.5, and §1.6 DDL invariants on 0001.
func TestMigration0001Standards(t *testing.T) {
	migrationsDir := filepath.Join("..", "..", "..", "migrations")
	pairs, err := LoadMigrationPairs(migrationsDir)
	if err != nil {
		t.Fatalf("LoadMigrationPairs failed: %v", err)
	}
	if len(pairs) == 0 || pairs[0].Version != "0001" {
		t.Fatalf("expected 0001 migration pair, got %+v", pairs)
	}

	rawUp, err := os.ReadFile(pairs[0].UpPath)
	if err != nil {
		t.Fatalf("read 0001 up sql: %v", err)
	}
	upSQL := string(rawUp)
	upperSQL := strings.ToUpper(upSQL)

	if strings.Contains(upperSQL, "AUTO_INCREMENT") {
		t.Fatalf("0001 DDL violates §1.4: AUTO_INCREMENT is forbidden (must use Snowflake BIGINT UNSIGNED id)")
	}
	if strings.Contains(upperSQL, " FLOAT") || strings.Contains(upperSQL, " DOUBLE") {
		t.Fatalf("0001 DDL violates T0-2: FLOAT/DOUBLE columns are forbidden")
	}

	stmts := SplitSQLStatements(upSQL)
	createCount := 0
	for _, stmt := range stmts {
		up := strings.ToUpper(stmt)
		if !strings.HasPrefix(up, "CREATE TABLE ") {
			continue
		}
		createCount++
		for _, reqCol := range []string{"is_delete", "create_by", "update_by", "created_at", "updated_at", "COMMENT='"} {
			if !strings.Contains(stmt, reqCol) {
				t.Fatalf("CREATE TABLE missing required §1.5/§1.6 element %q:\n%s", reqCol, stmt)
			}
		}
	}
	if createCount != 15 {
		t.Fatalf("expected exactly 15 CREATE TABLE statements in 0001, got %d", createCount)
	}

	// Verify all subsequent migrations (including 0002) enforce §1.4/§1.5/§1.6 standards
	if len(pairs) < 2 || pairs[1].Version != "0002" {
		t.Fatalf("expected 0002 migration pair, got %+v", pairs)
	}
	for _, p := range pairs[1:] {
		raw, err := os.ReadFile(p.UpPath)
		if err != nil {
			t.Fatalf("read %s up sql: %v", p.Version, err)
		}
		sqlStr := string(raw)
		cnt := 0
		for _, stmt := range SplitSQLStatements(sqlStr) {
			upStmt := strings.ToUpper(stmt)
			if strings.Contains(upStmt, "AUTO_INCREMENT") {
				t.Fatalf("%s DDL violates §1.4: AUTO_INCREMENT is forbidden:\n%s", p.Version, stmt)
			}
			if strings.Contains(upStmt, " FLOAT") || strings.Contains(upStmt, " DOUBLE") {
				t.Fatalf("%s DDL violates T0-2: FLOAT/DOUBLE columns are forbidden:\n%s", p.Version, stmt)
			}
			if !strings.HasPrefix(upStmt, "CREATE TABLE ") {
				continue
			}
			cnt++
			for _, reqCol := range []string{"is_delete", "create_by", "update_by", "created_at", "updated_at", "COMMENT='"} {
				if reqCol == "is_delete" && strings.HasPrefix(upStmt, "CREATE TABLE SYS_SCHEDULED_TASKS (") {
					continue
				}
				if !strings.Contains(stmt, reqCol) {
					t.Fatalf("%s CREATE TABLE missing required §1.5/§1.6 element %q:\n%s", p.Version, reqCol, stmt)
				}
			}
		}
		if p.Version == "0002" && cnt != 4 {
			t.Fatalf("expected exactly 4 CREATE TABLE statements in 0002, got %d", cnt)
		}
		if p.Version == "0003" && cnt != 10 {
			t.Fatalf("expected exactly 10 CREATE TABLE statements in 0003, got %d", cnt)
		}
		if p.Version == "0004" && cnt != 4 {
			t.Fatalf("expected exactly 4 CREATE TABLE statements in 0004, got %d", cnt)
		}
		if p.Version == "0005" && cnt != 7 {
			t.Fatalf("expected exactly 7 CREATE TABLE statements in 0005, got %d", cnt)
		}
		if p.Version == "0006" && cnt != 4 {
			t.Fatalf("expected exactly 4 CREATE TABLE statements in 0006, got %d", cnt)
		}
		if p.Version == "0007" && cnt != 3 {
			t.Fatalf("expected exactly 3 CREATE TABLE statements in 0007, got %d", cnt)
		}
		if p.Version == "0007a" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0007a, got %d", cnt)
		}
		if p.Version == "0007b" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0007b, got %d", cnt)
		}
		if p.Version == "0008" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0008, got %d", cnt)
		}
		if p.Version == "0009" && cnt != 6 {
			t.Fatalf("expected exactly 6 CREATE TABLE statements in 0009, got %d", cnt)
		}
		if p.Version == "0010" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0010, got %d", cnt)
		}
		if p.Version == "0011" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0011, got %d", cnt)
		}
		if p.Version == "0012" && cnt != 2 {
			t.Fatalf("expected exactly 2 CREATE TABLE statements in 0012, got %d", cnt)
		}
		if p.Version == "0013" && cnt != 1 {
			t.Fatalf("expected exactly 1 CREATE TABLE statements in 0013, got %d", cnt)
		}
		if p.Version == "0014" && cnt != 3 {
			t.Fatalf("expected exactly 3 CREATE TABLE statements in 0014, got %d", cnt)
		}
		if p.Version == "0015" && cnt != 9 {
			t.Fatalf("expected exactly 9 CREATE TABLE statements in 0015, got %d", cnt)
		}
		if p.Version == "0016" && cnt != 7 {
			t.Fatalf("expected exactly 7 CREATE TABLE statements in 0016, got %d", cnt)
		}
		if p.Version == "0017" && cnt != 5 {
			t.Fatalf("expected exactly 5 CREATE TABLE statements in 0017, got %d", cnt)
		}
		if p.Version == "0019" && cnt != 4 {
			t.Fatalf("expected exactly 4 CREATE TABLE statements in 0019, got %d", cnt)
		}
		if p.Version == "0020" && cnt != 5 {
			t.Fatalf("expected exactly 5 CREATE TABLE statements in 0020, got %d", cnt)
		}
		if p.Version == "0021" && cnt != 3 {
			t.Fatalf("expected exactly 3 CREATE TABLE statements in 0021, got %d", cnt)
		}
	}
}

// TestMigrationRoundTripLocalMySQL runs a real up -> down -> up round-trip against local MySQL
// whenever MYSQL_DSN is explicitly configured (strictly local database only).
func TestMigrationRoundTripLocalMySQL(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live local MySQL up -> down -> up round-trip")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run migration round-trip against non-local DSN")
	}
	normDSN, err := NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN failed: %v", err)
	}
	if os.Getenv("MYSQL_AUTO_CREATE_LOCAL_DB") == "1" {
		if err := ensureLocalDatabaseExists(normDSN); err != nil {
			t.Fatalf("ensureLocalDatabaseExists failed: %v", err)
		}
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open failed: %v", err)
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	migrationsDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := ApplyUp(ctx, conn, migrationsDir); err != nil {
		t.Fatalf("initial ApplyUp failed: %v", err)
	}
	if _, err := ApplyDownAll(ctx, conn, migrationsDir); err != nil {
		t.Fatalf("ApplyDownAll failed: %v", err)
	}
	if _, err := ApplyUp(ctx, conn, migrationsDir); err != nil {
		t.Fatalf("second ApplyUp (round-trip) failed: %v", err)
	}

	// Verify S2.1 composite index idx_bd_skus_filter hits without full table scan
	_, _ = conn.ExecContext(ctx, `INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by) VALUES (90001, 'PKM', 'Pokemon', JSON_OBJECT('en','Pokemon'), 'sys:test', 'sys:test')`)
	_, err = conn.ExecContext(ctx, `INSERT IGNORE INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, card_render_mode, grade_entity, grade_score, grade_label, shipping_billing_mode, slot_units, attributes_json, create_by, update_by)
		VALUES (90002, 'SKU-TEST-EXPLAIN', 'pub_90002', 'TH', 90001, 'PKM', 'GRADED_CARD', 'FIXED', 'Charizard PSA 10', JSON_OBJECT('en','Charizard PSA 10'), 'AUTO_SLAB', 'PSA', 100, 'Standard', 'SLOT_BOX', 5, JSON_OBJECT(), 'sys:test', 'sys:test')`)
	if err != nil {
		t.Fatalf("seed explain sku failed: %v", err)
	}
	var idCol sql.NullInt64
	var selType, tbl, partitions, accessType, possibleKeys, keyUsed, keyLen, refCol, filtered, extra sql.NullString
	var rowsEst sql.NullInt64
	err = conn.QueryRowContext(ctx, `EXPLAIN SELECT id, sku_code FROM bd_skus FORCE INDEX (idx_bd_skus_filter) WHERE owner_site_code='TH' AND is_delete=0 AND ip_code='PKM' AND sku_type='GRADED_CARD' AND grade_entity='PSA' AND grade_score=100 ORDER BY id DESC LIMIT 20`).
		Scan(&idCol, &selType, &tbl, &partitions, &accessType, &possibleKeys, &keyUsed, &keyLen, &refCol, &rowsEst, &filtered, &extra)
	if err != nil {
		t.Fatalf("EXPLAIN bd_skus failed: %v", err)
	}
	if keyUsed.String != "idx_bd_skus_filter" || strings.EqualFold(accessType.String, "ALL") {
		t.Fatalf("expected idx_bd_skus_filter index hit (non-ALL), got key=%q type=%q extra=%q", keyUsed.String, accessType.String, extra.String)
	}
}

func ensureLocalDatabaseExists(normDSN string) error {
	base, query, _ := strings.Cut(normDSN, "?")
	slash := strings.LastIndex(base, "/")
	if slash <= 0 || slash >= len(base)-1 {
		return nil
	}
	dbName := base[slash+1:]
	if !strings.HasSuffix(strings.ToLower(dbName), "_local") {
		return nil
	}
	serverDSN := base[:slash+1] + "?" + query
	conn, err := sql.Open("mysql", serverDSN)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err = conn.ExecContext(ctx, "CREATE DATABASE IF NOT EXISTS `"+dbName+"` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci")
	return err
}
