package openlibrary

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/btw"
)

func writeGzipLines(t *testing.T, path string, lines []string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	for _, l := range lines {
		if _, err := gz.Write([]byte(l + "\n")); err != nil {
			t.Fatal(err)
		}
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestNormalizeISBN(t *testing.T) {
	t.Parallel()
	i10, i13, ok := NormalizeISBN("0-14-143984-X")
	if !ok || i10 != "014143984X" || i13 != "9780141439846" {
		t.Fatalf("got (%q, %q, %v)", i10, i13, ok)
	}
	if _, _, ok := NormalizeISBN("9780141439840"); ok {
		t.Fatal("expected invalid checksum to be rejected")
	}
}

func TestResolveStreamingEndToEnd(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	btwPages := filepath.Join(root, "btw", "pages")
	olOut := filepath.Join(root, "ol")
	if err := os.MkdirAll(btwPages, 0o755); err != nil {
		t.Fatal(err)
	}

	cp := btw.CachedPage{
		PageID:          1,
		Title:           "Dracula by Bram Stoker",
		SourceRev:       "10",
		SourceUpdatedAt: "2026-12-01T00:00:00Z",
		IngestedAt:      "2026-12-24T00:00:00Z",
		Wikitext:        "{{InfoBox\n| title = Dracula\n| author = Bram Stoker\n| published = 1897\n}}\n==Trigger Warnings==\n*Violence",
	}
	b, _ := json.Marshal(cp)
	if err := os.WriteFile(filepath.Join(btwPages, "1.json"), b, 0o644); err != nil {
		t.Fatal(err)
	}

	cp2 := btw.CachedPage{
		PageID:          2,
		Title:           "Test Alias Book by Pen Name",
		SourceRev:       "11",
		SourceUpdatedAt: "2026-12-01T00:00:00Z",
		IngestedAt:      "2026-12-24T00:00:00Z",
		Wikitext:        "{{InfoBox\n| title = Test Alias Book\n| author = Pen Name\n| published = 2020\n}}\n==Trigger Warnings==\n*Violence",
	}
	b2, _ := json.Marshal(cp2)
	if err := os.WriteFile(filepath.Join(btwPages, "2.json"), b2, 0o644); err != nil {
		t.Fatal(err)
	}

	authorsGZ := filepath.Join(root, "ol_dump_authors_2026-11-30.txt.gz")
	worksGZ := filepath.Join(root, "ol_dump_works_2026-11-30.txt.gz")
	editionsGZ := filepath.Join(root, "ol_dump_editions_2026-11-30.txt.gz")

	writeGzipLines(t, authorsGZ, []string{
		`/type/author	/authors/OL100A	1	2020-01-01	{"name":"Stoker, Bram"}`,
		`/type/author	/authors/OL200A	1	2020-01-01	{"name":"Real Author","alternate_names":["Pen Name"]}`,
		`/type/author	/authors/OL999A	1	2020-01-01	{"name":"Unrelated Person"}`,
	})
	writeGzipLines(t, worksGZ, []string{
		// Wrong year Dracula (should lose to 1897 Dracula with cover)
		`/type/work	/works/OL1W	5	2020-01-01	{"title":"Dracula","first_publish_date":"1999","authors":[{"author":{"key":"/authors/OL100A"}}]}`,
		`/type/work	/works/OL85892W	2	2020-01-01	{"title":"Dracula","first_publish_date":"1897","covers":[123],"authors":[{"author":{"key":"/authors/OL100A"}}]}`,
		`/type/work	/works/OL777W	1	2020-01-01	{"title":"Test Alias Book","first_publish_date":"2020","authors":[{"author":{"key":"/authors/OL200A"}}]}`,
		`/type/work	/works/OL888W	1	2020-01-01	{"title":"Ignored","authors":[{"author":{"key":"/authors/OL999A"}}]}`,
	})
	writeGzipLines(t, editionsGZ, []string{
		`/type/edition	/books/OL1M	1	2020-01-01	{"works":[{"key":"/works/OL85892W"}],"isbn_10":["0-14-143984-X"],"isbn_13":["9780141439840"],"identifiers":{"wikidata":["Q41542","invalid"]}}`,
		`/type/edition	/books/OL2M	1	2020-01-01	{"works":[{"key":"/works/OL777W"}],"isbn_13":["9780593158265"]}`,
	})

	res, err := Resolve(context.Background(), ResolveOptions{
		BTWCacheDir:    filepath.Join(root, "btw"),
		OutDir:         olOut,
		AuthorsSource:  authorsGZ,
		WorksSource:    worksGZ,
		EditionsSource: editionsGZ,
		Now:            time.Date(2026, 12, 24, 21, 30, 0, 0, time.UTC),
	})
	if err != nil {
		t.Fatalf("Resolve failed: %v", err)
	}
	if res.MatchedAuthors != 2 || res.MatchedWorks != 2 || res.WorksWithISBN != 2 || res.DumpDate != "2026-11-30" {
		t.Fatalf("unexpected result: %+v", res)
	}

	matches, err := LoadMatches(olOut)
	if err != nil {
		t.Fatal(err)
	}
	drac := matches["dracula::bram stoker"]
	if drac.OpenLibraryWork != "OL85892W" {
		t.Fatalf("expected OL85892W (year match), got %q", drac.OpenLibraryWork)
	}
	if !slices.Equal(drac.ISBN13, []string{"9780141439846"}) {
		t.Fatalf("expected ISBN-10 converted to 9780141439846 and bad ISBN-13 rejected, got %v", drac.ISBN13)
	}
	if !slices.Equal(drac.Wikidata, []string{"Q41542"}) {
		t.Fatalf("expected wikidata [Q41542], got %v", drac.Wikidata)
	}

	// Re-run with Force=false to verify checkpoint resume works cleanly.
	res2, err := Resolve(context.Background(), ResolveOptions{
		BTWCacheDir:    filepath.Join(root, "btw"),
		OutDir:         olOut,
		AuthorsSource:  "nonexistent-should-not-open",
		WorksSource:    "nonexistent-should-not-open",
		EditionsSource: editionsGZ,
	})
	if err != nil {
		t.Fatalf("checkpoint resume failed: %v", err)
	}
	if res2.MatchedWorks != 2 {
		t.Fatalf("unexpected resume result: %+v", res2)
	}
}
