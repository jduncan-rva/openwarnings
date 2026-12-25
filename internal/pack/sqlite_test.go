package pack

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/distill"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
	_ "modernc.org/sqlite"
)

func TestPackSQLiteAndManifest(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load taxonomy: %v", err)
	}
	outDir := t.TempDir()
	_, err = distill.Run(distill.Options{
		Taxonomy:         idx,
		ContributionsDir: filepath.Join("..", "..", "contributions"),
		OutDir:           outDir,
		Now:              time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("distill: %v", err)
	}

	manifest, err := Run(Options{
		Taxonomy:  idx,
		WorksPath: filepath.Join(outDir, "works.jsonl"),
		OutDir:    outDir,
		Now:       time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("pack: %v", err)
	}
	if manifest.Counts.Works != 1 || manifest.Counts.Domains != 12 {
		t.Fatalf("unexpected manifest counts: %+v", manifest.Counts)
	}

	for _, art := range manifest.Artifacts {
		data, err := os.ReadFile(filepath.Join(outDir, art.Name))
		if err != nil {
			t.Fatalf("missing artifact %s: %v", art.Name, err)
		}
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != art.SHA256 {
			t.Fatalf("sha256 mismatch for %s", art.Name)
		}
	}

	dbPath := filepath.Join(outDir, "openwarnings.sqlite")
	db, err := sql.Open("sqlite", "file:"+dbPath+"?mode=ro")
	if err != nil {
		t.Fatalf("open sqlite read-only: %v", err)
	}
	defer db.Close()

	// Lookup by isbn13.
	var workID string
	if err := db.QueryRow(`SELECT work_id FROM work_identifiers WHERE namespace = 'isbn13' AND value = '9780141439846'`).Scan(&workID); err != nil {
		t.Fatalf("lookup by isbn13: %v", err)
	}
	if workID != "ow:book:ol:OL85892W" {
		t.Fatalf("got workID %q", workID)
	}

	// Lookup by openlibrary_work.
	if err := db.QueryRow(`SELECT work_id FROM work_identifiers WHERE namespace = 'openlibrary_work' AND value = 'OL85892W'`).Scan(&workID); err != nil {
		t.Fatalf("lookup by openlibrary_work: %v", err)
	}

	// Lookup by (media_type, match_key).
	if err := db.QueryRow(`SELECT id FROM works WHERE media_type = 'book' AND match_key = 'dracula::bram stoker'`).Scan(&workID); err != nil {
		t.Fatalf("lookup by match_key: %v", err)
	}

	var warnCount int
	if err := db.QueryRow(`SELECT COUNT(*) FROM work_warnings WHERE work_id = ?`, workID).Scan(&warnCount); err != nil {
		t.Fatalf("count warnings: %v", err)
	}
	if warnCount != 6 {
		t.Fatalf("warnCount = %d, want 6", warnCount)
	}
}
