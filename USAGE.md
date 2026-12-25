# Using & Operating OpenWarnings

This guide covers both **consuming** OpenWarnings releases inside an application and **operating** the local ingest/release pipeline. For formal schema definitions and normalization rules, see [`SPEC.md`](SPEC.md). Published site guides live at [openwarnings.cc/docs/integrators/](https://openwarnings.cc/docs/integrators/) and [openwarnings.cc/docs/maintainers/](https://openwarnings.cc/docs/maintainers/).

---

## 1. Consumer Guide (App Integration)

### Choosing a Release Artifact

Every release publishes a `manifest.json` with SHA-256 checksums for every file (and an optional `contribute_url` advertising the HTTPS base URL of the OpenWarnings contribution intake API, [contribute.openwarnings.cc](https://contribute.openwarnings.cc), when deployed):

- **`openwarnings.sqlite.gz`** — Pre-indexed read-only SQLite database for `<1 ms` local lookup in desktop, server, or mobile apps. Recommended for most integrations.
- **`works.jsonl.gz`** — Canonical line-delimited JSON, sorted by work `id`, for streaming ingest into Postgres/custom stores or diffing across releases.
- **`taxonomy.json`** — Compiled domains and canonical warnings (`id`, `domain`, `parent`, `label`, `description`, `media_types`, `aliases`, `deprecated`, `replaced_by`), also published at [`openwarnings.cc/data/taxonomy.json`](https://openwarnings.cc/data/taxonomy.json).
- **`NOTICE.md`** — Attribution and license notices to display/ship with your integration.

Verify downloaded artifacts against `manifest.json` before swapping them into place:

```sh
sha256sum openwarnings.sqlite.gz works.jsonl.gz taxonomy.json NOTICE.md
```

*(On macOS, use `shasum -a 256`.)*

Open the database strictly read-only (e.g., `file:openwarnings.sqlite?mode=ro`).

---

### Lookup Cascade (Books)

Match a local book record against OpenWarnings in order of identifier strength, stopping at the first hit:

1. **`isbn13`** (unhyphenated, digits only; convert valid `978` ISBN-10s to ISBN-13)
2. **`isbn10`** (unhyphenated, uppercase `X`)
3. **`openlibrary_work`** (e.g., `OL85892W`, without the `/works/` prefix)
4. **`(media_type, match_key)`** — normalized `<title>::<primary_creator>` per [`SPEC.md`](SPEC.md) §6 (lowercased, punctuation replaced with spaces, whitespace collapsed, single leading English article `the`/`a`/`an` stripped from title)

---

### Ready-to-Use SQLite Queries

#### 1. Find a work by ISBN-13 (with `match_key` fallback)

```sql
-- Primary lookup by ISBN-13 (also works for 'isbn10' or 'openlibrary_work')
SELECT w.id, w.media_type, w.title, w.creators_json, w.release_year,
       w.warning_status, w.updated_at
FROM works w
JOIN work_identifiers i ON i.work_id = w.id
WHERE i.namespace = 'isbn13' AND i.value = '9780141439846'
LIMIT 1;

-- Fallback lookup by normalized (media_type, match_key)
SELECT id, media_type, title, creators_json, release_year,
       warning_status, updated_at
FROM works
WHERE media_type = 'book' AND match_key = '1984::george orwell'
LIMIT 1;
```

#### 2. Load rolled-up warnings for display

```sql
SELECT ww.warning_id, t.domain, d.label AS domain_label, t.parent,
       t.label, ww.severity, ww.spoiler, ww.sources_json, ww.last_updated_at
FROM work_warnings ww
JOIN taxonomy t ON t.id = ww.warning_id
JOIN domains d ON d.id = t.domain
WHERE ww.work_id = 'ow:book:ol:OL85892W'
ORDER BY
  CASE ww.severity
    WHEN 'graphic' THEN 3
    WHEN 'moderate' THEN 2
    WHEN 'minor' THEN 1
    ELSE 0
  END DESC,
  t.label ASC;
```

#### 3. Load assertion provenance for a click-for-detail popup

```sql
SELECT source_id, severity, spoiler, scope, source_url, source_rev,
       source_updated_at, ingested_at, note
FROM work_assertions
WHERE work_id = 'ow:book:ol:OL85892W' AND warning_id = 'animals.death'
ORDER BY source_updated_at DESC, source_id ASC;
```

#### 4. Filter by domain or parent warning rollup

```sql
-- All books with any warning in the 'animals' domain
SELECT DISTINCT w.id, w.title
FROM works w
JOIN work_warnings ww ON ww.work_id = w.id
JOIN taxonomy t ON t.id = ww.warning_id
WHERE t.domain = 'animals'
ORDER BY w.title ASC
LIMIT 20;

-- All books matching a parent warning OR any of its child slugs (e.g., dog/cat/horse death)
SELECT DISTINCT w.id, w.title, ww.warning_id
FROM works w
JOIN work_warnings ww ON ww.work_id = w.id
JOIN taxonomy t ON t.id = ww.warning_id
WHERE ww.warning_id = 'animals.death' OR t.parent = 'animals.death'
ORDER BY w.title ASC
LIMIT 20;
```

---

### Displaying `warning_status` (Absence ≠ Safe)

| Status | Meaning | Recommended UI Copy |
| :--- | :--- | :--- |
| `has_warnings` | One or more canonical warnings are recorded. | Show the warning chips with optional severity cues (`Minor` / `Moderate` / `Graphic`) and click-for-detail provenance. |
| `verified_none` | A source explicitly reviewed the full work and confirmed no canonical warnings apply. | *"No content warnings reported (reviewed)."* |
| `unreviewed` (or work not found) | No warnings are recorded and nobody has verified the work as warning-free. | *"No warnings recorded"* or omit warning badges — **never** label as *"Safe"* or *"Trigger-free."* |

---

### Client-Side Runtime Adapters

Closed-ToS services (The StoryGraph, Hardcover, DoesTheDogDie, etc.) cannot be redistributed in OpenWarnings releases, but apps can normalize a user's **own** exports or API keys onto `taxonomy.json` locally:

- **StoryGraph CSV imports:** Map `Content Warnings` entries against `taxonomy.json` labels and `aliases` (and fall back to custom local labels when unmapped).
- **Hardcover / DoesTheDogDie:** Normalize per-title lookups locally into the same `<domain>.<slug>` IDs, keeping each provider's required attribution and caching rules.
- **Manual user edits:** Treat reader-entered warnings as locked overrides so dataset refreshes never overwrite local corrections.

---

## 2. Maintainer / Operator Runbook

### Incremental Refresh Loop

```sh
# 1. Pull only edited/new BookTriggerWarnings pages since .cache/btw/state.json
go run ./cmd/openwarnings fetch btw --delay 2.5s --incremental

# 2. Re-run Open Library resolution when new books arrive or a new monthly OL dump lands
#    (streams over HTTPS; pass --authors/--works/--editions to use local .txt.gz files)
go run ./cmd/openwarnings resolve ol \
  --btw-cache .cache/btw \
  --contributions contributions \
  --out .cache/openlibrary

# 3. Distill normalized works.jsonl(.gz) + local unmapped_report.json
go run ./cmd/openwarnings distill --ol-cache .cache/openlibrary --out dist

# 4. Inspect dist/unmapped_report.json for high-frequency terms worth adding to taxonomy.yaml
#    (if taxonomy.yaml changes, run `make test && go run ./cmd/openwarnings validate` and re-run step 3)

# 5. Compile release artifacts + NOTICE.md + manifest.json
#    (pass --contribute-url https://contribute.openwarnings.cc once the intake Worker is deployed)
go run ./cmd/openwarnings pack --works dist/works.jsonl --out dist
```

### Runtime & Disk Notes

- **`.cache/btw/`** stores raw MediaWiki snapshots locally (gitignored) so parser and taxonomy iterations require zero repeat HTTP calls. Always keep `--delay >= 1s` (`fetch btw` enforces a `1s` minimum floor) to stay polite to the volunteer wiki host.
- **`.cache/openlibrary/`** checkpoints Pass 1 (`authors.json`), Pass 2 (`works.json`), and Pass 3 (`matches.json`) totaling only **~7 MB** for ~10.5k books. The three Open Library dumps (~17.6 GB compressed combined) are streamed directly over HTTPS through `compress/gzip` and never written to disk.
- Expect a full streaming `resolve ol` pass against `archive.org` to take several hours overnight depending on throughput (re-run with `--force` only when rebuilding checkpoints against a newer monthly dump).

### Release Checklist

Publish only these artifacts from `dist/`:

- `taxonomy.json`
- `works.jsonl.gz` (and optionally `works.jsonl`)
- `openwarnings.sqlite.gz` (and optionally `openwarnings.sqlite`)
- `NOTICE.md`
- `manifest.json`

**Do not publish** `.cache/` (contains raw GFDL wikitext) or `dist/unmapped_report.json` (maintainer-only diagnostic report).
