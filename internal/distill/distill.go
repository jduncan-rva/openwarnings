package distill

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/btw"
	"github.com/jduncan-rva/openwarnings/internal/model"
	"github.com/jduncan-rva/openwarnings/internal/openlibrary"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
	"gopkg.in/yaml.v3"
)

const (
	ContribSourceID      = "community"
	ContribSourceName    = "OpenWarnings Community Contributions"
	ContribSourceURL     = "https://github.com/jduncan-rva/openwarnings"
	ContribSourceLicense = "CC0-1.0"
)

type Options struct {
	Taxonomy         *taxonomy.Index
	BTWCacheDir      string
	OLCacheDir       string
	ContributionsDir string
	OutDir           string
	Now              time.Time
}

type UnmappedEntry struct {
	Label   string   `json:"label"`
	Count   int      `json:"count"`
	Samples []string `json:"samples"`
}

type UnmappedReport struct {
	GeneratedAt string          `json:"generated_at"`
	TotalTerms  int             `json:"total_terms"`
	Unmapped    []UnmappedEntry `json:"unmapped"`
}

type Result struct {
	Works         int
	Warnings      int
	Assertions    int
	VerifiedNone  int
	UnmappedTerms int
}

// ValidateContributions parses and validates every YAML file under dir against idx.
func ValidateContributions(dir string, idx *taxonomy.Index) (int, error) {
	items, err := loadContributions(dir)
	if err != nil {
		return 0, err
	}
	for _, item := range items {
		if err := validateContribution(item.path, item.c, idx); err != nil {
			return 0, err
		}
	}
	return len(items), nil
}

type loadedContribution struct {
	path string
	c    model.Contribution
}

func loadContributions(dir string) ([]loadedContribution, error) {
	if strings.TrimSpace(dir) == "" {
		return nil, nil
	}
	info, err := os.Stat(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("stat contributions dir %s: %w", dir, err)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("contributions path %s is not a directory", dir)
	}

	var out []loadedContribution
	err = filepath.WalkDir(dir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		ext := strings.ToLower(filepath.Ext(d.Name()))
		if ext != ".yaml" && ext != ".yml" {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read contribution %s: %w", path, err)
		}
		var c model.Contribution
		if err := yaml.Unmarshal(data, &c); err != nil {
			return fmt.Errorf("parse contribution %s: %w", path, err)
		}
		out = append(out, loadedContribution{path: path, c: c})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool { return out[i].path < out[j].path })
	return out, nil
}

func validateContribution(path string, c model.Contribution, idx *taxonomy.Index) error {
	if !model.ValidMediaType(c.MediaType) {
		return fmt.Errorf("contribution %s: invalid media_type %q", path, c.MediaType)
	}
	if strings.TrimSpace(c.Title) == "" {
		return fmt.Errorf("contribution %s: missing title", path)
	}
	for _, cr := range c.Creators {
		if strings.TrimSpace(cr.Name) == "" || strings.TrimSpace(cr.Role) == "" {
			return fmt.Errorf("contribution %s: creator requires non-empty name and role", path)
		}
	}
	if c.VerifiedNone && len(c.Warnings) > 0 {
		return fmt.Errorf("contribution %s: verified_none cannot be true when warnings are listed", path)
	}
	for _, w := range c.Warnings {
		if _, ok := idx.LookupID(w.ID); !ok {
			return fmt.Errorf("contribution %s: unknown warning id %q", path, w.ID)
		}
		sev := w.Severity
		if sev == "" {
			sev = model.SeverityUnknown
		}
		if !model.ValidSeverity(sev) {
			return fmt.Errorf("contribution %s: invalid severity %q on %q", path, w.Severity, w.ID)
		}
		if len(w.Note) > 240 {
			return fmt.Errorf("contribution %s: note on %q exceeds 240 bytes", path, w.ID)
		}
		if w.UpdatedAt != "" {
			if _, err := time.Parse(time.RFC3339, w.UpdatedAt); err != nil {
				return fmt.Errorf("contribution %s: invalid RFC3339 updated_at %q on %q", path, w.UpdatedAt, w.ID)
			}
		}
	}
	return nil
}

type workBuilder struct {
	work         model.Work
	verifiedNone bool
}

