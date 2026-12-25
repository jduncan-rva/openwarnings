# OpenWarnings

> Spoiler-free content warnings with honest provenance.

OpenWarnings is an independent, media-agnostic, books-first (`v0.1`) open content-warning specification and `CC0-1.0` canonical taxonomy. It helps readers, authors, librarians, and independent apps describe what a work contains without plot twists, vague labels, or confusing unreviewed works with reviewed ones.

- Canonical taxonomy: **12 domains**, **193 warnings** (`v0.1.0`, [`/data/taxonomy.json`](/data/taxonomy.json))
- Source taxonomy: [`taxonomy/taxonomy.yaml`](https://github.com/jduncan-rva/openwarnings/blob/main/taxonomy/taxonomy.yaml)
- Reference consumer: [OnShelf](https://onshelf.cc) ([source](https://github.com/jduncan-rva/onshelf), independent consumer, not parent product)

## Example Warning Card States

### 1. Warnings recorded (`has_warnings`) — *Dracula* (Bram Stoker, 1897)

From the repository example (`contributions/books/example.yaml`). Identifiers: Open Library `OL85892W`, ISBN-13 `9780141439846`, Wikidata `Q41542`. Provenance: community contribution, `CC0-1.0`, updated `2026-12-24`.

| Warning | Canonical ID | Severity | Spoiler |
| --- | --- | --- | --- |
| Blood and gore | `violence.blood-gore` | `moderate` | No |
| Murder | `violence.murder` | `moderate` | No |
| Stalking | `violence.stalking` | `moderate` | No |
| Psychiatric hospitalization | `mental-health.psychiatric-hospitalization` | `moderate` | No |
| Death | `death-grief.death` | `moderate` | No |
| Animal death | `animals.death` | `minor` | No |

### 2. Reviewed, none found (`verified_none`) — *Quiet Harbor Almanac* (illustrative sample)

Fictional sample title, not a real book. A reviewer checked the complete work against the OpenWarnings taxonomy and found no applicable canonical warnings. Scoped strictly to the canonical taxonomy — never described as guaranteed safe or trigger-free.

### 3. Not yet reviewed (`unreviewed`) — *Unlisted Folio* (illustrative sample)

Fictional sample title, not a real book. No warnings are recorded for this work yet. Unreviewed never means free of sensitive content.

## Who It Serves

- **Readers:** Check what a book contains before starting, with clear severity levels (`minor`, `moderate`, `graphic`, `unknown`) and spoiler-free labels.
- **Authors & Publishers:** Submit accurate, spoiler-free notes for your own works under `CC0-1.0` using canonical IDs reusable across supporting apps.
- **Reading Apps & Self-Hosted Libraries:** Adopt a neutral open standard (with [OnShelf](https://onshelf.cc) as the live reference consumer), normalize a reader's own exports locally into canonical IDs, and offer optional in-app submission via [contribute.openwarnings.cc](https://contribute.openwarnings.cc).
- **Community Curators & Librarians:** Propose clearer labels, regional aliases, and parent rollups (for example, `animals.dog-death` rolling up to `animals.death`). Books-first in `v0.1`, structured to expand cleanly to audiobooks, film, TV, games, and podcasts.

## Honesty, Provenance & Licensing

- **Spoiler-free by default:** Labels describe presence and severity concisely without revealing plot twists or endings.
- **Absence ≠ Safe:** Every work carries an explicit review state (`has_warnings`, `verified_none`, or `unreviewed`). Unreviewed works are never presented as safe, clean, or trigger-free.
- **No closed-ToS scraping:** Closed platforms — The StoryGraph, Hardcover, DoesTheDogDie, Romance.io, Trigger Warning Database, and Common Sense Media — are never scraped or redistributed, and none of them endorse OpenWarnings or supply its published dataset.
- **Licensing:**
  - Specification, taxonomy, schemas & documentation: `CC0-1.0`
  - Direct community contributions (`community`): `CC0-1.0`
  - Upstream open-licensed sources: Book Trigger Warnings (`btw`, `GFDL-1.3-or-later`, factual assertions only) and Open Library (`openlibrary`, `CC0-1.0` identifiers)
  - Code & validation tooling: `MIT`

## Links

- [Documentation](/docs/)
- [Submit a warning](https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml)
- [Propose a taxonomy term](https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml)
- [GitHub repository](https://github.com/jduncan-rva/openwarnings)
- [Specification (`SPEC.md`)](https://github.com/jduncan-rva/openwarnings/blob/main/SPEC.md)
- [Usage guide (`USAGE.md`)](https://github.com/jduncan-rva/openwarnings/blob/main/USAGE.md)
- [Brand & editorial guidelines (`BRAND.md`)](https://github.com/jduncan-rva/openwarnings/blob/main/BRAND.md)
- [`llms.txt`](/llms.txt)
