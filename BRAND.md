# OpenWarnings Brand & Visual Identity

**OpenWarnings** is an independent, media-agnostic (books-first) open content-warning specification, canonical taxonomy, and reproducible dataset pipeline. [OnShelf](https://onshelf.cc) ([source](https://github.com/jduncan-rva/onshelf)) is its reference consumer, not its parent product.

This document defines the mark, color system, surface hierarchy, typography, accessibility baseline, and editorial voice for [openwarnings.cc](https://openwarnings.cc/) ([docs](https://openwarnings.cc/docs/)) and any OpenWarnings documentation or companion interface.

> **Design thesis:** Quiet, archival, scholarly, and legible. OpenWarnings shares OnShelf's editorial discipline—restrained typography, hairline-ruled surfaces, and full light/dark parity—while using a distinct **Archival Cobalt** palette and geometric mark so it reads immediately as an independent open standard.

---

## 1. Visual Guardrails

OpenWarnings interfaces and brand assets **must not** use:

- **Pure black or pure white** (`#000000`, `#FFFFFF`, `#000`, or `#FFF`) for backgrounds, ink, borders, or mark artwork.
- **OnShelf's Bookcloth Pine** green as the brand primary accent.
- **Card-in-card nesting** (never place a recessed panel inside another recessed panel).
- **Decorative gradients, glassmorphism, glowing halos, or blur blobs.**
- **AI-sparkle icons, generic SaaS hype motifs, or alarmist censorship imagery** (no panic exclamation triangles, flashing alerts, or padlocks).

---

## 2. The Mark (`assets/mark.svg`)

The OpenWarnings mark—**The Indexed Folio**—pairs a rounded catalog frame (representing a structured, media-agnostic work record) with a centered swallowtail bookmark ribbon (representing a calm, factual annotation).

### Geometry (`viewBox="0 0 32 32"`)

All shapes are pure filled geometry on an integer `32×32` coordinate grid (no fragile hairline strokes) so the mark scales cleanly down to `16×16` browser tabs and up to display headers.

| Element | Geometry | Purpose |
| :--- | :--- | :--- |
| Background tile *(color/favicon variant)* | `x=0..32`, `y=0..32`, `rx=6` | Provides consistent contrast on busy browser tabs and app grids. |
| Catalog frame *(evenodd path)* | Outer `6..26` × `6..26` (`rx=3`); inner cutout `9..23` × `9..23` (`rx=1`) | `3px` solid frame wall representing a standardized record; `6px` clear margin to tile edge. |
| Bookmark ribbon | `M12 6 h8 v13 l-4 -4 l-4 4 V6 Z` | `8px`-wide swallowtail ribbon anchored to the top frame edge, `45°` V-notch to `(16, 15)`, `3px` side clearance, `4px` bottom clearance. |

### Color & Monochrome Variants

| Variant | Surface / Tile | Glyph | Use Case |
| :--- | :--- | :--- | :--- |
| **Primary color tile** (`assets/mark.svg`) | `#2B4C8C` (Archival Cobalt) | `#F7F8FC` | Favicons, light-theme headers, README badges, social avatars. |
| **Dark-theme header tile** *(inline SVG)* | `#8FB2F0` (`--ow-brand` dark) | `#141923` (`--ow-brand-on` dark) | Optional filled tile on dark headers where stronger figure-ground pop is desired. |
| **Monochrome glyph** *(no tile, inline SVG)* | Transparent | `currentColor` | Inline documentation headers, footers, print, single-ink contexts. |

Monochrome inline snippet (no background tile):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="24" height="24" role="img" aria-label="OpenWarnings">
  <title>OpenWarnings</title>
  <path fill="currentColor" fill-rule="evenodd" d="M9 6h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3Zm1 3a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1H10Z"/>
  <path fill="currentColor" d="M12 6h8v13l-4-4-4 4V6Z"/>
</svg>
```

### Usage Rules

- **Minimum size:** `16×16px` for favicons and compact inline indicators; `24×24px`–`32×32px` for site headers.
- **Clear space:** Maintain at least `0.25×` the mark width of unobstructed padding on every side.
- **Wordmark pairing:** Set `OpenWarnings` in `Figtree` (`600` weight, `-0.015em` tracking), never in all-caps, separated from the mark by `0.5em`–`0.65em`.
- **Do not:** Recolor the mark into semantic severity hues (`graphic` red, `moderate` copper, `minor` ochre), rotate or distort it, add drop shadows/gradients, or pair it with exclamation badges.

---

## 3. Color System

OpenWarnings maintains full **light and dark theme parity** driven by `prefers-color-scheme` with optional explicit overrides (`data-theme="light"` / `data-theme="dark"`).

### Hue Architecture

Every token role occupies a distinct region of the color wheel so the brand accent, all four severities, and all three work statuses stay separable at a glance—including side by side:

| Role | Family | Hue Band | Non-Color Distinction |
| :--- | :--- | :--- | :--- |
| **Brand accent** | Archival Cobalt | `~219°` | Links, focus rings, brand tile, primary actions only |
| **Severity: `graphic`** | Oxide Crimson | `~3°–5°` | `3/3` filled stepped meter + `Graphic` label |
| **Severity: `moderate`** | Burnt Copper | `~27°–31°` | `2/3` filled stepped meter + `Moderate` label |
| **Severity: `minor`** | Antique Ochre | `~46°–48°` | `1/3` filled stepped meter + `Minor` label |
| **Severity: `unknown`** | Dusk Slate-Plum | `~266°` | `0/3` / dotted `?` glyph + dashed hairline + `Unknown` label |
| **Status: `has_warnings`** | Harbor Slate-Teal | `~194°` | Solid hairline + list/note icon + *Warnings recorded* |
| **Status: `verified_none`** | Herbarium Sage | `~133°–134°` | Solid hairline + check-circle icon + *Reviewed, none found* |
| **Status: `unreviewed`** | Warm Stone *(low chroma)* | `~34°–37°` | **Dashed** hairline + hollow ring/dash icon + *Not yet reviewed* |

> **Why Harbor Slate-Teal for `has_warnings`?** A work with `warning_status: "has_warnings"` may carry only a single `minor` or `unknown` warning. Using calm slate-teal rather than red or amber reports the presence of records factually without implying severity.
>
> **Why Archival Cobalt for Brand?** Cobalt (`~219°`) stays clearly separate from OnShelf's **Bookcloth Pine** (deep forest green) and avoids colliding with any warm warning hue.

---

### Neutral, Surface & Brand Tokens

#### Light Theme (*Archival Rag Paper*)

| Token | Hex | Role | Contrast vs. Canvas / Panel / Overlay |
| :--- | :--- | :--- | :--- |
| `--ow-canvas` | `#F8F6F2` | Tier 0: flat page background | — |
| `--ow-surface` | `#F1EDE6` | Tier 1: recessed hairline panel | — |
| `--ow-overlay` | `#FCFBF8` | Tier 2: elevated overlay only | — |
| `--ow-border` | `#DDD7CC` | Quiet structural hairline | Subtle divider |
| `--ow-border-strong` | `#877F72` | Interactive control boundaries | `3.66` / `3.39` / `3.82` *(UI ≥ 3.0)* |
| `--ow-text` | `#1C1B19` | Primary ink | `15.94` / `14.75` / `16.63` |
| `--ow-text-secondary` | `#4A4640` | Secondary body & descriptions | `8.68` / `8.03` / `9.05` |
| `--ow-text-muted` | `#625C54` | Captions, metadata, timestamps | `6.12` / `5.66` / `6.39` |
| `--ow-brand` | `#2B4C8C` | Links, primary buttons, active nav, mark | `7.74` / `7.16` / `8.07` |
| `--ow-brand-hover` | `#1F3B70` | Hover/pressed brand state | `10.14` / `9.38` / `10.58` |
| `--ow-brand-soft` | `#E9EEF8` | Subtle active/selected brand wash | `--ow-brand` on soft: `7.18` |
| `--ow-brand-border` | `#B7C6E2` | Hairline border for active brand tint | Decorative hairline |
| `--ow-brand-on` | `#F7F8FC` | Ink on filled `--ow-brand` controls | On brand: `7.87` · On hover: `10.32` |
| `--ow-focus` | `#2B4C8C` | `:focus-visible` outline ring | `7.74` / `7.16` *(UI ≥ 3.0)* |

#### Dark Theme (*Late-Night Reading Room*)

| Token | Hex | Role | Contrast vs. Canvas / Panel / Overlay |
| :--- | :--- | :--- | :--- |
| `--ow-canvas` | `#141518` | Tier 0: flat page background | — |
| `--ow-surface` | `#1C1E23` | Tier 1: recessed hairline panel | — |
| `--ow-overlay` | `#23262D` | Tier 2: elevated overlay only | — |
| `--ow-border` | `#2B2E36` | Quiet structural hairline | Subtle divider |
| `--ow-border-strong` | `#6D7482` | Interactive control boundaries | `3.89` / `3.55` / `3.22` *(UI ≥ 3.0)* |
| `--ow-text` | `#EAE6DF` | Primary ink | `14.68` / `13.41` / `12.18` |
| `--ow-text-secondary` | `#BDB7AC` | Secondary body & descriptions | `9.16` / `8.36` / `7.60` |
| `--ow-text-muted` | `#9A948A` | Captions, metadata, timestamps | `6.07` / `5.54` / `5.03` |
| `--ow-brand` | `#8FB2F0` | Links, primary buttons, active nav | `8.52` / `7.78` / `7.06` |
| `--ow-brand-hover` | `#ADC7F5` | Hover/pressed brand state | `10.66` / `9.74` / `8.85` |
| `--ow-brand-soft` | `#1B2538` | Subtle active/selected brand wash | `--ow-brand` on soft: `7.16` |
| `--ow-brand-border` | `#364B73` | Hairline border for active brand tint | Decorative hairline |
| `--ow-brand-on` | `#141923` | Ink on filled `--ow-brand` controls | On brand: `8.21` · On hover: `10.28` |
| `--ow-focus` | `#8FB2F0` | `:focus-visible` outline ring | `8.52` / `7.78` *(UI ≥ 3.0)* |

---

### Semantic Severity Tokens (`SPEC.md` §4)

Every severity carries a muted background tint (`-bg`), hairline border (`-border`), and high-contrast foreground (`-fg`). All foregrounds clear **WCAG AA** (and AAA) against their own tint, the canvas, and Tier 1 panels.

#### Light Theme

| Severity | Precedence | `-bg` | `-border` | `-fg` | `fg/bg` | `fg/canvas` | `fg/surface` | Border Style |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `graphic` | `3` | `#F9EAE8` | `#D9A49E` | `#8B2620` | `7.50` | `8.12` | `7.51` | Solid `1px` |
| `moderate` | `2` | `#F8EFE4` | `#D9B694` | `#7C4212` | `6.98` | `7.36` | `6.80` | Solid `1px` |
| `minor` | `1` | `#F7F2E0` | `#CFC086` | `#5E4A08` | `7.62` | `7.91` | `7.32` | Solid `1px` |
| `unknown` | `0` | `#F1EEF5` | `#BEB5CA` | `#4F4063` | `8.14` | `8.66` | `8.01` | Dashed `1px` |

#### Dark Theme

| Severity | Precedence | `-bg` | `-border` | `-fg` | `fg/bg` | `fg/canvas` | `fg/surface` | Border Style |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `graphic` | `3` | `#2B1817` | `#6B332E` | `#F0A39C` | `8.37` | `9.06` | `8.28` | Solid `1px` |
| `moderate` | `2` | `#2A1F14` | `#664728` | `#E6B480` | `8.59` | `9.74` | `8.90` | Solid `1px` |
| `minor` | `1` | `#262213` | `#5D5224` | `#DEC976` | `9.63` | `11.06` | `10.10` | Solid `1px` |
| `unknown` | `0` | `#221E29` | `#514563` | `#C9B9DE` | `8.93` | `9.98` | `9.11` | Dashed `1px` |

---

### Semantic Work Status Tokens (`SPEC.md` §5)

Work statuses communicate review state explicitly and must never blur into severity colors or imply that unreviewed works are safe.

#### Light Theme

| `warning_status` | Recommended Label | `-bg` | `-border` | `-fg` | `fg/bg` | `fg/canvas` | `fg/surface` | Border Style |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `has_warnings` | Warnings recorded | `#E9F1F3` | `#A5BFC7` | `#214E5C` | `7.94` | `8.43` | `7.79` | Solid `1px` |
| `verified_none` | Reviewed, none found | `#EBF2EC` | `#A9C2AD` | `#2A5434` | `7.63` | `8.05` | `7.45` | Solid `1px` |
| `unreviewed` | Not yet reviewed | `#F2EFEA` | `#BDB6AA` | `#554F47` | `7.05` | `7.50` | `6.93` | Dashed `1px` |

#### Dark Theme

| `warning_status` | Recommended Label | `-bg` | `-border` | `-fg` | `fg/bg` | `fg/canvas` | `fg/surface` | Border Style |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `has_warnings` | Warnings recorded | `#152328` | `#33535E` | `#94C8D8` | `8.84` | `10.01` | `9.14` | Solid `1px` |
| `verified_none` | Reviewed, none found | `#17241A` | `#35573D` | `#9AD0A6` | `9.16` | `10.39` | `9.49` | Solid `1px` |
| `unreviewed` | Not yet reviewed | `#202124` | `#4D4F56` | `#BDB8B0` | `8.16` | `9.26` | `8.45` | Dashed `1px` |

---

### Reference CSS Custom Properties

```css
:root {
  color-scheme: light;

  /* Surfaces & borders */
  --ow-canvas: #F8F6F2;
  --ow-surface: #F1EDE6;
  --ow-overlay: #FCFBF8;
  --ow-border: #DDD7CC;
  --ow-border-strong: #877F72;
  --ow-overlay-shadow: 0 8px 24px rgba(28, 27, 25, 0.12), 0 1px 3px rgba(28, 27, 25, 0.08);

  /* Ink */
  --ow-text: #1C1B19;
  --ow-text-secondary: #4A4640;
  --ow-text-muted: #625C54;

  /* Brand (Archival Cobalt) */
  --ow-brand: #2B4C8C;
  --ow-brand-hover: #1F3B70;
  --ow-brand-soft: #E9EEF8;
  --ow-brand-border: #B7C6E2;
  --ow-brand-on: #F7F8FC;
  --ow-focus: #2B4C8C;

  /* Severities */
  --ow-sev-graphic-bg: #F9EAE8;
  --ow-sev-graphic-border: #D9A49E;
  --ow-sev-graphic-fg: #8B2620;

  --ow-sev-moderate-bg: #F8EFE4;
  --ow-sev-moderate-border: #D9B694;
  --ow-sev-moderate-fg: #7C4212;

  --ow-sev-minor-bg: #F7F2E0;
  --ow-sev-minor-border: #CFC086;
  --ow-sev-minor-fg: #5E4A08;

  --ow-sev-unknown-bg: #F1EEF5;
  --ow-sev-unknown-border: #BEB5CA;
  --ow-sev-unknown-fg: #4F4063;

  /* Work statuses */
  --ow-status-has-warnings-bg: #E9F1F3;
  --ow-status-has-warnings-border: #A5BFC7;
  --ow-status-has-warnings-fg: #214E5C;

  --ow-status-verified-none-bg: #EBF2EC;
  --ow-status-verified-none-border: #A9C2AD;
  --ow-status-verified-none-fg: #2A5434;

  --ow-status-unreviewed-bg: #F2EFEA;
  --ow-status-unreviewed-border: #BDB6AA;
  --ow-status-unreviewed-fg: #554F47;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;

    --ow-canvas: #141518;
    --ow-surface: #1C1E23;
    --ow-overlay: #23262D;
    --ow-border: #2B2E36;
    --ow-border-strong: #6D7482;
    --ow-overlay-shadow: 0 12px 32px rgba(8, 9, 12, 0.55), 0 1px 3px rgba(8, 9, 12, 0.45);

    --ow-text: #EAE6DF;
    --ow-text-secondary: #BDB7AC;
    --ow-text-muted: #9A948A;

    --ow-brand: #8FB2F0;
    --ow-brand-hover: #ADC7F5;
    --ow-brand-soft: #1B2538;
    --ow-brand-border: #364B73;
    --ow-brand-on: #141923;
    --ow-focus: #8FB2F0;

    --ow-sev-graphic-bg: #2B1817;
    --ow-sev-graphic-border: #6B332E;
    --ow-sev-graphic-fg: #F0A39C;

    --ow-sev-moderate-bg: #2A1F14;
    --ow-sev-moderate-border: #664728;
    --ow-sev-moderate-fg: #E6B480;

    --ow-sev-minor-bg: #262213;
    --ow-sev-minor-border: #5D5224;
    --ow-sev-minor-fg: #DEC976;

    --ow-sev-unknown-bg: #221E29;
    --ow-sev-unknown-border: #514563;
    --ow-sev-unknown-fg: #C9B9DE;

    --ow-status-has-warnings-bg: #152328;
    --ow-status-has-warnings-border: #33535E;
    --ow-status-has-warnings-fg: #94C8D8;

    --ow-status-verified-none-bg: #17241A;
    --ow-status-verified-none-border: #35573D;
    --ow-status-verified-none-fg: #9AD0A6;

    --ow-status-unreviewed-bg: #202124;
    --ow-status-unreviewed-border: #4D4F56;
    --ow-status-unreviewed-fg: #BDB8B0;
  }
}

:root[data-theme="dark"] {
  color-scheme: dark;
  /* Repeat the dark token values above for manual theme switching. */
}
```

---

## 4. Three-Tier Surface Hierarchy & Geometry

Every screen uses at most three surface tiers:

1. **Tier 0 — Canvas (`--ow-canvas`):** Flat page ground. No shadow, no full-bleed tinted hero slabs.
2. **Tier 1 — Recessed Hairline Panel (`--ow-surface` + `1px solid var(--ow-border)`):** Grouping for taxonomy rows, code blocks, callouts, interactive demos, and documentation tables. **No shadow.** **Never nest a Tier 1 panel inside another Tier 1 panel**—use whitespace or single horizontal hairline rules (`border-top: 1px solid var(--ow-border)`) to subdivide content within a panel.
3. **Tier 2 — Elevated Overlay (`--ow-overlay` + `1px solid var(--ow-border)` + `--ow-overlay-shadow`):** Reserved **strictly** for floating layers—provenance popovers, dialogs/drawers, dropdown menus, and search palettes.

**Corner radii:**
- `4px` — Inline badges, warning chips, keyboard hints, code spans.
- `6px` — Buttons, form inputs, mark tile.
- `8px` — Tier 1 panels and Tier 2 overlays.

---

## 5. Typography

OpenWarnings uses the same quiet three-font editorial stack as OnShelf. **All webfonts must be self-hosted as WOFF2 files** with `font-display: swap`—never load fonts from Google Fonts or any external CDN.

| Role | Family | Fallback Stack | Weights | Typical Use |
| :--- | :--- | :--- | :--- | :--- |
| **Editorial Serif** | `Literata` | `Georgia, Cambria, "Times New Roman", serif` | `400`, `500`, `600` (+ italic) | Page titles (`h1`), editorial section headings (`h2`), lead statements, book/work titles inside examples |
| **UI Sans** | `Figtree` | `system-ui, -apple-system, "Segoe UI", sans-serif` | `400`, `500`, `600` | Navigation, body copy, documentation prose, buttons, inputs, tables, severity/status badges, wordmark |
| **Monospace** | `JetBrains Mono` | `ui-monospace, "SFMono-Regular", Menlo, monospace` | `400`, `500` | Canonical `<domain>.<slug>` IDs, `ow:...` work IDs, ISBNs, SQL/CLI snippets, `manifest.json` keys, SHA-256 digests |

### Scale & Rhythm

- **Base body:** `1rem` (`16px`) `Figtree`, `line-height: 1.6`, maximum prose measure `62ch–70ch`.
- **Page title (`h1`):** `clamp(1.875rem, 3.2vw, 2.5rem)` `Literata` `500`, `line-height: 1.15`, `letter-spacing: -0.02em`.
- **Section heading (`h2`):** `clamp(1.375rem, 2.2vw, 1.75rem)` `Literata` `500`, `line-height: 1.25`, `letter-spacing: -0.015em`.
- **Subheading (`h3`):** `1.0625rem`–`1.125rem` `Figtree` `600`, `line-height: 1.35`.
- **Metadata & badges:** `0.8125rem` (`13px`) `Figtree` `500` (never smaller than `12px` for readable labels).
- **Code & identifiers:** `0.875em` relative `JetBrains Mono`, `font-variant-ligatures: none` for canonical IDs and checksums.
- **Numerals:** Use `font-variant-numeric: tabular-nums` for release years, precedence columns, counts, and tables.

---

## 6. Accessibility & Motion

- **Contrast floor:** Meet WCAG 2.1 AA minimum across both themes (`≥ 4.5:1` for normal text, `≥ 3.0:1` for large text, focus rings, and interactive control borders). All OpenWarnings text and semantic foreground tokens exceed `5.0:1` across canvas, panel, and overlay surfaces.
- **Never rely on color alone:**
  - Pair every **severity** chip with both a text label and a stepped 3-bar meter (`graphic`: 3/3 filled, `moderate`: 2/3, `minor`: 1/3, `unknown`: hollow/dotted `?`).
  - Pair every **work status** chip with both a text label, a distinct icon (`has_warnings`: list/flag, `verified_none`: check-circle, `unreviewed`: hollow ring/dash), and border style (**solid** for reviewed/recorded states, **dashed** for `unreviewed` and `unknown`).
- **Focus visibility:** Keep crisp keyboard focus indicators on all interactive elements—`outline: 2px solid var(--ow-focus); outline-offset: 2px;` on `:focus-visible`. Never suppress outlines without a higher-contrast replacement.
- **Semantics & keyboard:** Provide a skip-to-content link, logical heading order, landmark elements (`<header>`, `<nav>`, `<main>`, `<footer>`), accessible names on icon-only controls (`aria-label`), `<title>` on meaningful inline SVGs, and `aria-hidden="true"` on decorative icons.
- **Motion:** Transitions are limited to brief state feedback (`120–180ms`, `opacity`/`color`/`border-color`/`transform`). Honor `@media (prefers-reduced-motion: reduce)` by disabling non-essential transitions and animations. No autoplay media, parallax, or attention-seeking loops.

---

## 7. Editorial Voice & *Absence ≠ Safe* Guidelines

OpenWarnings speaks like a careful librarian or standards editor: **plain-language, factual, calm, spoiler-free, and use-case-first.**

### Principles

1. **Use-case first, machinery second:** Lead with why readers, authors, librarians, and app builders need structured, spoiler-free content warnings with provenance—then explain the schema, CLI, or SQLite artifact.
2. **Factual and neutral:** Describe what is present, its assessed severity (`graphic`, `moderate`, `minor`, `unknown`), and which source asserts it. Do not editorialize, shame, moralize, or issue content ratings.
3. **Spoiler-free by default:** Keep warning notes concise and structural (respecting the `240`-byte note cap in `CONTRIBUTING.md`). Hide plot twists, character names, and ending details behind explicit user action or omit them entirely.
4. **Honest provenance & licensing:** Attribute sources accurately (`btw`, `openlibrary`, `community`). Never imply closed-ToS platforms (The StoryGraph, Hardcover, DoesTheDogDie, Romance.io, Trigger Warning Database, Common Sense Media) endorse OpenWarnings or supply its published dataset.
5. **Zero fabricated metrics or quotes:** Never invent download counts, user counts, testimonials, press quotes, or unverifiable percentages. Only cite figures directly grounded in the repository or a published `manifest.json`.

### *Absence ≠ Safe* Copy Rules (`SPEC.md` §5 & `USAGE.md`)

| `warning_status` | Approved Copy | Forbidden Copy |
| :--- | :--- | :--- |
| `has_warnings` | *"Warnings recorded"*, *"Has warnings"*, or the explicit list of canonical warning labels with severity and source link. | *"Unsafe"*, *"Inappropriate"*, *"Triggering book"*, *"Avoid"* |
| `verified_none` | *"Reviewed, none found"*, *"No content warnings reported (reviewed)"* — scoped to the OpenWarnings taxonomy. | *"Guaranteed safe"*, *"100% trigger-free"*, *"Completely harmless"* |
| `unreviewed` *(or missing work)* | *"Not yet reviewed"*, *"No warnings recorded"* (or omit warning badges entirely). | *"Safe"*, *"Clean"*, *"Trigger-free"*, *"All clear"*, *"Kid-safe"*, *"No warnings"* (unqualified) |

### Before & After Examples

| Avoid (Hype / Spoiler / Unsafe) | Prefer (OpenWarnings Voice) |
| :--- | :--- |
| *"AI-powered trigger protection that keeps every reader safe."* | *"Open, factual content warnings with severity, provenance, and clear review status."* |
| *"No warnings — this book is totally clean and trigger-free!"* | *"Not yet reviewed. No warnings are recorded for this work."* |
| *"Safe read! Zero triggers."* *(for `verified_none`)* | *"Reviewed, none found. A contributor reviewed this work and found no canonical warnings."* |
| *"Warning: the narrator's dog dies in the final chapter!"* | *"Animal death (`animals.death`) · Moderate · Spoiler flag · Source: `community`"* |
| *"Trusted by thousands of readers and indie authors."* | *"An open v0.1 specification and CC0 taxonomy with a zero-CGO Go validator and OnShelf as its reference consumer."* |

---

## 8. Licensing

Consistent with [`README.md`](README.md):

- **`BRAND.md` & documentation:** `CC0-1.0`
- **Specification, taxonomy & schemas (`SPEC.md`, `USAGE.md`, `taxonomy/`, `schema/`):** `CC0-1.0`
- **Code & CLI (`cmd/`, `internal/`, `Makefile`, `.github/`):** `MIT` ([`LICENSE`](LICENSE))
