package pack

import (
	"bufio"
	"compress/gzip"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/model"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
	_ "modernc.org/sqlite"
)

type Options struct {
	Taxonomy      *taxonomy.Index
	WorksPath     string
	OutDir        string
	Version       string
	ContributeURL string
	Now           time.Time
}

const schemaSQL = `
CREATE TABLE meta (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE domains (
	id          TEXT PRIMARY KEY,
	label       TEXT NOT NULL,
	description TEXT NOT NULL
);

CREATE TABLE taxonomy (
	id               TEXT PRIMARY KEY,
	domain           TEXT NOT NULL,
	parent           TEXT NOT NULL DEFAULT '',
	label            TEXT NOT NULL,
	description      TEXT NOT NULL,
	media_types_json TEXT NOT NULL,
	aliases_json     TEXT NOT NULL,
	deprecated       INTEGER NOT NULL DEFAULT 0,
	replaced_by      TEXT NOT NULL DEFAULT ''
);

CREATE TABLE works (
	id             TEXT PRIMARY KEY,
	media_type     TEXT NOT NULL,
	title          TEXT NOT NULL,
	creators_json  TEXT NOT NULL,
	release_year   INTEGER,
	match_key      TEXT NOT NULL,
	warning_status TEXT NOT NULL,
	updated_at     TEXT NOT NULL
);

CREATE TABLE work_identifiers (
	work_id   TEXT NOT NULL,
	namespace TEXT NOT NULL,
	value     TEXT NOT NULL,
	PRIMARY KEY (work_id, namespace, value)
);

CREATE TABLE work_warnings (
	work_id         TEXT NOT NULL,
	warning_id      TEXT NOT NULL,
	severity        TEXT NOT NULL,
	spoiler         INTEGER NOT NULL DEFAULT 0,
	sources_json    TEXT NOT NULL,
	last_updated_at TEXT NOT NULL,
	PRIMARY KEY (work_id, warning_id)
);

CREATE TABLE work_assertions (
	work_id           TEXT NOT NULL,
	warning_id        TEXT NOT NULL,
	source_id         TEXT NOT NULL,
	severity          TEXT NOT NULL,
	spoiler           INTEGER NOT NULL DEFAULT 0,
	scope             TEXT NOT NULL DEFAULT '',
	source_url        TEXT NOT NULL DEFAULT '',
	source_rev        TEXT NOT NULL DEFAULT '',
	source_updated_at TEXT NOT NULL DEFAULT '',
	ingested_at       TEXT NOT NULL,
	note              TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_work_identifiers_lookup ON work_identifiers (namespace, value);
CREATE INDEX idx_works_media_match ON works (media_type, match_key);
CREATE INDEX idx_work_warnings_warning ON work_warnings (warning_id);
CREATE INDEX idx_work_assertions_work ON work_assertions (work_id);
`

