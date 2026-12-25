package openlibrary

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/btw"
	"github.com/jduncan-rva/openwarnings/internal/model"
	"gopkg.in/yaml.v3"
)

const (
	SourceID      = "openlibrary"
	SourceName    = "Open Library"
	SourceBaseURL = "https://openlibrary.org"
	SourceLicense = "CC0-1.0"

	DefaultAuthorsURL  = "https://openlibrary.org/data/ol_dump_authors_latest.txt.gz"
	DefaultWorksURL    = "https://openlibrary.org/data/ol_dump_works_latest.txt.gz"
	DefaultEditionsURL = "https://openlibrary.org/data/ol_dump_editions_latest.txt.gz"
	DefaultUserAgent   = "openwarnings-resolver/0.1 (+https://github.com/jduncan-rva/openwarnings)"
)

type ResolveOptions struct {
	BTWCacheDir      string
	ContributionsDir string
	OutDir           string
	AuthorsSource    string
	WorksSource      string
	EditionsSource   string
	Force            bool
	HTTPClient       *http.Client
	UserAgent        string
	Now              time.Time
}

type MatchRecord struct {
	OpenLibraryWork string   `json:"openlibrary_work"`
	ISBN13          []string `json:"isbn13,omitempty"`
	ISBN10          []string `json:"isbn10,omitempty"`
	Wikidata        []string `json:"wikidata,omitempty"`
	DumpDate        string   `json:"dump_date,omitempty"`
	ResolvedAt      string   `json:"resolved_at"`
}

type ResolveResult struct {
	TargetAuthors  int
	TargetBooks    int
	MatchedAuthors int
	MatchedWorks   int
	WorksWithISBN  int
	TotalISBN13    int
	DumpDate       string
}

type targetBook struct {
	matchKey    string
	releaseYear int
}

type authorCheckpoint struct {
	DumpDate string              `json:"dump_date,omitempty"`
	Authors  map[string][]string `json:"authors"` // OL...A -> matched normalized author names
}

type scoredWork struct {
	WorkID   string `json:"work_id"`
	Score    int    `json:"score"`
	Revision int    `json:"revision"`
}

type workCheckpoint struct {
	DumpDate string                `json:"dump_date,omitempty"`
	Works    map[string]scoredWork `json:"works"` // match_key -> best OL work
}

var (
	authorTokenPrefix = []byte("/authors/OL")
	workTokenPrefix   = []byte("/works/OL")
	dumpDateRE        = regexp.MustCompile(`ol_dump_(?:[a-z]+_)?(\d{4}-\d{2}-\d{2})`)
	yearRE            = regexp.MustCompile(`\b(1[5-9]\d{2}|20\d{2})\b`)
	qidRE             = regexp.MustCompile(`^Q[1-9]\d*$`)
)

// LoadMatches loads resolved Open Library matches from <cacheDir>/matches.json.
// Returns an empty map (and nil error) when the file does not exist.
func LoadMatches(cacheDir string) (map[string]MatchRecord, error) {
	if strings.TrimSpace(cacheDir) == "" {
		return map[string]MatchRecord{}, nil
	}
	p := filepath.Join(cacheDir, "matches.json")
	data, err := os.ReadFile(p)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]MatchRecord{}, nil
		}
		return nil, fmt.Errorf("read openlibrary matches %s: %w", p, err)
	}
	var m map[string]MatchRecord
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("parse openlibrary matches %s: %w", p, err)
	}
	if m == nil {
		m = map[string]MatchRecord{}
	}
	return m, nil
}

