package btw

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultAPIURL    = "https://www.booktriggerwarnings.com/api.php"
	DefaultUserAgent = "openwarnings-fetcher/0.1 (+https://github.com/jduncan-rva/openwarnings)"
	DefaultDelay     = 3500 * time.Millisecond
	MinDelay         = 1000 * time.Millisecond
	BatchSize        = 25
)

type FetchOptions struct {
	APIURL      string
	UserAgent   string
	CacheDir    string
	Delay       time.Duration
	Limit       int
	Incremental bool
	Force       bool
	HTTPClient  *http.Client
	AllowFast   bool // test-only override to bypass MinDelay floor
}

type FetchState struct {
	LastSyncAt string `json:"last_sync_at"`
}

type FetchResult struct {
	Listed    int
	Fetched   int
	Skipped   int
	ParsedOK  int
	Rejected  int
	CachePath string
}

type Client struct {
	apiURL     string
	userAgent  string
	delay      time.Duration
	httpClient *http.Client
	lastReq    time.Time
}

func NewClient(opts FetchOptions) *Client {
	apiURL := strings.TrimSpace(opts.APIURL)
	if apiURL == "" {
		apiURL = DefaultAPIURL
	}
	ua := strings.TrimSpace(opts.UserAgent)
	if ua == "" {
		ua = DefaultUserAgent
	}
	delay := opts.Delay
	if !opts.AllowFast {
		if delay == 0 {
			delay = DefaultDelay
		}
		if delay < MinDelay {
			delay = MinDelay
		}
	}
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 60 * time.Second}
	}
	return &Client{
		apiURL:     apiURL,
		userAgent:  ua,
		delay:      delay,
		httpClient: hc,
	}
}

func (c *Client) getJSON(ctx context.Context, params url.Values, out any) error {
	params.Set("format", "json")
	u := c.apiURL + "?" + params.Encode()
	backoffs := []time.Duration{5 * time.Second, 15 * time.Second, 30 * time.Second}
	var lastErr error

	for attempt := 0; attempt <= len(backoffs); attempt++ {
		if c.delay > 0 && !c.lastReq.IsZero() {
			wait := time.Until(c.lastReq.Add(c.delay))
			if wait > 0 {
				timer := time.NewTimer(wait)
				select {
				case <-ctx.Done():
					timer.Stop()
					return ctx.Err()
				case <-timer.C:
				}
			}
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return err
		}
		req.Header.Set("User-Agent", c.userAgent)
		req.Header.Set("Accept", "application/json")

		resp, err := c.httpClient.Do(req)
		c.lastReq = time.Now()
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			lastErr = fmt.Errorf("request %s: %w", u, err)
			if attempt < len(backoffs) {
				wait := backoffs[attempt]
				fmt.Fprintf(os.Stderr, "[btw] transient error (attempt %d/%d), retrying in %s: %v\n", attempt+1, len(backoffs)+1, wait, err)
				if err := sleepCtx(ctx, wait); err != nil {
					return err
				}
				continue
			}
			return lastErr
		}

		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"))
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			resp.Body.Close()
			lastErr = fmt.Errorf("request %s: HTTP %d", u, resp.StatusCode)
			if attempt < len(backoffs) {
				wait := backoffs[attempt]
				if retryAfter > wait {
					wait = retryAfter
				}
				fmt.Fprintf(os.Stderr, "[btw] HTTP %d (attempt %d/%d), retrying in %s\n", resp.StatusCode, attempt+1, len(backoffs)+1, wait)
				if err := sleepCtx(ctx, wait); err != nil {
					return err
				}
				continue
			}
			return lastErr
		}

		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			return fmt.Errorf("request %s: HTTP %d", u, resp.StatusCode)
		}

		body, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
		resp.Body.Close()
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			lastErr = fmt.Errorf("read response %s: %w", u, err)
			if attempt < len(backoffs) {
				wait := backoffs[attempt]
				fmt.Fprintf(os.Stderr, "[btw] read error (attempt %d/%d), retrying in %s: %v\n", attempt+1, len(backoffs)+1, wait, err)
				if err := sleepCtx(ctx, wait); err != nil {
					return err
				}
				continue
			}
			return lastErr
		}
		if err := json.Unmarshal(body, out); err != nil {
			return fmt.Errorf("decode response %s: %w", u, err)
		}
		return nil
	}
	return lastErr
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func parseRetryAfter(val string) time.Duration {
	val = strings.TrimSpace(val)
	if val == "" {
		return 0
	}
	if secs, err := strconv.Atoi(val); err == nil && secs > 0 {
		if secs > 300 {
			secs = 300
		}
		return time.Duration(secs) * time.Second
	}
	return 0
}

