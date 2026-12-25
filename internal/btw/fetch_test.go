package btw

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFetchPaginationResumeAndIncremental(t *testing.T) {
	t.Parallel()

	var fetchCalls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("User-Agent"), "openwarnings") {
			t.Errorf("missing descriptive User-Agent: %q", r.Header.Get("User-Agent"))
		}
		q := r.URL.Query()
		switch {
		case q.Get("list") == "categorymembers":
			if q.Get("cmcontinue") == "" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"continue": map[string]any{"cmcontinue": "page2"},
					"query": map[string]any{
						"categorymembers": []map[string]any{
							{"pageid": 101},
						},
					},
				})
			} else {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"query": map[string]any{
						"categorymembers": []map[string]any{
							{"pageid": 102},
							{"pageid": 103},
						},
					},
				})
			}
		case q.Get("list") == "recentchanges":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"query": map[string]any{
					"recentchanges": []map[string]any{
						{"pageid": 101},
						{"pageid": 999}, // spam page not in Category:Books
					},
				},
			})
		case q.Get("pageids") != "":
			fetchCalls++
			ids := strings.Split(q.Get("pageids"), "|")
			pages := map[string]any{}
			for _, id := range ids {
				switch id {
				case "101":
					pages[id] = map[string]any{
						"pageid":     101,
						"title":      "Book One by Author One",
						"categories": []map[string]any{{"title": "Category:Books"}},
						"revisions": []map[string]any{{
							"revid":     10,
							"timestamp": "2026-12-01T00:00:00Z",
							"slots":     map[string]any{"main": map[string]any{"*": "{{InfoBox\n| title = Book One\n| author = Author One\n}}\n==Trigger Warnings==\n*Violence"}},
						}},
					}
				case "102":
					pages[id] = map[string]any{
						"pageid":     102,
						"title":      "Book Two by Author Two",
						"categories": []map[string]any{{"title": "Category:Books"}},
						"revisions": []map[string]any{{
							"revid":     20,
							"timestamp": "2026-12-02T00:00:00Z",
							"slots":     map[string]any{"main": map[string]any{"*": "{{InfoBox\n| title = Book Two\n| author = Author Two\n}}\n==Trigger Warnings==\n*Self-harm"}},
						}},
					}
				case "103":
					pages[id] = map[string]any{
						"pageid":     103,
						"title":      "Spam Page",
						"categories": []map[string]any{{"title": "Category:Books"}},
						"revisions": []map[string]any{{
							"revid":     30,
							"timestamp": "2026-12-02T00:00:00Z",
							"slots":     map[string]any{"main": map[string]any{"*": "Buy cheap SEO services!"}},
						}},
					}
				case "999":
					pages[id] = map[string]any{
						"pageid":     999,
						"title":      "Local Moving Services",
						"categories": []map[string]any{},
						"revisions": []map[string]any{{
							"revid":     99,
							"timestamp": "2026-12-20T00:00:00Z",
							"slots":     map[string]any{"main": map[string]any{"*": "{{InfoBox\n| title = Fake\n| author = Spammer\n}}"}},
						}},
					}
				}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"query": map[string]any{"pages": pages}})
		default:
			http.Error(w, "unexpected query", http.StatusBadRequest)
		}
	}))
	t.Cleanup(srv.Close)

	cacheDir := t.TempDir()
	res, err := Fetch(context.Background(), FetchOptions{
		APIURL:     srv.URL,
		CacheDir:   cacheDir,
		HTTPClient: srv.Client(),
		AllowFast:  true,
	})
	if err != nil {
		t.Fatalf("full fetch: %v", err)
	}
	if res.Listed != 3 || res.Fetched != 3 || res.ParsedOK != 2 || res.Rejected != 1 {
		t.Fatalf("unexpected full fetch result: %+v", res)
	}

	// Resume without --force skips 101 and 102, only retries uncached 103.
	res2, err := Fetch(context.Background(), FetchOptions{
		APIURL:     srv.URL,
		CacheDir:   cacheDir,
		HTTPClient: srv.Client(),
		AllowFast:  true,
	})
	if err != nil {
		t.Fatalf("resume fetch: %v", err)
	}
	if res2.Skipped != 2 || res2.Fetched != 1 {
		t.Fatalf("unexpected resume result: %+v", res2)
	}

	// Incremental sync fetches 101 (in Category:Books) and rejects 999 (not in Category:Books).
	res3, err := Fetch(context.Background(), FetchOptions{
		APIURL:      srv.URL,
		CacheDir:    cacheDir,
		Incremental: true,
		HTTPClient:  srv.Client(),
		AllowFast:   true,
	})
	if err != nil {
		t.Fatalf("incremental fetch: %v", err)
	}
	if res3.Listed != 2 || res3.ParsedOK != 1 || res3.Rejected != 1 {
		t.Fatalf("unexpected incremental result: %+v", res3)
	}
	if _, err := os.Stat(filepath.Join(cacheDir, "pages", "999.json")); !os.IsNotExist(err) {
		t.Fatal("spam page 999 should not have been written to cache")
	}
	if fetchCalls != 3 {
		t.Fatalf("expected 3 batch page fetch calls, got %d", fetchCalls)
	}
}