// Resolve streams Open Library CC0 dumps directly (never writing raw dumps to disk)
// in three checkpointed passes to attach openlibrary_work, isbn13, isbn10, and
// wikidata identifiers to local book records.
func Resolve(ctx context.Context, opts ResolveOptions) (ResolveResult, error) {
	if strings.TrimSpace(opts.OutDir) == "" {
		opts.OutDir = filepath.Join(".cache", "openlibrary")
	}
	if err := os.MkdirAll(opts.OutDir, 0o755); err != nil {
		return ResolveResult{}, fmt.Errorf("create out dir %s: %w", opts.OutDir, err)
	}
	if opts.AuthorsSource == "" {
		opts.AuthorsSource = DefaultAuthorsURL
	}
	if opts.WorksSource == "" {
		opts.WorksSource = DefaultWorksURL
	}
	if opts.EditionsSource == "" {
		opts.EditionsSource = DefaultEditionsURL
	}
	if opts.UserAgent == "" {
		opts.UserAgent = DefaultUserAgent
	}
	if opts.HTTPClient == nil {
		opts.HTTPClient = &http.Client{
			Transport: &http.Transport{
				ResponseHeaderTimeout: 60 * time.Second,
			},
		}
	}
	now := opts.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	resolvedAt := now.UTC().Format(time.RFC3339)

	targetAuthors, targetBooks, err := collectTargets(opts.BTWCacheDir, opts.ContributionsDir)
	if err != nil {
		return ResolveResult{}, err
	}
	res := ResolveResult{
		TargetAuthors: len(targetAuthors),
		TargetBooks:   len(targetBooks),
	}
	fmt.Fprintf(os.Stderr, "[ol] targets: authors=%d books=%d\n", res.TargetAuthors, res.TargetBooks)
	if len(targetBooks) == 0 {
		if err := writeJSON(filepath.Join(opts.OutDir, "matches.json"), map[string]MatchRecord{}); err != nil {
			return ResolveResult{}, err
		}
		return res, nil
	}

	// Pass 1: Authors
	authorsPath := filepath.Join(opts.OutDir, "authors.json")
	var authCP authorCheckpoint
	if !opts.Force && readJSON(authorsPath, &authCP) == nil && len(authCP.Authors) > 0 {
		fmt.Fprintf(os.Stderr, "[ol:authors] loaded checkpoint (%d authors)\n", len(authCP.Authors))
	} else {
		authCP, err = streamAuthors(ctx, opts, targetAuthors)
		if err != nil {
			return res, err
		}
		if err := writeJSON(authorsPath, authCP); err != nil {
			return res, err
		}
	}
	res.MatchedAuthors = len(authCP.Authors)
	res.DumpDate = authCP.DumpDate

	// Pass 2: Works
	worksPath := filepath.Join(opts.OutDir, "works.json")
	var workCP workCheckpoint
	if !opts.Force && readJSON(worksPath, &workCP) == nil && len(workCP.Works) > 0 {
		fmt.Fprintf(os.Stderr, "[ol:works] loaded checkpoint (%d matched works)\n", len(workCP.Works))
	} else {
		workCP, err = streamWorks(ctx, opts, authCP.Authors, targetBooks)
		if err != nil {
			return res, err
		}
		if workCP.DumpDate == "" {
			workCP.DumpDate = authCP.DumpDate
		}
		if err := writeJSON(worksPath, workCP); err != nil {
			return res, err
		}
	}
	res.MatchedWorks = len(workCP.Works)
	if workCP.DumpDate != "" {
		res.DumpDate = workCP.DumpDate
	}

	// Pass 3: Editions
	matches, dumpDate, err := streamEditions(ctx, opts, workCP.Works, resolvedAt)
	if err != nil {
		return res, err
	}
	if dumpDate != "" {
		res.DumpDate = dumpDate
		for k, m := range matches {
			m.DumpDate = dumpDate
			matches[k] = m
		}
	}
	for _, m := range matches {
		if len(m.ISBN13) > 0 {
			res.WorksWithISBN++
			res.TotalISBN13 += len(m.ISBN13)
		}
	}
	if err := writeJSON(filepath.Join(opts.OutDir, "matches.json"), matches); err != nil {
		return res, err
	}
	fmt.Fprintf(os.Stderr, "[ol] done: matched_works=%d with_isbn=%d total_isbn13=%d dump_date=%s\n",
		res.MatchedWorks, res.WorksWithISBN, res.TotalISBN13, res.DumpDate)
	return res, nil
}