// CachedPage stores the raw MediaWiki snapshot for a validated BookTriggerWarnings
// page in the local cache so parser and taxonomy iterations require zero re-fetches.
type CachedPage struct {
	PageID          int    `json:"page_id"`
	Title           string `json:"title"`
	SourceRev       string `json:"source_rev"`
	SourceUpdatedAt string `json:"source_updated_at"`
	IngestedAt      string `json:"ingested_at"`
	Wikitext        string `json:"wikitext"`
}

// Fetch downloads BookTriggerWarnings pages strictly from Category:Books (or
// recentchanges verified against Category:Books when Incremental=true), writing
// distilled JSON records to <CacheDir>/pages/<pageid>.json.
func Fetch(ctx context.Context, opts FetchOptions) (FetchResult, error) {
	if strings.TrimSpace(opts.CacheDir) == "" {
		opts.CacheDir = filepath.Join(".cache", "btw")
	}
	pagesDir := filepath.Join(opts.CacheDir, "pages")
	if err := os.MkdirAll(pagesDir, 0o755); err != nil {
		return FetchResult{}, fmt.Errorf("create cache dir %s: %w", pagesDir, err)
	}
	statePath := filepath.Join(opts.CacheDir, "state.json")
	client := NewClient(opts)

	var pageIDs []int
	var err error
	if opts.Incremental {
		state, loadErr := loadState(statePath)
		if loadErr != nil {
			return FetchResult{}, loadErr
		}
		if state.LastSyncAt == "" {
			return FetchResult{}, fmt.Errorf("incremental sync requires prior snapshot state in %s", statePath)
		}
		pageIDs, err = client.listRecentChangedBooks(ctx, state.LastSyncAt)
	} else {
		pageIDs, err = client.listCategoryBooks(ctx, opts.Limit, pagesDir, opts.Force)
	}
	if err != nil {
		return FetchResult{}, err
	}

	res := FetchResult{Listed: len(pageIDs), CachePath: opts.CacheDir}
	var toFetch []int
	for _, id := range pageIDs {
		target := filepath.Join(pagesDir, fmt.Sprintf("%d.json", id))
		if !opts.Force && !opts.Incremental {
			if _, statErr := os.Stat(target); statErr == nil {
				res.Skipped++
				continue
			}
		}
		toFetch = append(toFetch, id)
		if opts.Limit > 0 && len(toFetch) >= opts.Limit {
			break
		}
	}

	fmt.Fprintf(os.Stderr, "[btw] listed %d pages (to_fetch=%d skipped=%d)\n", res.Listed, len(toFetch), res.Skipped)

	totalBatches := (len(toFetch) + BatchSize - 1) / BatchSize
	now := time.Now().UTC().Format(time.RFC3339)
	for i := 0; i < len(toFetch); i += BatchSize {
		batchNum := i/BatchSize + 1
		end := min(i+BatchSize, len(toFetch))
		batch := toFetch[i:end]
		pages, err := client.fetchPages(ctx, batch, opts.Incremental)
		if err != nil {
			return res, err
		}
		for _, p := range pages {
			res.Fetched++
			if opts.Incremental && !p.inCategoryBooks {
				res.Rejected++
				continue
			}
			if _, ok := ParseWikitext(p.pageID, p.title, strconv.Itoa(p.revID), p.timestamp, now, p.content); !ok {
				res.Rejected++
				continue
			}
			res.ParsedOK++
			cached := CachedPage{
				PageID:          p.pageID,
				Title:           p.title,
				SourceRev:       strconv.Itoa(p.revID),
				SourceUpdatedAt: p.timestamp,
				IngestedAt:      now,
				Wikitext:        p.content,
			}
			data, err := json.MarshalIndent(cached, "", "  ")
			if err != nil {
				return res, fmt.Errorf("marshal page %d: %w", p.pageID, err)
			}
			target := filepath.Join(pagesDir, fmt.Sprintf("%d.json", p.pageID))
			if err := os.WriteFile(target, append(data, '\n'), 0o644); err != nil {
				return res, fmt.Errorf("write page %s: %w", target, err)
			}
		}
		if batchNum%10 == 0 || batchNum == totalBatches {
			fmt.Fprintf(os.Stderr, "[btw] batch %d/%d: fetched=%d parsed=%d rejected=%d\n", batchNum, totalBatches, res.Fetched, res.ParsedOK, res.Rejected)
		}
	}

	// Only advance last_sync_at on a complete (non-limited) run.
	if opts.Limit == 0 {
		if err := saveState(statePath, FetchState{LastSyncAt: now}); err != nil {
			return res, err
		}
	}
	return res, nil
}

