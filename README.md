# OpenWarnings

**OpenWarnings** is an open, versioned content-warning specification, canonical taxonomy, and reproducible dataset pipeline designed for self-hosted libraries and reading apps.

- **Books-first, media-agnostic:** v0.1 defines the `book` profile, while the schema and taxonomy accommodate `audiobook`, `movie`, `tv_series`, `tv_episode`, `game`, and `podcast` without breaking changes.
- **Zero-CGO Go toolchain:** Validates the taxonomy and direct contributions, politely fetches open-licensed upstream records, streams Open Library bulk dumps without filling disk, distills factual canonical warnings (zero copied wiki prose), and packs read-only `works.jsonl.gz` and `openwarnings.sqlite.gz` release artifacts.
- **Reference implementation:** [OnShelf](https://onshelf.cc) ([source](https://github.com/jduncan-rva/onshelf)) is the first application implementing the OpenWarnings taxonomy and data contract.

## Documentation & Live Links

- **Website & taxonomy explorer:** [openwarnings.cc](https://openwarnings.cc/) ([docs](https://openwarnings.cc/docs/), [taxonomy JSON](https://openwarnings.cc/data/taxonomy.json), [Markdown mirror](https://openwarnings.cc/index.md), [`llms.txt`](https://openwarnings.cc/llms.txt))
- **Contribution intake API:** [contribute.openwarnings.cc](https://contribute.openwarnings.cc) (optional in-app submission endpoint)
- **Issue forms:** [Submit content warning](https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml) · [Propose taxonomy change](https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml)
- [`SPEC.md`](SPEC.md) — v0.1 data format, taxonomy rules, severity rollup, `warning_status` semantics, match-key normalization, SQLite schema, and licensing boundaries.
- [`USAGE.md`](USAGE.md) — Consumer integration guide (verified SQLite lookup queries, fallback cascade, UI rules, client runtime adapters) and maintainer refresh runbook.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Editorial standards, taxonomy change rules, and PR checks.
- [`BRAND.md`](BRAND.md) — Visual identity, accessibility baseline, and editorial voice for [openwarnings.cc](https://openwarnings.cc/).
- [`contributions/README.md`](contributions/README.md) — CC0-1.0 contribution YAML format.

## Data Sources & Licenses

Published releases contain only open-licensed factual assertions, identifiers, and provenance metadata—never verbatim wiki prose. Every release ships a generated `NOTICE.md` attributing the exact sources included.

| Source | ID | License | What Is Extracted | Refresh Mechanism |
| :--- | :--- | :--- | :--- | :--- |
| [Book Trigger Warnings](https://www.booktriggerwarnings.com) | `btw` | `GFDL-1.3-or-later` | Canonical warning IDs, optional severity/spoiler flags, title/author/year metadata, revision IDs, timestamps, and page URLs (zero copied prose). | Polite MediaWiki API (`Category:Books` + `recentchanges`) |
| [Open Library](https://openlibrary.org) | `openlibrary` | `CC0-1.0` | Work IDs (`OL...W`), checksum-validated `isbn13`/`isbn10`, and `wikidata` QIDs matched by normalized title + author + year. | Monthly CC0 bulk dumps streamed over HTTPS (`resolve ol`) |
| OpenWarnings Community Contributions | `community` | `CC0-1.0` | Direct reader and author warning assertions and `verified_none` reviews from `contributions/`. | Git pull requests |

Closed-ToS platforms (The StoryGraph, Hardcover, DoesTheDogDie, Romance.io, Trigger Warning Database, Common Sense Media) are **never** scraped or redistributed here. Applications can normalize a user's own exports or API keys into this same canonical taxonomy via local client-side runtime adapters.

## Repository Licensing

| Asset | License |
| :--- | :--- |
| Code & CLI (`cmd/`, `internal/`, `Makefile`, `.github/`) | [MIT](LICENSE) |
| Specification, taxonomy & schemas (`SPEC.md`, `USAGE.md`, `taxonomy/`, `schema/`) | `CC0-1.0` |
| Direct community contributions (`contributions/`) | `CC0-1.0` |
| Release artifacts (`works.jsonl.gz`, `openwarnings.sqlite.gz`) | Per-source provenance in `NOTICE.md` |

## Quickstart

```sh
# Validate canonical taxonomy and direct contributions
go run ./cmd/openwarnings validate

# Run full Go check suite (gofmt, go vet, CGO_ENABLED=0 tests)
make test

# Polite BookTriggerWarnings snapshot or incremental sync (raw local cache only)
go run ./cmd/openwarnings fetch btw --delay 3.5s --limit 50
go run ./cmd/openwarnings fetch btw --delay 2.5s
go run ./cmd/openwarnings fetch btw --delay 2.5s --incremental

# Stream Open Library CC0 dumps over HTTPS (~7 MB checkpoint footprint, no dump files on disk)
go run ./cmd/openwarnings resolve ol --btw-cache .cache/btw --contributions contributions --out .cache/openlibrary

# Distill normalized works.jsonl(.gz) + local unmapped_report.json
go run ./cmd/openwarnings distill --ol-cache .cache/openlibrary --out dist

# Pack taxonomy.json, openwarnings.sqlite(.gz), NOTICE.md, and manifest.json
go run ./cmd/openwarnings pack --works dist/works.jsonl --out dist
```