func collectTargets(btwCacheDir, contribDir string) (map[string]bool, map[string]targetBook, error) {
	authors := make(map[string]bool)
	books := make(map[string]targetBook)

	addBook := func(title, primaryAuthor string, year int) {
		normAuthor := model.NormalizeText(primaryAuthor)
		if normAuthor == "" || strings.TrimSpace(title) == "" {
			return
		}
		mk := model.MatchKey(title, primaryAuthor)
		authors[normAuthor] = true
		existing, ok := books[mk]
		if !ok || (existing.releaseYear == 0 && year > 0) {
			books[mk] = targetBook{matchKey: mk, releaseYear: year}
		}
	}

	btwRecords, err := btw.LoadCachedRecords(btwCacheDir)
	if err != nil {
		return nil, nil, err
	}
	for _, rec := range btwRecords {
		primary := ""
		if len(rec.Authors) > 0 {
			primary = rec.Authors[0]
		}
		addBook(rec.Title, primary, rec.ReleaseYear)
	}

	if strings.TrimSpace(contribDir) != "" {
		if info, err := os.Stat(contribDir); err == nil && info.IsDir() {
			err = filepath.WalkDir(contribDir, func(path string, d fs.DirEntry, walkErr error) error {
				if walkErr != nil || d.IsDir() {
					return walkErr
				}
				ext := strings.ToLower(filepath.Ext(d.Name()))
				if ext != ".yaml" && ext != ".yml" {
					return nil
				}
				data, err := os.ReadFile(path)
				if err != nil {
					return err
				}
				var c model.Contribution
				if err := yaml.Unmarshal(data, &c); err != nil {
					return err
				}
				if c.MediaType != model.MediaBook {
					return nil
				}
				primary := ""
				if len(c.Creators) > 0 {
					primary = c.Creators[0].Name
				}
				addBook(c.Title, primary, c.ReleaseYear)
				return nil
			})
			if err != nil {
				return nil, nil, fmt.Errorf("walk contributions %s: %w", contribDir, err)
			}
		}
	}

	return authors, books, nil
}

func streamAuthors(ctx context.Context, opts ResolveOptions, targetAuthors map[string]bool) (authorCheckpoint, error) {
	cp := authorCheckpoint{Authors: make(map[string][]string)}
	err := streamDumpWithRetry(ctx, opts, "authors", opts.AuthorsSource, func(r io.Reader, dumpDate string) error {
		cp.DumpDate = dumpDate
		cp.Authors = make(map[string][]string)
		br := bufio.NewReaderSize(r, 256*1024)
		var lines int64
		for {
			line, err := br.ReadBytes('\n')
			if len(line) > 0 {
				lines++
				if lines%1_000_000 == 0 {
					fmt.Fprintf(os.Stderr, "[ol:authors] lines=%d matched=%d\n", lines, len(cp.Authors))
				}
				olKey, _, jsonData, ok := splitDumpLine(line)
				if ok && bytes.HasPrefix(olKey, []byte("/authors/OL")) {
					var a struct {
						Name           string   `json:"name"`
						PersonalName   string   `json:"personal_name"`
						AlternateNames []string `json:"alternate_names"`
					}
					if json.Unmarshal(jsonData, &a) == nil {
						var matched []string
						seen := map[string]bool{}
						check := func(raw string) {
							for _, norm := range authorNameVariants(raw) {
								if targetAuthors[norm] && !seen[norm] {
									seen[norm] = true
									matched = append(matched, norm)
								}
							}
						}
						check(a.Name)
						check(a.PersonalName)
						for _, alt := range a.AlternateNames {
							check(alt)
						}
						if len(matched) > 0 {
							sort.Strings(matched)
							id := strings.TrimPrefix(string(olKey), "/authors/")
							cp.Authors[id] = matched
						}
					}
				}
			}
			if err == io.EOF {
				break
			}
			if err != nil {
				return err
			}
		}
		fmt.Fprintf(os.Stderr, "[ol:authors] complete lines=%d matched=%d\n", lines, len(cp.Authors))
		return nil
	})
	return cp, err
}