func (c *Client) listCategoryBooks(ctx context.Context, limit int, pagesDir string, force bool) ([]int, error) {
	seen := make(map[int]bool)
	var ids []int
	fetchable := 0
	cont := ""
	for {
		params := url.Values{
			"action":      {"query"},
			"list":        {"categorymembers"},
			"cmtitle":     {"Category:Books"},
			"cmnamespace": {"0"},
			"cmlimit":     {"500"},
		}
		if cont != "" {
			params.Set("cmcontinue", cont)
		}
		var payload struct {
			Continue struct {
				CMContinue string `json:"cmcontinue"`
			} `json:"continue"`
			Query struct {
				CategoryMembers []struct {
					PageID int `json:"pageid"`
				} `json:"categorymembers"`
			} `json:"query"`
		}
		if err := c.getJSON(ctx, params, &payload); err != nil {
			return nil, err
		}
		for _, m := range payload.Query.CategoryMembers {
			if m.PageID > 0 && !seen[m.PageID] {
				seen[m.PageID] = true
				ids = append(ids, m.PageID)
				if force {
					fetchable++
				} else {
					target := filepath.Join(pagesDir, fmt.Sprintf("%d.json", m.PageID))
					if _, statErr := os.Stat(target); statErr != nil {
						fetchable++
					}
				}
				if limit > 0 && fetchable >= limit {
					sort.Ints(ids)
					return ids, nil
				}
			}
		}
		if payload.Continue.CMContinue == "" {
			break
		}
		cont = payload.Continue.CMContinue
	}
	sort.Ints(ids)
	return ids, nil
}

func (c *Client) listRecentChangedBooks(ctx context.Context, since string) ([]int, error) {
	seen := make(map[int]bool)
	var ids []int
	cont := ""
	for {
		params := url.Values{
			"action":      {"query"},
			"list":        {"recentchanges"},
			"rcnamespace": {"0"},
			"rctype":      {"edit|new"},
			"rcend":       {since},
			"rclimit":     {"500"},
		}
		if cont != "" {
			params.Set("rccontinue", cont)
		}
		var payload struct {
			Continue struct {
				RCContinue string `json:"rccontinue"`
			} `json:"continue"`
			Query struct {
				RecentChanges []struct {
					PageID int `json:"pageid"`
				} `json:"recentchanges"`
			} `json:"query"`
		}
		if err := c.getJSON(ctx, params, &payload); err != nil {
			return nil, err
		}
		for _, rc := range payload.Query.RecentChanges {
			if rc.PageID > 0 && !seen[rc.PageID] {
				seen[rc.PageID] = true
				ids = append(ids, rc.PageID)
			}
		}
		if payload.Continue.RCContinue == "" {
			break
		}
		cont = payload.Continue.RCContinue
	}
	sort.Ints(ids)
	return ids, nil
}

