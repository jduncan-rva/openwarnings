# OpenWarnings

**OpenWarnings** is an open, versioned content-warning specification, canonical taxonomy, and reproducible dataset pipeline designed for self-hosted libraries and reading apps.

- **Books-first, media-agnostic:** v0.1 defines the `book` profile, while the schema and taxonomy cleanly accommodate `audiobook`, `movie`, `tv_series`, `tv_episode`, `game`, and `podcast` without breaking changes.
- **Zero-CGO Go toolchain:** Validates the taxonomy and direct contributions, politely fetches open-licensed upstream records, distills factual canonical warnings (never verbatim wiki prose), and packs read-only `works.jsonl.gz` and `openwarnings.sqlite.gz` release artifacts.
- **Reference implementation:** [OnShelf](https://github.com/jduncan-rva/onshelf) is the first application implementing the OpenWarnings taxonomy and data contract.

See [`SPEC.md`](SPEC.md) for the complete v0.1 format, taxonomy governance, provenance model, and licensing boundary.

## Licensing Separation

| Asset | License | Notes |
| :--- | :--- | :--- |
| Code & CLI (`cmd/`, `internal/`, `Makefile`) | [MIT](LICENSE) | Zero-CGO Go (`modernc.org/sqlite`, `yaml.v3`). |
| Specification & taxonomy (`SPEC.md`, `taxonomy/`, `schema/`) | CC0-1.0 / CC-BY-4.0 | Open for reuse across apps and runtime adapters. |
| Direct community contributions (`contributions/`) | CC0-1.0 | Submitted via pull request. |
| Open-licensed upstream extractions | Per-source provenance | BookTriggerWarnings.com records are factual tag extractions only (no copied prose) with GFDL 1.3+ linkbacks in `NOTICE.md`. Closed-ToS platforms (StoryGraph, Hardcover, DoesTheDogDie) are never redistributed here; apps normalize them locally via runtime adapters. |

## Quickstart

```sh
# Validate canonical taxonomy and contributions
go run ./cmd/openwarnings validate

# Run full Go check suite (gofmt, go vet, tests)
make test

# Build release artifacts from cached open sources + contributions
go run ./cmd/openwarnings distill --out dist
go run ./cmd/openwarnings pack --works dist/works.jsonl --out dist

# Polite BookTriggerWarnings snapshot / incremental sync (local cache only)
go run ./cmd/openwarnings fetch btw --delay 3.5s --limit 50
go run ./cmd/openwarnings fetch btw --delay 3.5s --incremental
```
