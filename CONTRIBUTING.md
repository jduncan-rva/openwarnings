# Contributing to OpenWarnings

Thank you for helping build an open, factual, reusable content-warning dataset. See the published [contributors guide](https://openwarnings.cc/docs/contributors/) and [authors guide](https://openwarnings.cc/docs/authors/) on [openwarnings.cc](https://openwarnings.cc/).

## Ways to Contribute

1. **Add or update warnings for a work** via a YAML file under `contributions/<media_type>/` (see [`contributions/README.md`](contributions/README.md)), by opening a [**Submit content warning**](https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml) issue, or via the optional app-to-server intake API at [contribute.openwarnings.cc](https://contribute.openwarnings.cc). Authors submitting warnings for their own books are especially welcome.
2. **Propose taxonomy improvements** in [`taxonomy/taxonomy.yaml`](taxonomy/taxonomy.yaml) — new canonical slugs, aliases, UK/US spelling variants, or `parent` relationships — via PR or the [**Propose taxonomy change**](https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml) issue form.
3. **Improve parsers, resolvers, and tooling** under `internal/` and `cmd/openwarnings/`.

## Licensing Requirement

All direct contributions under `contributions/`, `taxonomy/`, `schema/`, and documentation are dedicated to the public domain under **CC0-1.0**. Code changes are licensed under **MIT** ([`LICENSE`](LICENSE)).

- **Do not copy prose or warning lists** from closed-ToS sites (The StoryGraph, Hardcover, DoesTheDogDie, Romance.io, Trigger Warning Database, Common Sense Media). Record factual observations from works you have read/authored, or from openly licensed sources allowed by [`SPEC.md`](SPEC.md) §8.

## Editorial Guidelines

- **Keep notes factual and spoiler-free:** Optional `note` fields are capped at 240 bytes. Describe presence/scope concisely without giving away plot twists, character identities, or ending spoilers.
- **Severity scale (aligned with The StoryGraph):**
  - `graphic` — Explicit, detailed, intense, or central depiction.
  - `moderate` — Clearly present and notable, without being graphic.
  - `minor` — Brief mention, implied, off-page, or background element.
  - `unknown` — Present, severity not assessed.
- **High bar for `verified_none: true`:** Only set `verified_none: true` when you have read or reviewed the complete work and confirmed that **none** of the canonical warnings in `taxonomy/taxonomy.yaml` apply. When in doubt, omit `verified_none` so the work remains `unreviewed`.
- **Strong identifiers help everyone:** For books, include `openlibrary_work`, `isbn13`, and/or `wikidata` when known so downstream apps match reliably across editions.

## Taxonomy Rules

- **2-level lowercase IDs:** `<domain>.<slug>` (letters, digits, hyphens only).
- **Immutability:** Never rename or delete a published warning ID. Retire obsolete slugs with `deprecated: true` and `replaced_by: "<new-id>"`.
- **Zero alias collisions:** Every normalized canonical label and alias must be globally unique across non-deprecated warnings. `openwarnings validate` enforces this automatically.
- **Media applicability:** Omit `media_types` for universal warnings; set explicit `media_types` only when a warning is specific to certain media (e.g., `flashing-lights` for visual media).

## Checks Before Opening a PR

```sh
make test
go run ./cmd/openwarnings validate
node --test site/test/*.test.mjs && node site/scripts/validate.mjs
```

These commands run in CI on every pull request and must pass cleanly.