type fetchedPage struct {
	pageID          int
	title           string
	revID           int
	timestamp       string
	content         string
	inCategoryBooks bool
}

func (c *Client) fetchPages(ctx context.Context, batch []int, checkCategories bool) ([]fetchedPage, error) {
	idStrs := make([]string, len(batch))
	for i, id := range batch {
		idStrs[i] = strconv.Itoa(id)
	}
	prop := "revisions"
	if checkCategories {
		prop = "revisions|categories"
	}
	params := url.Values{
		"action":  {"query"},
		"pageids": {strings.Join(idStrs, "|")},
		"prop":    {prop},
		"rvprop":  {"ids|timestamp|content"},
		"rvslots": {"main"},
	}
	if checkCategories {
		params.Set("clcategories", "Category:Books")
		params.Set("cllimit", "500")
	}
	var payload struct {
		Query struct {
			Pages map[string]struct {
				PageID    int    `json:"pageid"`
				Title     string `json:"title"`
				Missing   any    `json:"missing"`
				Revisions []struct {
					RevID     int    `json:"revid"`
					Timestamp string `json:"timestamp"`
					Slots     struct {
						Main struct {
							Content string `json:"*"`
						} `json:"main"`
					} `json:"slots"`
				} `json:"revisions"`
				Categories []struct {
					Title string `json:"title"`
				} `json:"categories"`
			} `json:"pages"`
		} `json:"query"`
	}
	if err := c.getJSON(ctx, params, &payload); err != nil {
		return nil, err
	}

	out := make([]fetchedPage, 0, len(payload.Query.Pages))
	for _, p := range payload.Query.Pages {
		if p.PageID <= 0 || len(p.Revisions) == 0 {
			continue
		}
		inBooks := !checkCategories
		for _, cat := range p.Categories {
			if strings.EqualFold(cat.Title, "Category:Books") {
				inBooks = true
				break
			}
		}
		rev := p.Revisions[0]
		out = append(out, fetchedPage{
			pageID:          p.PageID,
			title:           p.Title,
			revID:           rev.RevID,
			timestamp:       rev.Timestamp,
			content:         rev.Slots.Main.Content,
			inCategoryBooks: inBooks,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].pageID < out[j].pageID })
	return out, nil
}

func loadState(path string) (FetchState, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return FetchState{}, fmt.Errorf("read fetch state %s: %w", path, err)
	}
	var s FetchState
	if err := json.Unmarshal(data, &s); err != nil {
		return FetchState{}, fmt.Errorf("parse fetch state %s: %w", path, err)
	}
	return s, nil
}

func saveState(path string, s FetchState) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}

// LoadCachedRecords reads cached BTW snapshots from <cacheDir>/pages.
// Raw CachedPage entries (with wikitext) are parsed on load; legacy pre-parsed
// RawRecord entries remain supported for backward compatibility and tests.
func LoadCachedRecords(cacheDir string) ([]RawRecord, error) {
	pagesDir := filepath.Join(cacheDir, "pages")
	entries, err := os.ReadDir(pagesDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read btw cache %s: %w", pagesDir, err)
	}
	var recs []RawRecord
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(pagesDir, entry.Name()))
		if err != nil {
			return nil, fmt.Errorf("read btw record %s: %w", entry.Name(), err)
		}
		var cp CachedPage
		if err := json.Unmarshal(data, &cp); err == nil && cp.Wikitext != "" {
			if r, ok := ParseWikitext(cp.PageID, cp.Title, cp.SourceRev, cp.SourceUpdatedAt, cp.IngestedAt, cp.Wikitext); ok {
				recs = append(recs, r)
			}
			continue
		}
		var r RawRecord
		if err := json.Unmarshal(data, &r); err != nil {
			return nil, fmt.Errorf("parse btw record %s: %w", entry.Name(), err)
		}
		recs = append(recs, r)
	}
	sort.Slice(recs, func(i, j int) bool { return recs[i].PageID < recs[j].PageID })
	return recs, nil
}