// Run distills cached BTW records and direct contributions into works.jsonl,
// works.jsonl.gz, and unmapped_report.json inside opts.OutDir.
func Run(opts Options) (Result, error) {
	if opts.Taxonomy == nil {
		return Result{}, fmt.Errorf("taxonomy index is required")
	}
	if opts.OutDir == "" {
		opts.OutDir = "dist"
	}
	if err := os.MkdirAll(opts.OutDir, 0o755); err != nil {
		return Result{}, fmt.Errorf("create out dir %s: %w", opts.OutDir, err)
	}
	now := opts.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	nowStr := now.UTC().Format(time.RFC3339)

	olMatches, err := openlibrary.LoadMatches(opts.OLCacheDir)
	if err != nil {
		return Result{}, err
	}

	builders := make(map[string]*workBuilder)
	byMatch := make(map[string]string) // "<media_type>\x00<match_key>" -> builder key
	unmapped := make(map[string]*UnmappedEntry)

	getOrCreate := func(mediaType, title string, creators []model.Creator, year int, idents map[string][]string) *workBuilder {
		normIdents := model.NormalizeIdentifiers(idents)
		primary := ""
		if len(creators) > 0 {
			primary = creators[0].Name
		}
		mk := model.MatchKey(title, primary)
		var olMatch openlibrary.MatchRecord
		hasOL := false
		if mediaType == model.MediaBook {
			if m, ok := olMatches[mk]; ok {
				hasOL = true
				olMatch = m
				if normIdents == nil {
					normIdents = make(map[string][]string)
				}
				if m.OpenLibraryWork != "" {
					normIdents["openlibrary_work"] = append(normIdents["openlibrary_work"], m.OpenLibraryWork)
				}
				if len(m.ISBN13) > 0 {
					normIdents["isbn13"] = append(normIdents["isbn13"], m.ISBN13...)
				}
				if len(m.ISBN10) > 0 {
					normIdents["isbn10"] = append(normIdents["isbn10"], m.ISBN10...)
				}
				if len(m.Wikidata) > 0 {
					normIdents["wikidata"] = append(normIdents["wikidata"], m.Wikidata...)
				}
				normIdents = model.NormalizeIdentifiers(normIdents)
			}
		}
		matchKeyFull := mediaType + "\x00" + mk
		id := model.WorkID(mediaType, normIdents, mk)

		// Prefer merging into an existing record with the same ID or match_key.
		var b *workBuilder
		if existing, ok := builders[id]; ok {
			b = existing
		} else if existingID, ok := byMatch[matchKeyFull]; ok {
			b = builders[existingID]
			// Upgrade key when a stronger identifier arrives.
			if strings.Contains(existingID, ":mk:") && !strings.Contains(id, ":mk:") {
				delete(builders, existingID)
				b.work.ID = id
				builders[id] = b
				byMatch[matchKeyFull] = id
			}
		}
		if b == nil {
			b = &workBuilder{
				work: model.Work{
					ID:          id,
					MediaType:   mediaType,
					Title:       title,
					Creators:    creators,
					ReleaseYear: year,
					MatchKey:    mk,
					Identifiers: make(map[string][]string),
					Sources:     make(map[string]model.SourceMeta),
				},
			}
			builders[id] = b
			byMatch[matchKeyFull] = id
		} else {
			if b.work.ReleaseYear == 0 && year > 0 {
				b.work.ReleaseYear = year
			}
			if len(b.work.Creators) == 0 && len(creators) > 0 {
				b.work.Creators = creators
			}
		}
		for ns, vals := range normIdents {
			b.work.Identifiers[ns] = append(b.work.Identifiers[ns], vals...)
		}
		if hasOL {
			fetchedAt := olMatch.ResolvedAt
			if fetchedAt == "" {
				fetchedAt = nowStr
			}
			b.work.Sources[openlibrary.SourceID] = model.SourceMeta{
				Name:      openlibrary.SourceName,
				URL:       openlibrary.SourceBaseURL,
				License:   openlibrary.SourceLicense,
				FetchedAt: fetchedAt,
			}
		}
		return b
	}

	// 1. Ingest direct CC0 contributions first so they establish strong identifiers.
	contribs, err := loadContributions(opts.ContributionsDir)
	if err != nil {
		return Result{}, err
	}
	for _, item := range contribs {
		c := item.c
		if err := validateContribution(item.path, c, opts.Taxonomy); err != nil {
			return Result{}, err
		}
		b := getOrCreate(c.MediaType, c.Title, c.Creators, c.ReleaseYear, c.Identifiers)
		if c.VerifiedNone {
			b.verifiedNone = true
		}
		b.work.Sources[ContribSourceID] = model.SourceMeta{
			Name:      ContribSourceName,
			URL:       ContribSourceURL,
			License:   ContribSourceLicense,
			FetchedAt: nowStr,
		}
		for _, cw := range c.Warnings {
			resolved, _ := opts.Taxonomy.Resolve(cw.ID)
			sev := cw.Severity
			if sev == "" {
				sev = model.SeverityUnknown
			}
			srcUpdated := cw.UpdatedAt
			if srcUpdated == "" {
				srcUpdated = nowStr
			}
			b.work.Assertions = append(b.work.Assertions, model.Assertion{
				WarningID:       resolved.ID,
				SourceID:        ContribSourceID,
				Severity:        sev,
				Spoiler:         cw.Spoiler,
				Scope:           cw.Scope,
				SourceURL:       ContribSourceURL,
				SourceUpdatedAt: srcUpdated,
				IngestedAt:      nowStr,
				Note:            cw.Note,
			})
		}
	}

	// 2. Ingest cached BookTriggerWarnings records (factual canonical IDs only; no prose).
	btwRecords, err := btw.LoadCachedRecords(opts.BTWCacheDir)
	if err != nil {
		return Result{}, err
	}
	for _, rec := range btwRecords {
		creators := make([]model.Creator, 0, len(rec.Authors))
		for _, name := range rec.Authors {
			creators = append(creators, model.Creator{Name: name, Role: "author"})
		}
		b := getOrCreate(model.MediaBook, rec.Title, creators, rec.ReleaseYear, nil)
		ingestedAt := rec.IngestedAt
		if ingestedAt == "" {
			ingestedAt = nowStr
		}
		meta := b.work.Sources[btw.SourceID]
		meta.Name = btw.SourceName
		meta.URL = btw.SourceBaseURL
		meta.License = btw.SourceLicense
		if ingestedAt > meta.FetchedAt {
			meta.FetchedAt = ingestedAt
		}
		b.work.Sources[btw.SourceID] = meta

		for _, rw := range rec.Warnings {
			resolved := resolveWarningWithSlashFallback(opts.Taxonomy, rw.Label)
			if len(resolved) == 0 {
				key := model.NormalizeText(rw.Label)
				if key != "" {
					entry, exists := unmapped[key]
					if !exists {
						entry = &UnmappedEntry{Label: rw.Label}
						unmapped[key] = entry
					}
					entry.Count++
					if len(entry.Samples) < 5 {
						entry.Samples = append(entry.Samples, rec.Title)
					}
				}
				continue
			}
			sev := rw.Severity
			if sev == "" {
				sev = model.SeverityUnknown
			}
			for _, w := range resolved {
				b.work.Assertions = append(b.work.Assertions, model.Assertion{
					WarningID:       w.ID,
					SourceID:        btw.SourceID,
					Severity:        sev,
					Spoiler:         rw.Spoiler,
					SourceURL:       rec.SourceURL,
					SourceRev:       rec.SourceRev,
					SourceUpdatedAt: rec.SourceUpdatedAt,
					IngestedAt:      ingestedAt,
				})
			}
		}
	}

	// Finalize rollups and sort deterministically.
	works := make([]model.Work, 0, len(builders))
	res := Result{}
	for _, b := range builders {
		w := b.work
		w.Identifiers = model.NormalizeIdentifiers(w.Identifiers)
		if w.Assertions == nil {
			w.Assertions = []model.Assertion{}
		}
		if w.Creators == nil {
			w.Creators = []model.Creator{}
		}
		w.Warnings, w.UpdatedAt = rollupAssertions(w.Assertions, nowStr)
		switch {
		case len(w.Warnings) > 0:
			w.WarningStatus = model.StatusHasWarnings
		case b.verifiedNone:
			w.WarningStatus = model.StatusVerifiedNone
			res.VerifiedNone++
		default:
			w.WarningStatus = model.StatusUnreviewed
		}
		sort.Slice(w.Assertions, func(i, j int) bool {
			a, b := w.Assertions[i], w.Assertions[j]
			if a.WarningID != b.WarningID {
				return a.WarningID < b.WarningID
			}
			if a.SourceID != b.SourceID {
				return a.SourceID < b.SourceID
			}
			return a.Scope < b.Scope
		})
		res.Works++
		res.Warnings += len(w.Warnings)
		res.Assertions += len(w.Assertions)
		works = append(works, w)
	}
	sort.Slice(works, func(i, j int) bool { return works[i].ID < works[j].ID })

	if err := writeJSONL(filepath.Join(opts.OutDir, "works.jsonl"), filepath.Join(opts.OutDir, "works.jsonl.gz"), works); err != nil {
		return Result{}, err
	}

	report := buildUnmappedReport(nowStr, unmapped)
	res.UnmappedTerms = report.TotalTerms
	reportBytes, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return Result{}, err
	}
	if err := os.WriteFile(filepath.Join(opts.OutDir, "unmapped_report.json"), append(reportBytes, '\n'), 0o644); err != nil {
		return Result{}, err
	}

	return res, nil
}