func streamWorks(ctx context.Context, opts ResolveOptions, matchedAuthors map[string][]string, targetBooks map[string]targetBook) (workCheckpoint, error) {
	cp := workCheckpoint{Works: make(map[string]scoredWork)}
	err := streamDumpWithRetry(ctx, opts, "works", opts.WorksSource, func(r io.Reader, dumpDate string) error {
		cp.DumpDate = dumpDate
		cp.Works = make(map[string]scoredWork)
		br := bufio.NewReaderSize(r, 256*1024)
		var lines, hits int64
		for {
			line, err := br.ReadBytes('\n')
			if len(line) > 0 {
				lines++
				if lines%1_000_000 == 0 {
					fmt.Fprintf(os.Stderr, "[ol:works] lines=%d candidate_lines=%d matched=%d\n", lines, hits, len(cp.Works))
				}
				if !hasMatchingToken(line, authorTokenPrefix, 'A', matchedAuthors) {
					if err == io.EOF {
						break
					}
					if err != nil {
						return err
					}
					continue
				}
				hits++
				olKey, rev, jsonData, ok := splitDumpLine(line)
				if ok && bytes.HasPrefix(olKey, []byte("/works/OL")) {
					var w struct {
						Title            string `json:"title"`
						Subtitle         string `json:"subtitle"`
						FirstPublishDate string `json:"first_publish_date"`
						Covers           []int  `json:"covers"`
						Authors          []struct {
							Author struct {
								Key string `json:"key"`
							} `json:"author"`
						} `json:"authors"`
					}
					if json.Unmarshal(jsonData, &w) == nil && w.Title != "" {
						workID := strings.TrimPrefix(string(olKey), "/works/")
						pubYear := extractYear(w.FirstPublishDate)
						hasCover := len(w.Covers) > 0
						titleKeys := []string{model.NormalizeTitle(w.Title)}
						if strings.TrimSpace(w.Subtitle) != "" {
							titleKeys = append(titleKeys, model.NormalizeTitle(w.Title+" "+w.Subtitle))
						}
						for _, ar := range w.Authors {
							aid := strings.TrimPrefix(ar.Author.Key, "/authors/")
							normNames, found := matchedAuthors[aid]
							if !found {
								continue
							}
							for _, normAuthor := range normNames {
								for _, normTitle := range titleKeys {
									mk := normTitle + "::" + normAuthor
									tb, want := targetBooks[mk]
									if !want {
										continue
									}
									score := scoreWork(tb.releaseYear, pubYear, hasCover)
									prev, exists := cp.Works[mk]
									if !exists || score > prev.Score || (score == prev.Score && rev > prev.Revision) {
										cp.Works[mk] = scoredWork{WorkID: workID, Score: score, Revision: rev}
									}
								}
							}
						}
					}
				}
			}
			if err == io.EOF {
				break
			}
			if err != nil {
				return err
			}
		}
		fmt.Fprintf(os.Stderr, "[ol:works] complete lines=%d candidate_lines=%d matched=%d\n", lines, hits, len(cp.Works))
		return nil
	})
	return cp, err
}

