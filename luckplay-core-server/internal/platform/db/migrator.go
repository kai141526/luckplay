package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// MigrationPair represents a matched pair of NNNN_name.up.sql and NNNN_name.down.sql files.
type MigrationPair struct {
	Version  string
	Name     string
	UpPath   string
	DownPath string
}

// LoadMigrationPairs scans a directory and verifies every .up.sql has a matching .down.sql file.
func LoadMigrationPairs(dir string) ([]MigrationPair, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("db: read migrations dir %q: %w", dir, err)
	}

	type acc struct {
		name     string
		upPath   string
		downPath string
	}
	byVersion := make(map[string]*acc)

	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		fname := entry.Name()
		var base string
		var isUp, isDown bool
		switch {
		case strings.HasSuffix(fname, ".up.sql"):
			base = strings.TrimSuffix(fname, ".up.sql")
			isUp = true
		case strings.HasSuffix(fname, ".down.sql"):
			base = strings.TrimSuffix(fname, ".down.sql")
			isDown = true
		default:
			continue
		}

		ver, name, ok := strings.Cut(base, "_")
		if !ok || ver == "" || name == "" {
			return nil, fmt.Errorf("db: invalid migration filename %q (expected NNNN_name.{up,down}.sql)", fname)
		}
		item, exists := byVersion[ver]
		if !exists {
			item = &acc{name: name}
			byVersion[ver] = item
		} else if item.name != name {
			return nil, fmt.Errorf("db: mismatched migration pair for version %s (%q vs %q)", ver, item.name, name)
		}
		fullPath := filepath.Join(dir, fname)
		if isUp {
			item.upPath = fullPath
		}
		if isDown {
			item.downPath = fullPath
		}
	}

	versions := make([]string, 0, len(byVersion))
	for v := range byVersion {
		versions = append(versions, v)
	}
	sort.Strings(versions)

	pairs := make([]MigrationPair, 0, len(versions))
	for _, v := range versions {
		item := byVersion[v]
		if item.upPath == "" || item.downPath == "" {
			return nil, fmt.Errorf("db: incomplete migration pair for version %s_%s (both .up.sql and .down.sql required)", v, item.name)
		}
		pairs = append(pairs, MigrationPair{
			Version:  v,
			Name:     item.name,
			UpPath:   item.upPath,
			DownPath: item.downPath,
		})
	}
	return pairs, nil
}

const createSchemaMigrationsSQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
	version VARCHAR(32) NOT NULL PRIMARY KEY,
	name VARCHAR(128) NOT NULL,
	applied_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;`

// SplitSQLStatements splits a migration SQL file on top-level semicolons (ignoring blank/comment-only chunks).
func SplitSQLStatements(sqlText string) []string {
	rawParts := strings.Split(sqlText, ";")
	stmts := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		cleaned := stripCommentLines(part)
		if cleaned != "" {
			stmts = append(stmts, cleaned)
		}
	}
	return stmts
}

func stripCommentLines(chunk string) string {
	lines := strings.Split(chunk, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "--") {
			continue
		}
		kept = append(kept, line)
	}
	return strings.TrimSpace(strings.Join(kept, "\n"))
}

// ApplyUp verifies UTC session, initializes schema_migrations, and runs all unapplied .up.sql migrations in order.
func ApplyUp(ctx context.Context, conn *sql.DB, dir string) (int, error) {
	if err := VerifySessionUTC(ctx, conn); err != nil {
		return 0, err
	}
	if _, err := conn.ExecContext(ctx, createSchemaMigrationsSQL); err != nil {
		return 0, fmt.Errorf("db: init schema_migrations: %w", err)
	}
	pairs, err := LoadMigrationPairs(dir)
	if err != nil {
		return 0, err
	}
	applied := 0
	for _, pair := range pairs {
		var exists int
		err := conn.QueryRowContext(ctx, "SELECT COUNT(1) FROM schema_migrations WHERE version = ?", pair.Version).Scan(&exists)
		if err != nil {
			return applied, fmt.Errorf("db: check migration %s: %w", pair.Version, err)
		}
		if exists > 0 {
			continue
		}
		content, err := os.ReadFile(pair.UpPath)
		if err != nil {
			return applied, fmt.Errorf("db: read %s: %w", pair.UpPath, err)
		}
		for _, stmt := range SplitSQLStatements(string(content)) {
			if _, err := conn.ExecContext(ctx, stmt); err != nil {
				return applied, fmt.Errorf("db: exec up migration %s_%s: %w", pair.Version, pair.Name, err)
			}
		}
		if _, err := conn.ExecContext(ctx, "INSERT INTO schema_migrations (version, name) VALUES (?, ?)", pair.Version, pair.Name); err != nil {
			return applied, fmt.Errorf("db: record migration %s: %w", pair.Version, err)
		}
		applied++
	}
	return applied, nil
}

// ApplyDownAll reverts all applied migrations in reverse order (used in local up -> down -> up round-trip tests).
func ApplyDownAll(ctx context.Context, conn *sql.DB, dir string) (int, error) {
	if err := VerifySessionUTC(ctx, conn); err != nil {
		return 0, err
	}
	pairs, err := LoadMigrationPairs(dir)
	if err != nil {
		return 0, err
	}
	reverted := 0
	for i := len(pairs) - 1; i >= 0; i-- {
		pair := pairs[i]
		var exists int
		err := conn.QueryRowContext(ctx, "SELECT COUNT(1) FROM schema_migrations WHERE version = ?", pair.Version).Scan(&exists)
		if err != nil {
			return reverted, fmt.Errorf("db: check migration %s: %w", pair.Version, err)
		}
		if exists == 0 {
			continue
		}
		content, err := os.ReadFile(pair.DownPath)
		if err != nil {
			return reverted, fmt.Errorf("db: read %s: %w", pair.DownPath, err)
		}
		for _, stmt := range SplitSQLStatements(string(content)) {
			if _, err := conn.ExecContext(ctx, stmt); err != nil {
				return reverted, fmt.Errorf("db: exec down migration %s_%s: %w", pair.Version, pair.Name, err)
			}
		}
		if _, err := conn.ExecContext(ctx, "DELETE FROM schema_migrations WHERE version = ?", pair.Version); err != nil {
			return reverted, fmt.Errorf("db: delete migration record %s: %w", pair.Version, err)
		}
		reverted++
	}
	return reverted, nil
}

