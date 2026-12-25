# OpenWarnings Specification (v0.1)

**Schema version:** `0.1.0`  
**Taxonomy version:** `0.1.0`

OpenWarnings defines an open, versioned format and canonical taxonomy for recording content warnings across creative works. It prioritizes provenance, factual restraint, clear licensing boundaries, and zero-dependency local ingestion. Published documentation and the interactive taxonomy explorer live at [openwarnings.cc](https://openwarnings.cc/) ([docs](https://openwarnings.cc/docs/)).

---

## 1. Design Goals & Non-Goals

### Goals
- **Factual, normalized labels:** Map inconsistent upstream strings onto stable, hierarchical warning IDs (`<domain>.<slug>`) suitable for deterministic filtering and display.
- **Provenance and timestamps on every claim:** Never flatten warnings into anonymous strings; preserve source identity, URL, license, revision, upstream edit timestamp, and ingestion timestamp.
- **Absence ≠ Safe:** Distinguish works with flagged warnings from works explicitly verified to have none, and never imply an unreviewed work is trigger-free.
- **Books-first, media-agnostic core:** Define the `book` profile completely in v0.1 while keeping identifiers, creators, applicability, and assertion scoping extensible to other media types without breaking changes.
- **Clean licensing separation:** Publish only open-licensed factual extractions and CC0 community contributions; keep closed-ToS services in client-side runtime adapters.

### Non-Goals
- Redistributing raw scraped prose, author quote blocks, or plot spoilers.
- Replacing publisher cataloging standards or acting as a censorship/rating board.
- Encoding warnings as fuzzy vector embeddings (warnings are categorical assertions with strict provenance and auditability).

---

## 2. Media-Agnostic Core & v0.1 `book` Profile

Every work record includes:

| Field | Type | Description |
| :--- | :--- | :--- |
| `id` | `string` | Deterministic canonical work ID (e.g. `ow:book:ol:OL81629W` or `ow:book:mk:<sha256-16>`). |
| `media_type` | `string` | Work media type. v0.1 defines `"book"`. Reserved values for future profiles: `"audiobook"`, `"movie"`, `"tv_series"`, `"tv_episode"`, `"game"`, `"podcast"`. |
| `title` | `string` | Display title. |
| `creators` | `[]Creator` | Ordered list of `{name, role}`. For `book`, `role` is typically `"author"`, `"editor"`, or `"illustrator"`. |
| `release_year` | `int?` | First known release/publication year (`omitempty` when unknown). |
| `match_key` | `string` | Normalized `title::primary_creator` fallback lookup key (see §6). |
| `identifiers` | `map[string][]string` | Extensible identifier lists keyed by namespace. Values are deduplicated and sorted. |
| `warning_status` | `string` | `"has_warnings"` \| `"verified_none"` \| `"unreviewed"`. |
| `warnings` | `[]WarningRollup` | Deduplicated, deterministically rolled-up warnings across all assertions for this work. |
| `assertions` | `[]Assertion` | Full source-attributed claims backing `warnings`. |
| `sources` | `map[string]SourceMeta` | Per-source attribution and snapshot metadata referenced by `assertions[].source_id`. |
| `updated_at` | `string` (RFC 3339) | Latest timestamp among source updates (or ingestion time if source timestamp is absent). |

### Identifier Namespaces
- **v0.1 (`book`):** `openlibrary_work` (e.g. `OL81629W`), `isbn13`, `isbn10`, `wikidata` (e.g. `Q470580`), `asin`.
- **Reserved for future profiles:** `imdb`, `tmdb`, `igdb`, `musicbrainz`, `rss_guid`.

### Assertion Scoping
Each assertion carries an optional `scope` string (`omitempty`):
- Empty (`""`) applies to the whole work.
- Future profiles may scope an assertion without changing the schema (e.g. `"audiobook"`, `"director_cut"`, or `"s01e04"`).

---

## 3. Canonical Taxonomy Rules

The canonical taxonomy lives in [`taxonomy/taxonomy.yaml`](taxonomy/taxonomy.yaml) and is compiled to `taxonomy.json` (published at [`openwarnings.cc/data/taxonomy.json`](https://openwarnings.cc/data/taxonomy.json); browseable at [openwarnings.cc/docs/taxonomy/](https://openwarnings.cc/docs/taxonomy/)).

- **2-level hierarchy:** Every warning ID has the form `<domain>.<slug>` using lowercase ASCII letters, digits, and hyphens (e.g. `animals.death`, `animals.dog-death`, `mental-health.self-harm`).
- **Immutability:** Once published, warning IDs are never renamed or reused. Retirements set `deprecated: true` and `replaced_by: "<new-id>"`.
- **Optional `parent` rollup:** A specific leaf warning may reference a broader parent in the taxonomy (e.g. `animals.dog-death` → `parent: animals.death`) so consumers can roll up or filter at either level.
- **Media applicability (`media_types`):** Omitted or empty means universal across all media types (`["*"]`). Media-specific warnings declare explicit applicability (e.g. `disasters-phobias.flashing-lights` → `["movie", "tv_series", "tv_episode", "game"]`).
- **Alias uniqueness:** Normalized labels and aliases must be globally unique across all non-deprecated warnings. `openwarnings validate` enforces zero collisions.
- **Domains (12 in v0.1):** `animals`, `violence`, `sexual`, `abuse`, `mental-health`, `death-grief`, `substance`, `medical`, `pregnancy`, `discrimination`, `war`, `disasters-phobias`.

---

## 4. Severity Scale (StoryGraph-Aligned)

Severity uses four ordered values:

| Value | Meaning | Precedence |
| :--- | :--- | :--- |
| `graphic` | Explicit, detailed, intense, or central depiction. | 3 |
| `moderate` | Clearly present and notable, without being graphic. | 2 |
| `minor` | Brief mention, implied, off-page, or background element. | 1 |
| `unknown` | Source flags the topic without specifying severity. | 0 |

When multiple assertions reference the same `warning_id` on a work:
- Rolled-up `severity` is the highest precedence value observed across assertions.
- Rolled-up `spoiler` is `true` if any assertion marks `spoiler: true`.
- Rolled-up `sources` is the sorted unique list of `source_id` values asserting that warning.
- Rolled-up `last_updated_at` is the newest non-empty `source_updated_at` (falling back to `ingested_at`).

---

## 5. `warning_status` Semantics (Absence ≠ Safe)

| Value | Meaning |
| :--- | :--- |
| `has_warnings` | At least one canonical warning assertion is present on the work. |
| `verified_none` | At least one trusted source explicitly asserts that the work contains no applicable warnings. |
| `unreviewed` | No warnings are recorded and no source has verified the work as warning-free. Never display this as "safe" or "no warnings." |

---

## 6. Match-Key Normalization & Deterministic Work IDs

`NormalizeText(s)`:
1. Convert to lowercase Unicode.
2. Replace punctuation and separators (`'`, `’`, `"`, `:`, `;`, `,`, `.`, `!`, `?`, `(`, `)`, `[`, `]`, `-`, `–`, `—`, `/`, `&`) with spaces.
3. Collapse whitespace runs and trim edges.
4. For titles only, strip a single leading English article (`"the "`, `"a "`, `"an "`) when non-empty text remains.

`MatchKey(title, primaryCreator)`:
- `<normalized_title>::<normalized_primary_creator>` (or `<normalized_title>::` when no creator is recorded).

`WorkID(mediaType, identifiers, matchKey)`:
1. If `identifiers["openlibrary_work"]` is non-empty, use `ow:<media_type>:ol:<first_sorted_ol_work_id>`.
2. Else if `identifiers["wikidata"]` is non-empty, use `ow:<media_type>:wd:<first_sorted_qid>`.
3. Else if `identifiers["isbn13"]` is non-empty, use `ow:<media_type>:isbn13:<first_sorted_isbn13>`.
4. Else use `ow:<media_type>:mk:<first_16_hex_chars_of_sha256(media_type + "\x00" + match_key)>`.

---

## 7. Release Artifacts

Each release publishes:

- `taxonomy.json` — Compiled canonical domains and warnings.
- `works.jsonl` / `works.jsonl.gz` — One canonical JSON work record per line, sorted by `id`.
- `openwarnings.sqlite` / `openwarnings.sqlite.gz` — Read-only pre-indexed SQLite database for `<1 ms` local lookup.
- `manifest.json` — Release version, schema version, taxonomy version, generation timestamp, optional `contribute_url` (HTTPS base URL for the contribution intake API), counts, and SHA-256 checksums for every artifact.
- `NOTICE.md` — Source attributions and license notices.

### Contribution Intake API (`worker/`)

When deployed (canonical intake endpoint: [contribute.openwarnings.cc](https://contribute.openwarnings.cc)), the optional Cloudflare Worker intake API exposes:

- `GET /healthz` — `{status, taxonomy_version, accepting_submissions}`
- `POST /v1/contributions` — Accepts a CC0-1.0 JSON submission (`media_type`, `title`, `creators`, optional `release_year`, `identifiers`, `verified_none`, `warnings`, optional `unmapped_labels`, optional `client`, `cc0_confirmed: true`, `original_observation: true`), validates against `taxonomy.json`, checks rate limits and open PR caps, and opens a GitHub pull request on `contributions/<media_type>/<slug>.yaml` (or a `taxonomy-proposal` issue when only `unmapped_labels` are provided).

### SQLite Schema (`openwarnings.sqlite`)

- `meta (key PRIMARY KEY, value)`
- `domains (id PRIMARY KEY, label, description)`
- `taxonomy (id PRIMARY KEY, domain, parent, label, description, media_types_json, aliases_json, deprecated, replaced_by)`
- `works (id PRIMARY KEY, media_type, title, creators_json, release_year, match_key, warning_status, updated_at)`
- `work_identifiers (work_id, namespace, value, PRIMARY KEY (work_id, namespace, value))`
- `work_warnings (work_id, warning_id, severity, spoiler, sources_json, last_updated_at, PRIMARY KEY (work_id, warning_id))`
- `work_assertions (work_id, warning_id, source_id, severity, spoiler, scope, source_url, source_rev, source_updated_at, ingested_at, note)`

Indexes:
- `idx_work_identifiers_lookup ON work_identifiers (namespace, value)`
- `idx_works_media_match ON works (media_type, match_key)`
- `idx_work_warnings_warning ON work_warnings (warning_id)`
- `idx_work_assertions_work ON work_assertions (work_id)`

---

## 8. Licensing & Source Boundary

### Eligible for Published OpenWarnings Releases
- **Direct community contributions (`contributions/`):** Licensed `CC0-1.0`.
- **Open Library & Wikidata identity metadata:** `CC0-1.0` (used offline for work ID / ISBN reconciliation).
- **BookTriggerWarnings.com (`btw`):** Wiki content is licensed `GFDL-1.3-or-later`. Releases extract **only factual canonical warning IDs, optional severity/spoiler flags, title/creator/year metadata, revision IDs, timestamps, and page URLs**—never copied wiki prose or author quote blocks. Raw snapshots stay in local `.cache/` and are never published.

### Excluded from Published Releases (Client Runtime Adapters Only)
- **The StoryGraph, Hardcover, DoesTheDogDie, Romance.io, Trigger Warning Database, Common Sense Media:** Their terms restrict bulk redistribution or lack open data licenses. Applications such as [OnShelf](https://onshelf.cc) ([source](https://github.com/jduncan-rva/onshelf)) may implement optional local runtime adapters (or CSV importers) that map a user's own exports or API keys into the exact same OpenWarnings canonical taxonomy without redistributing closed data.