func streamEditions(ctx context.Context, opts ResolveOptions, matchedWorks map[string]scoredWork, resolvedAt string) (map[string]MatchRecord, string, error) {
	// Map OL...W -> []match_key for fast lookup.
	workToKeys := make(map[string][]string, len(matchedWorks))
	for mk, sw := range matchedWorks {
		workToKeys[sw.WorkID] = append(workToKeys[sw.WorkID], mk)
	}

	type acc struct {
		isbn13   map[string]bool
		isbn10   map[string]bool
		wikidata map[string]bool
	}
	accs := make(map[string]*acc, len(workToKeys))
	var outDumpDate string

	err := streamDumpWithRetry(ctx, opts, "editions", opts.EditionsSource, func(r io.Reader, dumpDate string) error {
		outDumpDate = dumpDate
		accs = make(map[string]*acc, len(workToKeys))
		br := bufio.NewReaderSize(r, 256*1024)
		var lines, hits int64
		for {
			line, err := br.ReadBytes('\n')
			if len(line) > 0 {
				lines++
				if lines%1_000_000 == 0 {
					fmt.Fprintf(os.Stderr, "[ol:editions] lines=%d candidate_lines=%d works_with_ids=%d\n", lines, hits, len(accs))
				}
				if !hasMatchingTokenWork(line, workToKeys) {
					if err == io.EOF {
						break
					}
					if err != nil {
						return err
					}
					continue
				}
				hits++
				_, _, jsonData, ok := splitDumpLine(line)
				if ok {
					var e struct {
						Works []struct {
							Key string `json:"key"`
						} `json:"works"`
						ISBN13      []string            `json:"isbn_13"`
						ISBN10      []string            `json:"isbn_10"`
						Identifiers map[string][]string `json:"identifiers"`
					}
					if json.Unmarshal(jsonData, &e) == nil {
						for _, wref := range e.Works {
							wid := strings.TrimPrefix(wref.Key, "/works/")
							if _, wanted := workToKeys[wid]; !wanted {
								continue
							}
							a, ok := accs[wid]
							if !ok {
								a = &acc{
									isbn13:   make(map[string]bool),
									isbn10:   make(map[string]bool),
									wikidata: make(map[string]bool),
								}
								accs[wid] = a
							}
							for _, raw := range e.ISBN13 {
								if i10, i13, ok := NormalizeISBN(raw); ok {
									if i13 != "" {
										a.isbn13[i13] = true
									}
									if i10 != "" {
										a.isbn10[i10] = true
									}
								}
							}
							for _, raw := range e.ISBN10 {
								if i10, i13, ok := NormalizeISBN(raw); ok {
									if i10 != "" {
										a.isbn10[i10] = true
									}
									if i13 != "" {
										a.isbn13[i13] = true
									}
								}
							}
							for _, qid := range e.Identifiers["wikidata"] {
								qid = strings.TrimSpace(qid)
								if qidRE.MatchString(qid) {
									a.wikidata[qid] = true
								}
							}
						}
					}
				}
			}
			if err == io.EOF {
				break
			}
			if err != nil {
				return err
			}
		}
		fmt.Fprintf(os.Stderr, "[ol:editions] complete lines=%d candidate_lines=%d works_with_ids=%d\n", lines, hits, len(accs))
		return nil
	})
	if err != nil {
		return nil, "", err
	}

	matches := make(map[string]MatchRecord, len(matchedWorks))
	for mk, sw := range matchedWorks {
		rec := MatchRecord{
			OpenLibraryWork: sw.WorkID,
			DumpDate:        outDumpDate,
			ResolvedAt:      resolvedAt,
		}
		if a, ok := accs[sw.WorkID]; ok {
			rec.ISBN13 = sortedKeys(a.isbn13)
			rec.ISBN10 = sortedKeys(a.isbn10)
			rec.Wikidata = sortedKeys(a.wikidata)
		}
		matches[mk] = rec
	}
	return matches, outDumpDate, nil
}

func streamDumpWithRetry(ctx context.Context, opts ResolveOptions, label, source string, fn func(r io.Reader, dumpDate string) error) error {
	isHTTP := strings.HasPrefix(source, "http://") || strings.HasPrefix(source, "https://")
	backoffs := []time.Duration{5 * time.Second, 15 * time.Second}
	var lastErr error

	for attempt := 0; attempt <= len(backoffs); attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		rc, dumpDate, err := openGzipSource(ctx, opts.HTTPClient, opts.UserAgent, source, isHTTP)
		if err != nil {
			lastErr = fmt.Errorf("open %s source %s: %w", label, source, err)
		} else {
			err = fn(rc, dumpDate)
			closeErr := rc.Close()
			if err == nil && closeErr == nil {
				return nil
			}
			if err != nil {
				lastErr = fmt.Errorf("stream %s: %w", label, err)
			} else {
				lastErr = fmt.Errorf("close %s: %w", label, closeErr)
			}
		}
		if !isHTTP || attempt == len(backoffs) || ctx.Err() != nil {
			return lastErr
		}
		wait := backoffs[attempt]
		fmt.Fprintf(os.Stderr, "[ol:%s] stream error (attempt %d/%d), retrying in %s: %v\n", label, attempt+1, len(backoffs)+1, wait, lastErr)
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	return lastErr
}

type multiCloser struct {
	io.Reader
	closers []io.Closer
}

func (m *multiCloser) Close() error {
	var first error
	for _, c := range m.closers {
		if err := c.Close(); err != nil && first == nil {
			first = err
		}
	}
	return first
}