func Run(opts Options) (model.Manifest, error) {
	if opts.Taxonomy == nil {
		return model.Manifest{}, fmt.Errorf("taxonomy index is required")
	}
	if opts.OutDir == "" {
		opts.OutDir = "dist"
	}
	if opts.Version == "" {
		opts.Version = opts.Taxonomy.Taxonomy.Version
	}
	contributeURL := strings.TrimRight(strings.TrimSpace(opts.ContributeURL), "/")
	if contributeURL != "" {
		u, err := url.Parse(contributeURL)
		if err != nil || u.Scheme != "https" || u.Host == "" {
			return model.Manifest{}, fmt.Errorf("invalid contribute_url %q: must be an https:// URL with host", opts.ContributeURL)
		}
	}
	if err := os.MkdirAll(opts.OutDir, 0o755); err != nil {
		return model.Manifest{}, fmt.Errorf("create out dir %s: %w", opts.OutDir, err)
	}
	now := opts.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	generatedAt := now.UTC().Format(time.RFC3339)

	taxPath := filepath.Join(opts.OutDir, "taxonomy.json")
	if err := opts.Taxonomy.WriteJSON(taxPath); err != nil {
		return model.Manifest{}, err
	}

	works, err := readWorksJSONL(opts.WorksPath)
	if err != nil {
		return model.Manifest{}, err
	}

	dbPath := filepath.Join(opts.OutDir, "openwarnings.sqlite")
	if err := os.Remove(dbPath); err != nil && !os.IsNotExist(err) {
		return model.Manifest{}, fmt.Errorf("remove existing sqlite %s: %w", dbPath, err)
	}

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return model.Manifest{}, fmt.Errorf("open sqlite %s: %w", dbPath, err)
	}
	defer db.Close()

	if _, err := db.Exec(schemaSQL); err != nil {
		return model.Manifest{}, fmt.Errorf("create sqlite schema: %w", err)
	}

	tx, err := db.Begin()
	if err != nil {
		return model.Manifest{}, err
	}
	defer tx.Rollback()

	meta := map[string]string{
		"version":          opts.Version,
		"schema_version":   model.SchemaVersion,
		"taxonomy_version": opts.Taxonomy.Taxonomy.Version,
		"generated_at":     generatedAt,
	}
	if contributeURL != "" {
		meta["contribute_url"] = contributeURL
	}
	for k, v := range meta {
		if _, err := tx.Exec(`INSERT INTO meta (key, value) VALUES (?, ?)`, k, v); err != nil {
			return model.Manifest{}, err
		}
	}

	for _, d := range opts.Taxonomy.Taxonomy.Domains {
		if _, err := tx.Exec(`INSERT INTO domains (id, label, description) VALUES (?, ?, ?)`, d.ID, d.Label, d.Description); err != nil {
			return model.Manifest{}, err
		}
	}

	for _, w := range opts.Taxonomy.Taxonomy.Warnings {
		mediaTypes := w.MediaTypes
		if mediaTypes == nil {
			mediaTypes = []string{}
		}
		aliases := w.Aliases
		if aliases == nil {
			aliases = []string{}
		}
		mtJSON, _ := json.Marshal(mediaTypes)
		alJSON, _ := json.Marshal(aliases)
		dep := 0
		if w.Deprecated {
			dep = 1
		}
		if _, err := tx.Exec(
			`INSERT INTO taxonomy (id, domain, parent, label, description, media_types_json, aliases_json, deprecated, replaced_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			w.ID, w.Domain, w.Parent, w.Label, w.Description, string(mtJSON), string(alJSON), dep, w.ReplacedBy,
		); err != nil {
			return model.Manifest{}, err
		}
	}

	counts := model.ManifestCounts{
		Domains:          len(opts.Taxonomy.Taxonomy.Domains),
		TaxonomyWarnings: len(opts.Taxonomy.Taxonomy.Warnings),
	}
	sourcesSeen := make(map[string]model.SourceMeta)

	for _, work := range works {
		counts.Works++
		if work.WarningStatus == model.StatusVerifiedNone {
			counts.VerifiedNone++
		}
		for sid, meta := range work.Sources {
			sourcesSeen[sid] = meta
		}
		creatorsJSON, _ := json.Marshal(work.Creators)
		var releaseYear any
		if work.ReleaseYear > 0 {
			releaseYear = work.ReleaseYear
		}
		if _, err := tx.Exec(
			`INSERT INTO works (id, media_type, title, creators_json, release_year, match_key, warning_status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			work.ID, work.MediaType, work.Title, string(creatorsJSON), releaseYear, work.MatchKey, work.WarningStatus, work.UpdatedAt,
		); err != nil {
			return model.Manifest{}, err
		}
		for ns, vals := range work.Identifiers {
			for _, v := range vals {
				if _, err := tx.Exec(`INSERT INTO work_identifiers (work_id, namespace, value) VALUES (?, ?, ?)`, work.ID, ns, v); err != nil {
					return model.Manifest{}, err
				}
			}
		}
		for _, wr := range work.Warnings {
			counts.Warnings++
			srcJSON, _ := json.Marshal(wr.Sources)
			spoiler := 0
			if wr.Spoiler {
				spoiler = 1
			}
			if _, err := tx.Exec(
				`INSERT INTO work_warnings (work_id, warning_id, severity, spoiler, sources_json, last_updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
				work.ID, wr.ID, wr.Severity, spoiler, string(srcJSON), wr.LastUpdatedAt,
			); err != nil {
				return model.Manifest{}, err
			}
		}
		for _, a := range work.Assertions {
			counts.Assertions++
			spoiler := 0
			if a.Spoiler {
				spoiler = 1
			}
			if _, err := tx.Exec(
				`INSERT INTO work_assertions (work_id, warning_id, source_id, severity, spoiler, scope, source_url, source_rev, source_updated_at, ingested_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				work.ID, a.WarningID, a.SourceID, a.Severity, spoiler, a.Scope, a.SourceURL, a.SourceRev, a.SourceUpdatedAt, a.IngestedAt, a.Note,
			); err != nil {
				return model.Manifest{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return model.Manifest{}, err
	}
	if _, err := db.Exec(`ANALYZE; VACUUM;`); err != nil {
		return model.Manifest{}, fmt.Errorf("finalize sqlite: %w", err)
	}
	if err := db.Close(); err != nil {
		return model.Manifest{}, err
	}

	dbGZPath := dbPath + ".gz"
	if err := gzipFile(dbPath, dbGZPath); err != nil {
		return model.Manifest{}, err
	}

	noticePath := filepath.Join(opts.OutDir, "NOTICE.md")
	if err := writeNotice(noticePath, generatedAt, sourcesSeen); err != nil {
		return model.Manifest{}, err
	}

	artifactNames := []string{
		"taxonomy.json",
		"works.jsonl",
		"works.jsonl.gz",
		"openwarnings.sqlite",
		"openwarnings.sqlite.gz",
		"NOTICE.md",
	}
	var artifacts []model.ManifestArtifact
	for _, name := range artifactNames {
		p := filepath.Join(opts.OutDir, name)
		info, err := os.Stat(p)
		if err != nil {
			if os.IsNotExist(err) && (name == "works.jsonl" || name == "works.jsonl.gz") {
				continue
			}
			return model.Manifest{}, err
		}
		sum, err := sha256File(p)
		if err != nil {
			return model.Manifest{}, err
		}
		artifacts = append(artifacts, model.ManifestArtifact{
			Name:      name,
			SHA256:    sum,
			SizeBytes: info.Size(),
		})
	}

	manifest := model.Manifest{
		Version:         opts.Version,
		SchemaVersion:   model.SchemaVersion,
		TaxonomyVersion: opts.Taxonomy.Taxonomy.Version,
		GeneratedAt:     generatedAt,
		ContributeURL:   contributeURL,
		Counts:          counts,
		Artifacts:       artifacts,
	}
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return model.Manifest{}, err
	}
	if err := os.WriteFile(filepath.Join(opts.OutDir, "manifest.json"), append(manifestBytes, '\n'), 0o644); err != nil {
		return model.Manifest{}, err
	}
	return manifest, nil
}

func readWorksJSONL(path string) ([]model.Work, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open works jsonl %s: %w", path, err)
	}
	defer f.Close()
	var works []model.Work
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 8*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var w model.Work
		if err := json.Unmarshal(line, &w); err != nil {
			return nil, fmt.Errorf("parse work jsonl line: %w", err)
		}
		works = append(works, w)
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return works, nil
}

func gzipFile(srcPath, dstPath string) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	gz := gzip.NewWriter(dst)
	if _, err := io.Copy(gz, src); err != nil {
		gz.Close()
		dst.Close()
		return err
	}
	if err := gz.Close(); err != nil {
		dst.Close()
		return err
	}
	return dst.Close()
}

func sha256File(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func writeNotice(path, generatedAt string, sources map[string]model.SourceMeta) error {
	var b io.StringWriter
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	b = f
	_, _ = b.WriteString("# OpenWarnings Data Attribution & Notices\n\n")
	_, _ = b.WriteString("Generated: " + generatedAt + "\n\n")
	_, _ = b.WriteString("This release contains only canonical factual warning assertions, identifiers, and provenance metadata—no verbatim wiki prose.\n\n")
	_, _ = b.WriteString("## Included Sources\n\n")

	keys := make([]string, 0, len(sources))
	for k := range sources {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		s := sources[k]
		line := fmt.Sprintf("- **%s** (`%s`) — License: `%s`", s.Name, k, s.License)
		if s.URL != "" {
			line += fmt.Sprintf(" — %s", s.URL)
		}
		_, _ = b.WriteString(line + "\n")
	}
	if len(keys) == 0 {
		_, _ = b.WriteString("- No upstream source records included in this release.\n")
	}
	return nil
}
