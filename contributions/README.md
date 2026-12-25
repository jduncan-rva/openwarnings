# Direct Contributions

All direct contributions under `contributions/` are dedicated to the public domain under **CC0-1.0** so they can be freely redistributed across OpenWarnings releases and downstream applications.

## Layout

Place one YAML file per work inside `contributions/<media_type>/` (e.g. `contributions/books/dracula-bram-stoker.yaml`).

## Format

```yaml
media_type: book
title: Dracula
creators:
  - name: Bram Stoker
    role: author
release_year: 1897
identifiers:
  openlibrary_work:
    - OL85892W
  isbn13:
    - "9780141439846"
  wikidata:
    - Q41542
# Optional: set verified_none: true ONLY when you have reviewed the full work
# and confirmed none of the canonical warnings apply. Leave false/omitted otherwise.
verified_none: false
warnings:
  - id: violence.blood-gore
    severity: moderate   # minor | moderate | graphic | unknown
    spoiler: false
    updated_at: "2026-12-24T00:00:00Z"
    note: ""             # optional brief, spoiler-free factual context (<= 240 chars)
```

Run `go run ./cmd/openwarnings validate` before opening a pull request.
