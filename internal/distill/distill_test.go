package distill

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/btw"
	"github.com/jduncan-rva/openwarnings/internal/model"
	"github.com/jduncan-rva/openwarnings/internal/openlibrary"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
)

func TestDistillMergeAndUnmappedReport(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load taxonomy: %v", err)
	}

	root := t.TempDir()
	contribDir := filepath.Join(root, "contributions", "books")
	btwPages := filepath.Join(root, "btw", "pages")
	outDir := filepath.Join(root, "dist")
	if err := os.MkdirAll(contribDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(btwPages, 0o755); err != nil {
		t.Fatal(err)
	}

	contribYAML := `media_type: book
title: Dracula
creators:
  - name: Bram Stoker
    role: author
release_year: 1897
identifiers:
  openlibrary_work: [OL85892W]
  isbn13: ["9780141439846"]
warnings:
  - id: violence.blood-gore
    severity: moderate
    updated_at: "2026-12-01T00:00:00Z"
`
	if err := os.WriteFile(filepath.Join(contribDir, "dracula.yaml"), []byte(contribYAML), 0o644); err != nil {
		t.Fatal(err)
	}

	safeYAML := `media_type: book
title: Calm Essay
creators:
  - name: Test Author
    role: author
verified_none: true
`
	if err := os.WriteFile(filepath.Join(contribDir, "calm.yaml"), []byte(safeYAML), 0o644); err != nil {
		t.Fatal(err)
	}

	btwRec := btw.RawRecord{
		PageID:          292,
		Title:           "Dracula",
		Authors:         []string{"Bram Stoker"},
		ReleaseYear:     1897,
		SourceURL:       "https://www.booktriggerwarnings.com/Dracula_by_Bram_Stoker",
		SourceRev:       "77371",
		SourceUpdatedAt: "2026-12-18T18:24:14Z",
		IngestedAt:      "2026-12-24T20:00:00Z",
		Warnings: []btw.RawWarning{
			{Label: "gore", Severity: model.SeverityGraphic},
			{Label: "totally obscure custom trigger", Severity: model.SeverityUnknown},
		},
	}
	recBytes, _ := json.Marshal(btwRec)
	if err := os.WriteFile(filepath.Join(btwPages, "292.json"), recBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := Run(Options{
		Taxonomy:         idx,
		BTWCacheDir:      filepath.Join(root, "btw"),
		ContributionsDir: filepath.Join(root, "contributions"),
		OutDir:           outDir,
		Now:              time.Date(2026, 12, 24, 21, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if res.Works != 2 || res.VerifiedNone != 1 || res.UnmappedTerms != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}

	f, err := os.Open(filepath.Join(outDir, "works.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	works := map[string]model.Work{}
	for scanner.Scan() {
		var w model.Work
		if err := json.Unmarshal(scanner.Bytes(), &w); err != nil {
			t.Fatal(err)
		}
		works[w.Title] = w
	}

	dracula := works["Dracula"]
	if dracula.ID != "ow:book:ol:OL85892W" {
		t.Fatalf("Dracula ID = %q, want ow:book:ol:OL85892W", dracula.ID)
	}
	if len(dracula.Warnings) != 1 || dracula.Warnings[0].ID != "violence.blood-gore" {
		t.Fatalf("unexpected Dracula warnings: %+v", dracula.Warnings)
	}
	if dracula.Warnings[0].Severity != model.SeverityGraphic {
		t.Fatalf("expected rolled-up graphic severity, got %q", dracula.Warnings[0].Severity)
	}
	if len(dracula.Warnings[0].Sources) != 2 {
		t.Fatalf("expected 2 merged sources, got %+v", dracula.Warnings[0].Sources)
	}
	if dracula.Warnings[0].LastUpdatedAt != "2026-12-18T18:24:14Z" {
		t.Fatalf("unexpected LastUpdatedAt: %q", dracula.Warnings[0].LastUpdatedAt)
	}

	calm := works["Calm Essay"]
	if calm.WarningStatus != model.StatusVerifiedNone {
		t.Fatalf("Calm Essay status = %q, want verified_none", calm.WarningStatus)
	}
}

func TestSlashComboFallback(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load taxonomy: %v", err)
	}

	got := resolveWarningWithSlashFallback(idx, "Murder/Death")
	if len(got) != 2 || got[0].ID != "violence.murder" || got[1].ID != "death-grief.death" {
		t.Fatalf("Murder/Death = %+v, want [violence.murder death-grief.death]", got)
	}

	got2 := resolveWarningWithSlashFallback(idx, "Homophobia/Lesbiphobia")
	if len(got2) != 1 || got2[0].ID != "discrimination.homophobia" {
		t.Fatalf("Homophobia/Lesbiphobia = %+v, want [discrimination.homophobia]", got2)
	}

	if got3 := resolveWarningWithSlashFallback(idx, "foo/bar"); len(got3) != 0 {
		t.Fatalf("foo/bar = %+v, want empty", got3)
	}
}

func TestDistillWithOpenLibraryMatches(t *testing.T) {
	t.Parallel()
	idx, err := taxonomy.Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	btwPages := filepath.Join(root, "btw", "pages")
	olDir := filepath.Join(root, "ol")
	outDir := filepath.Join(root, "dist")
	if err := os.MkdirAll(btwPages, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(olDir, 0o755); err != nil {
		t.Fatal(err)
	}

	cp := btw.CachedPage{
		PageID:          18122,
		Title:           "'Salem's Lot by Stephen King",
		SourceRev:       "501",
		SourceUpdatedAt: "2026-01-01T00:00:00Z",
		IngestedAt:      "2026-12-24T00:00:00Z",
		Wikitext:        "{{InfoBox\n| title = 'Salem's Lot\n| author = Stephen King\n| published = 1975\n}}\n==Trigger Warnings==\n*Violence",
	}
	cb, _ := json.Marshal(cp)
	if err := os.WriteFile(filepath.Join(btwPages, "18122.json"), cb, 0o644); err != nil {
		t.Fatal(err)
	}

	matches := map[string]openlibrary.MatchRecord{
		"salem s lot::stephen king": {
			OpenLibraryWork: "OL81629W",
			ISBN13:          []string{"9780307743671"},
			Wikidata:        []string{"Q470580"},
			DumpDate:        "2026-11-30",
			ResolvedAt:      "2026-12-24T22:00:00Z",
		},
	}
	mb, _ := json.Marshal(matches)
	if err := os.WriteFile(filepath.Join(olDir, "matches.json"), mb, 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := Run(Options{
		Taxonomy:    idx,
		BTWCacheDir: filepath.Join(root, "btw"),
		OLCacheDir:  olDir,
		OutDir:      outDir,
		Now:         time.Date(2026, 12, 24, 22, 0, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if res.Works != 1 {
		t.Fatalf("got %d works, want 1", res.Works)
	}
	data, err := os.ReadFile(filepath.Join(outDir, "works.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	var w model.Work
	if err := json.Unmarshal(data, &w); err != nil {
		t.Fatal(err)
	}
	if w.ID != "ow:book:ol:OL81629W" {
		t.Fatalf("got ID %q, want ow:book:ol:OL81629W", w.ID)
	}
	if _, ok := w.Sources[openlibrary.SourceID]; !ok {
		t.Fatalf("missing openlibrary in sources: %+v", w.Sources)
	}
	if len(w.Identifiers["isbn13"]) != 1 || w.Identifiers["isbn13"][0] != "9780307743671" {
		t.Fatalf("unexpected isbn13: %+v", w.Identifiers)
	}
	if len(w.Identifiers["wikidata"]) != 1 || w.Identifiers["wikidata"][0] != "Q470580" {
		t.Fatalf("unexpected wikidata: %+v", w.Identifiers)
	}
}
