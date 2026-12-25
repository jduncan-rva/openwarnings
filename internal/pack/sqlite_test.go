package pack

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/distill"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
	_ "modernc.org/sqlite"
)

func stageExampleContribution(t *testing.T) string {
	t.Helper()
	src := filepath.Join("..", "..", "contributions", "books", "example.yaml")
	data, err := os.ReadFile(src)
	if err != nil {
		t.Fatalf("read example contribution: %v", err)
	}
	dir := t.TempDir()
	bookDir := filepath.Join(dir, "books")
	if err := os.MkdirAll(bookDir, 0o755); err != nil {
		t.Fatalf("create temp books dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(bookDir, "example.yaml"), data, 0o644); err != nil {
		t.Fatalf("write temp example contribution: %v", err)
	}
	return dir
}

func TestPackSQLiteAndManifest(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load taxonomy: %v", err)
	}
	outDir := t.TempDir()
	_, err = distill.Run(distill.Options{
		Taxonomy:         idx,
		ContributionsDir: stageExampleContribution(t),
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

	// Without ContributeURL, manifest omits contribute_url and SQLite meta has no row.
	manifestRaw, err := os.ReadFile(filepath.Join(outDir, "manifest.json"))
	if err != nil {
		t.Fatalf("read manifest: %v", err)
	}
	var manifestMap map[string]any
	if err := json.Unmarshal(manifestRaw, &manifestMap); err != nil {
		t.Fatalf("parse manifest: %v", err)
	}
	if _, exists := manifestMap["contribute_url"]; exists {
		t.Fatalf("expected contribute_url to be omitted, got %v", manifestMap["contribute_url"])
	}
	var metaVal string
	err = db.QueryRow(`SELECT value FROM meta WHERE key = 'contribute_url'`).Scan(&metaVal)
	if err != sql.ErrNoRows {
		t.Fatalf("expected sql.ErrNoRows for contribute_url meta, got %v (%q)", err, metaVal)
	}
}

func TestPackContributeURL(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load taxonomy: %v", err)
	}
	outDir := t.TempDir()
	_, err = distill.Run(distill.Options{
		Taxonomy:         idx,
		ContributionsDir: stageExampleContribution(t),
		OutDir:           outDir,
		Now:              time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("distill: %v", err)
	}

	// Valid HTTPS URL trims trailing slash and writes to manifest.json + SQLite meta.
	manifest, err := Run(Options{
		Taxonomy:      idx,
		WorksPath:     filepath.Join(outDir, "works.jsonl"),
		OutDir:        outDir,
		ContributeURL: "  https://contribute.example.org/  ",
		Now:           time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("pack with valid contribute_url: %v", err)
	}
	const wantURL = "https://contribute.example.org"
	if manifest.ContributeURL != wantURL {
		t.Fatalf("manifest.ContributeURL = %q, want %q", manifest.ContributeURL, wantURL)
	}
	manifestRaw, err := os.ReadFile(filepath.Join(outDir, "manifest.json"))
	if err != nil {
		t.Fatalf("read manifest: %v", err)
	}
	var manifestMap map[string]any
	if err := json.Unmarshal(manifestRaw, &manifestMap); err != nil {
		t.Fatalf("parse manifest: %v", err)
	}
	if got := manifestMap["contribute_url"]; got != wantURL {
		t.Fatalf("manifest.json contribute_url = %v, want %q", got, wantURL)
	}

	db, err := sql.Open("sqlite", "file:"+filepath.Join(outDir, "openwarnings.sqlite")+"?mode=ro")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer db.Close()
	var metaVal string
	if err := db.QueryRow(`SELECT value FROM meta WHERE key = 'contribute_url'`).Scan(&metaVal); err != nil {
		t.Fatalf("query contribute_url meta: %v", err)
	}
	if metaVal != wantURL {
		t.Fatalf("meta contribute_url = %q, want %q", metaVal, wantURL)
	}

	// Non-HTTPS and malformed URLs must fail.
	for _, bad := range []string{"http://contribute.example.org", "https://", "not-a-url", "://bad"} {
		if _, err := Run(Options{
			Taxonomy:      idx,
			WorksPath:     filepath.Join(outDir, "works.jsonl"),
			OutDir:        outDir,
			ContributeURL: bad,
			Now:           time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
		}); err == nil {
			t.Fatalf("expected error for invalid contribute_url %q", bad)
		}
	}
}