func openGzipSource(ctx context.Context, hc *http.Client, ua, source string, isHTTP bool) (io.ReadCloser, string, error) {
	var base io.ReadCloser
	var dumpDate string
	if isHTTP {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
		if err != nil {
			return nil, "", err
		}
		req.Header.Set("User-Agent", ua)
		resp, err := hc.Do(req)
		if err != nil {
			return nil, "", err
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			return nil, "", fmt.Errorf("HTTP %d from %s", resp.StatusCode, resp.Request.URL.String())
		}
		if m := dumpDateRE.FindStringSubmatch(resp.Request.URL.String()); len(m) == 2 {
			dumpDate = m[1]
		}
		base = resp.Body
	} else {
		f, err := os.Open(source)
		if err != nil {
			return nil, "", err
		}
		if m := dumpDateRE.FindStringSubmatch(source); len(m) == 2 {
			dumpDate = m[1]
		}
		base = f
	}
	gz, err := gzip.NewReader(base)
	if err != nil {
		base.Close()
		return nil, "", err
	}
	return &multiCloser{Reader: gz, closers: []io.Closer{gz, base}}, dumpDate, nil
}

func splitDumpLine(line []byte) (key []byte, rev int, jsonData []byte, ok bool) {
	// TSV format: <type>\t<key>\t<revision>\t<last_modified>\t<json>
	parts := bytes.SplitN(line, []byte{'\t'}, 5)
	if len(parts) != 5 {
		return nil, 0, nil, false
	}
	key = bytes.TrimSpace(parts[1])
	rev, _ = strconv.Atoi(string(bytes.TrimSpace(parts[2])))
	jsonData = bytes.TrimSpace(parts[4])
	return key, rev, jsonData, len(key) > 0 && len(jsonData) > 0
}

func hasMatchingToken(line, prefix []byte, suffix byte, wanted map[string][]string) bool {
	offset := 0
	for {
		idx := bytes.Index(line[offset:], prefix)
		if idx < 0 {
			return false
		}
		start := offset + idx + len(prefix) - 2 // include "OL"
		i := start + 2
		for i < len(line) && line[i] >= '0' && line[i] <= '9' {
			i++
		}
		if i > start+2 && i < len(line) && line[i] == suffix {
			tok := string(line[start : i+1])
			if _, ok := wanted[tok]; ok {
				return true
			}
		}
		offset = start + 2
		if offset >= len(line) {
			return false
		}
	}
}

func hasMatchingTokenWork(line []byte, wanted map[string][]string) bool {
	offset := 0
	for {
		idx := bytes.Index(line[offset:], workTokenPrefix)
		if idx < 0 {
			return false
		}
		start := offset + idx + len(workTokenPrefix) - 2 // include "OL"
		i := start + 2
		for i < len(line) && line[i] >= '0' && line[i] <= '9' {
			i++
		}
		if i > start+2 && i < len(line) && line[i] == 'W' {
			tok := string(line[start : i+1])
			if _, ok := wanted[tok]; ok {
				return true
			}
		}
		offset = start + 2
		if offset >= len(line) {
			return false
		}
	}
}

func authorNameVariants(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	out := []string{}
	if n := model.NormalizeText(raw); n != "" {
		out = append(out, n)
	}
	if strings.Count(raw, ",") == 1 {
		last, first, _ := strings.Cut(raw, ",")
		flipped := strings.TrimSpace(first) + " " + strings.TrimSpace(last)
		if n := model.NormalizeText(flipped); n != "" && (len(out) == 0 || n != out[0]) {
			out = append(out, n)
		}
	}
	return out
}

func extractYear(raw string) int {
	if m := yearRE.FindStringSubmatch(raw); len(m) == 2 {
		if y, err := strconv.Atoi(m[1]); err == nil {
			return y
		}
	}
	return 0
}

func scoreWork(targetYear, olYear int, hasCover bool) int {
	score := 0
	if targetYear > 0 && olYear > 0 {
		diff := targetYear - olYear
		if diff < 0 {
			diff = -diff
		}
		switch {
		case diff == 0:
			score += 100
		case diff == 1:
			score += 40
		}
	}
	if hasCover {
		score += 10
	}
	return score
}

func sortedKeys(m map[string]bool) []string {
	if len(m) == 0 {
		return nil
	}
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func readJSON(path string, out any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}

func writeJSON(path string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}