func resolveWarningWithSlashFallback(idx *taxonomy.Index, raw string) []taxonomy.Warning {
	if w, ok := idx.Resolve(raw); ok {
		return []taxonomy.Warning{w}
	}
	if !strings.Contains(raw, "/") {
		return nil
	}
	seen := make(map[string]bool)
	var out []taxonomy.Warning
	for _, part := range strings.Split(raw, "/") {
		if w, ok := idx.Resolve(strings.TrimSpace(part)); ok && !seen[w.ID] {
			seen[w.ID] = true
			out = append(out, w)
		}
	}
	return out
}

func rollupAssertions(assertions []model.Assertion, fallbackTS string) ([]model.WarningRollup, string) {
	if len(assertions) == 0 {
		return []model.WarningRollup{}, fallbackTS
	}
	type agg struct {
		severity string
		spoiler  bool
		sources  map[string]bool
		lastTS   string
	}
	byID := make(map[string]*agg)
	latestWork := ""
	for _, a := range assertions {
		ts := a.SourceUpdatedAt
		if ts == "" {
			ts = a.IngestedAt
		}
		if ts > latestWork {
			latestWork = ts
		}
		g, ok := byID[a.WarningID]
		if !ok {
			g = &agg{severity: model.SeverityUnknown, sources: make(map[string]bool)}
			byID[a.WarningID] = g
		}
		g.severity = model.MaxSeverity(g.severity, a.Severity)
		if a.Spoiler {
			g.spoiler = true
		}
		g.sources[a.SourceID] = true
		if ts > g.lastTS {
			g.lastTS = ts
		}
	}

	out := make([]model.WarningRollup, 0, len(byID))
	for id, g := range byID {
		srcs := make([]string, 0, len(g.sources))
		for s := range g.sources {
			srcs = append(srcs, s)
		}
		sort.Strings(srcs)
		lastTS := g.lastTS
		if lastTS == "" {
			lastTS = fallbackTS
		}
		out = append(out, model.WarningRollup{
			ID:            id,
			Severity:      g.severity,
			Spoiler:       g.spoiler,
			Sources:       srcs,
			LastUpdatedAt: lastTS,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	if latestWork == "" {
		latestWork = fallbackTS
	}
	return out, latestWork
}

func buildUnmappedReport(nowStr string, unmapped map[string]*UnmappedEntry) UnmappedReport {
	entries := make([]UnmappedEntry, 0, len(unmapped))
	for _, e := range unmapped {
		entries = append(entries, *e)
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Count != entries[j].Count {
			return entries[i].Count > entries[j].Count
		}
		return entries[i].Label < entries[j].Label
	})
	return UnmappedReport{
		GeneratedAt: nowStr,
		TotalTerms:  len(entries),
		Unmapped:    entries,
	}
}

func writeJSONL(plainPath, gzPath string, works []model.Work) error {
	plain, err := os.Create(plainPath)
	if err != nil {
		return fmt.Errorf("create %s: %w", plainPath, err)
	}
	gzFile, err := os.Create(gzPath)
	if err != nil {
		plain.Close()
		return fmt.Errorf("create %s: %w", gzPath, err)
	}
	gz := gzip.NewWriter(gzFile)

	for _, w := range works {
		line, err := json.Marshal(w)
		if err != nil {
			gz.Close()
			gzFile.Close()
			plain.Close()
			return fmt.Errorf("marshal work %s: %w", w.ID, err)
		}
		line = append(line, '\n')
		if _, err := plain.Write(line); err != nil {
			gz.Close()
			gzFile.Close()
			plain.Close()
			return err
		}
		if _, err := gz.Write(line); err != nil {
			gz.Close()
			gzFile.Close()
			plain.Close()
			return err
		}
	}
	if err := gz.Close(); err != nil {
		gzFile.Close()
		plain.Close()
		return err
	}
	if err := gzFile.Close(); err != nil {
		plain.Close()
		return err
	}
	return plain.Close()
}
