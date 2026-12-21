package db

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNormalizeMySQLUTCDSN(t *testing.T) {
	dsn, err := NormalizeMySQLUTCDSN("luckplay:pass@tcp(127.0.0.1:3306)/luckplay_local?loc=Local&time_zone=%27%2B08%3A00%27")
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN failed: %v", err)
	}
	for _, want := range []string{"parseTime=true", "loc=UTC", "time_zone=%27%2B00%3A00%27", "charset=utf8mb4"} {
		if !strings.Contains(dsn, want) {
			t.Fatalf("expected DSN %q to contain %q", dsn, want)
		}
	}
}

func TestLoadMigrationPairsAndValidation(t *testing.T) {
	tmpDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(tmpDir, "0001_init.up.sql"), []byte("-- comment\nSELECT 1;"), 0o644)
	_ = os.WriteFile(filepath.Join(tmpDir, "0001_init.down.sql"), []byte("SELECT 1;"), 0o644)
	_ = os.WriteFile(filepath.Join(tmpDir, "0002_next.up.sql"), []byte("SELECT 2;"), 0o644)
	_ = os.WriteFile(filepath.Join(tmpDir, "0002_next.down.sql"), []byte("SELECT 2;"), 0o644)

	pairs, err := LoadMigrationPairs(tmpDir)
	if err != nil {
		t.Fatalf("LoadMigrationPairs failed: %v", err)
	}
	if len(pairs) != 2 || pairs[0].Version != "0001" || pairs[1].Version != "0002" {
		t.Fatalf("unexpected pairs: %+v", pairs)
	}

	// Incomplete pair must error
	badDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(badDir, "0001_only_up.up.sql"), []byte("SELECT 1;"), 0o644)
	if _, err := LoadMigrationPairs(badDir); err == nil {
		t.Fatalf("expected error for missing .down.sql pair")
	}
}
