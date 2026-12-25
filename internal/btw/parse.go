package btw

import (
	"html"
	"regexp"
	"strconv"
	"strings"

	"github.com/jduncan-rva/openwarnings/internal/model"
)

const (
	SourceID      = "btw"
	SourceName    = "Book Trigger Warnings"
	SourceBaseURL = "https://www.booktriggerwarnings.com"
	SourceLicense = "GFDL-1.3-or-later"
)

type RawWarning struct {
	Label    string `json:"label"`
	Severity string `json:"severity"`
	Spoiler  bool   `json:"spoiler"`
}

type RawRecord struct {
	PageID          int          `json:"page_id"`
	Title           string       `json:"title"`
	Authors         []string     `json:"authors"`
	ReleaseYear     int          `json:"release_year,omitempty"`
	SourceURL       string       `json:"source_url"`
	SourceRev       string       `json:"source_rev"`
	SourceUpdatedAt string       `json:"source_updated_at"`
	IngestedAt      string       `json:"ingested_at"`
	Warnings        []RawWarning `json:"warnings"`
}

var (
	infoBoxFieldRE     = regexp.MustCompile(`(?m)^\s*\|\s*([a-zA-Z0-9_]+)\s*=\s*(.*?)\s*$`)
	yearRE             = regexp.MustCompile(`\b(1[5-9]\d{2}|20\d{2})\b`)
	wikiLinkRE         = regexp.MustCompile(`\[\[([^\]|]+)(?:\|([^\]]+))?\]\]`)
	extLinkRE          = regexp.MustCompile(`\[https?://[^\s\]]+(?:\s+([^\]]+))?\]`)
	collapsibleDivRE   = regexp.MustCompile(`(?is)<div[^>]*mw-collapsible[^>]*>(.*?)</div>`)
	collapsibleUnclRE  = regexp.MustCompile(`(?im)<div[^>]*mw-collapsible[^>]*>.*$`)
	htmlTagRE          = regexp.MustCompile(`<[^>]+>`)
	refTagRE           = regexp.MustCompile(`(?is)<ref[^>]*>.*?</ref>|<ref[^>]*/?>`)
	commentRE          = regexp.MustCompile(`(?s)<!--.*?-->`)
	blockquoteRE       = regexp.MustCompile(`(?is)<blockquote[^>]*>(.*?)</?blockquote>`)
	boldItalicRE       = regexp.MustCompile(`'{2,5}`)
	parenRE            = regexp.MustCompile(`\(([^)]*)\)`)
	spacedDashRE       = regexp.MustCompile(`\s+[-–—]\s+`)
	headingTWRE        = regexp.MustCompile(`(?im)^==\s*(?:trigger|content)\s+warnings?\s*==\s*$`)
	nextH2RE           = regexp.MustCompile(`(?m)^==[^=]`)
	authorBlockRE      = regexp.MustCompile(`(?im)^===\s*author[- ]provided.*===\s*$`)
	spoilerMarkerRE    = regexp.MustCompile(`(?i)\bspoiler`)
	emptyTWRE          = regexp.MustCompile(`(?i)(no\s+(?:trigger|content)\s+warnings?\s+have\s+been\s+added|click\s+on\s+the\s+edit\s+button|none\s+added\s+yet|n/?a\b)`)
	proseStartPrefixes = []string{
		"this book",
		"this story",
		"this novel",
		"the two main",
		"if you ",
		"please ",
		"happy reading",
		"xx-",
		"content warning",
		"trigger warning",
		"there may be",
		"to view more details",
	}
	leadingQualifiers = []struct {
		prefix string
		sev    string
	}{
		{"references to ", model.SeverityMinor},
		{"reference to ", model.SeverityMinor},
		{"mentions of ", model.SeverityMinor},
		{"mention of ", model.SeverityMinor},
		{"themes of ", ""},
		{"brief ", model.SeverityMinor},
		{"minor ", model.SeverityMinor},
		{"mild ", model.SeverityMinor},
		{"past ", ""},
	}
)

// ParseWikitext extracts strictly factual book metadata and warning labels from
// a BookTriggerWarnings MediaWiki page. Returns ok=false for spam or non-book pages
// lacking a valid {{InfoBox}} with non-empty title and author fields.
func ParseWikitext(pageID int, wikiTitle, revID, sourceUpdatedAt, ingestedAt, content string) (RawRecord, bool) {
	infoBody, ok := extractInfoBox(content)
	if !ok {
		return RawRecord{}, false
	}
	fields := parseInfoBoxFields(infoBody)
	title := cleanWikiText(fields["title"])
	authorRaw := cleanWikiText(fields["author"])
	if title == "" {
		return RawRecord{}, false
	}
	authors := splitAuthors(authorRaw)
	if len(authors) == 0 {
		// Fall back to authors field if present; otherwise reject non-book/incomplete pages.
		authors = splitAuthors(cleanWikiText(fields["authors"]))
		if len(authors) == 0 {
			return RawRecord{}, false
		}
	}

	var releaseYear int
	if m := yearRE.FindStringSubmatch(fields["published"]); len(m) == 2 {
		if y, err := strconv.Atoi(m[1]); err == nil {
			releaseYear = y
		}
	}

	warnings := parseWarningsSection(content)
	pageURL := SourceBaseURL + "/" + strings.ReplaceAll(wikiTitle, " ", "_")

	return RawRecord{
		PageID:          pageID,
		Title:           title,
		Authors:         authors,
		ReleaseYear:     releaseYear,
		SourceURL:       pageURL,
		SourceRev:       revID,
		SourceUpdatedAt: sourceUpdatedAt,
		IngestedAt:      ingestedAt,
		Warnings:        warnings,
	}, true
}

func extractInfoBox(content string) (string, bool) {
	lower := strings.ToLower(content)
	start := strings.Index(lower, "{{infobox")
	if start < 0 {
		return "", false
	}
	depth := 0
	for i := start; i < len(content)-1; i++ {
		if content[i] == '{' && content[i+1] == '{' {
			depth++
			i++
			continue
		}
		if content[i] == '}' && content[i+1] == '}' {
			depth--
			i++
			if depth == 0 {
				return content[start+2 : i-1], true
			}
		}
	}
	return "", false
}

func parseInfoBoxFields(body string) map[string]string {
	out := make(map[string]string)
	for _, m := range infoBoxFieldRE.FindAllStringSubmatch(body, -1) {
		k := strings.ToLower(strings.TrimSpace(m[1]))
		v := strings.TrimSpace(m[2])
		if k != "" && v != "" {
			out[k] = v
		}
	}
	return out
}

func splitAuthors(raw string) []string {
	if raw == "" {
		return nil
	}
	raw = strings.ReplaceAll(raw, "<br/>", ",")
	raw = strings.ReplaceAll(raw, "<br />", ",")
	raw = strings.ReplaceAll(raw, "<br>", ",")
	raw = strings.ReplaceAll(raw, " and ", ",")
	raw = strings.ReplaceAll(raw, " & ", ",")
	var out []string
	for _, part := range strings.Split(raw, ",") {
		p := strings.TrimSpace(cleanWikiText(part))
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

func parseWarningsSection(content string) []RawWarning {
	loc := headingTWRE.FindStringIndex(content)
	if loc == nil {
		return nil
	}
	rest := content[loc[1]:]
	if next := nextH2RE.FindStringIndex(rest); next != nil {
		rest = rest[:next[0]]
	}
	rest = commentRE.ReplaceAllString(rest, "")
	rest = refTagRE.ReplaceAllString(rest, "")

	var warnings []RawWarning
	// Extract any <blockquote> blocks first so inline explicit/non-explicit lists
	// are parsed with severity context and not re-parsed as prose.
	restWithoutQuotes := blockquoteRE.ReplaceAllStringFunc(rest, func(match string) string {
		inner := blockquoteRE.FindStringSubmatch(match)
		if len(inner) == 2 {
			warnings = append(warnings, parseBlockquoteWarnings(inner[1])...)
		}
		return "\n"
	})

	// Drop author-provided intro lines outside blockquotes that are just link boilerplate.
	currentSpoiler := false
	currentSeverity := model.SeverityUnknown
	for _, rawLine := range strings.Split(restWithoutQuotes, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "===") {
			lower := strings.ToLower(line)
			currentSpoiler = strings.Contains(lower, "spoiler")
			currentSeverity = model.SeverityUnknown
			if strings.Contains(lower, "author-provided") || strings.Contains(lower, "author provided") {
				// Author-provided intro sentence immediately follows; keep default severity.
			}
			continue
		}
		if authorBlockRE.MatchString(line) {
			continue
		}
		// Skip prose lines like "The following content warnings are listed on the author's website:".
		if !strings.HasPrefix(line, "*") && !strings.HasPrefix(line, "•") && !strings.HasPrefix(line, "·") {
			if strings.HasPrefix(strings.ToLower(line), "the following ") || strings.HasPrefix(strings.ToLower(line), "these warnings ") {
				continue
			}
			// Check severity header lines such as "'''explicit:'''"
			if sev, ok := parseSeverityHeading(line); ok {
				currentSeverity = sev
				continue
			}
			if emptyTWRE.MatchString(line) {
				continue
			}
			continue
		}

		item := strings.TrimLeft(line, "*•· \t")
		// Some pages separate multiple warnings on a single bullet line using • or ·.
		for _, piece := range splitBulletLine(item) {
			if w, ok := cleanWarningItem(piece, currentSeverity, currentSpoiler); ok {
				warnings = append(warnings, w)
			}
		}
	}

	return dedupeRawWarnings(warnings)
}

func parseBlockquoteWarnings(block string) []RawWarning {
	var out []RawWarning
	severity := model.SeverityUnknown
	for _, rawLine := range strings.Split(block, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if sev, remainder, ok := splitSeverityPrefix(line); ok {
			severity = sev
			if strings.TrimSpace(remainder) == "" {
				continue
			}
			line = remainder
		}
		if isProseLine(line) {
			continue
		}
		for _, piece := range splitBlockquoteItems(line) {
			if w, ok := cleanWarningItem(piece, severity, false); ok {
				out = append(out, w)
			}
		}
	}
	return out
}

func isProseLine(line string) bool {
	cleaned := strings.TrimSpace(cleanWikiText(line))
	if cleaned == "" {
		return true
	}
	lower := strings.ToLower(cleaned)
	for _, prefix := range proseStartPrefixes {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	if strings.HasSuffix(cleaned, "!") {
		return true
	}
	if strings.Contains(cleaned, ". ") || strings.Contains(cleaned, "! ") || strings.Contains(cleaned, "? ") {
		return true
	}
	return false
}

func splitBlockquoteItems(line string) []string {
	line = strings.ReplaceAll(line, "<br/>", "•")
	line = strings.ReplaceAll(line, "<br />", "•")
	line = strings.ReplaceAll(line, "<br>", "•")
	line = strings.TrimLeft(line, "* \t")
	if strings.ContainsAny(line, "•·") {
		line = strings.ReplaceAll(line, "·", "•")
		return strings.Split(line, "•")
	}
	if strings.Count(line, ",") >= 2 {
		parts := strings.Split(line, ",")
		out := make([]string, 0, len(parts)+1)
		for i, p := range parts {
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			if i == len(parts)-1 {
				// Handle trailing "X and Y" in comma-separated lists.
				if strings.HasPrefix(strings.ToLower(p), "and ") {
					p = strings.TrimSpace(p[4:])
				} else if idx := strings.LastIndex(strings.ToLower(p), " and "); idx > 0 {
					out = append(out, strings.TrimSpace(p[:idx]))
					p = strings.TrimSpace(p[idx+5:])
				}
			}
			if p != "" {
				out = append(out, p)
			}
		}
		return out
	}
	return []string{line}
}

func parseSeverityHeading(line string) (string, bool) {
	sev, rest, ok := splitSeverityPrefix(line)
	if ok && strings.TrimSpace(rest) == "" {
		return sev, true
	}
	return "", false
}

func splitSeverityPrefix(line string) (string, string, bool) {
	cleaned := strings.TrimSpace(boldItalicRE.ReplaceAllString(line, ""))
	cleaned = strings.TrimSpace(htmlTagRE.ReplaceAllString(cleaned, ""))
	lower := strings.ToLower(cleaned)
	for _, prefix := range []struct {
		key string
		sev string
	}{
		{"non-explicit:", model.SeverityMinor},
		{"non explicit:", model.SeverityMinor},
		{"minor:", model.SeverityMinor},
		{"brief:", model.SeverityMinor},
		{"moderate:", model.SeverityModerate},
		{"explicit:", model.SeverityGraphic},
		{"graphic:", model.SeverityGraphic},
		{"major:", model.SeverityGraphic},
	} {
		if strings.HasPrefix(lower, prefix.key) {
			return prefix.sev, strings.TrimSpace(cleaned[len(prefix.key):]), true
		}
	}
	return "", "", false
}

func splitBulletLine(line string) []string {
	line = strings.ReplaceAll(line, "<br/>", "•")
	line = strings.ReplaceAll(line, "<br />", "•")
	line = strings.ReplaceAll(line, "<br>", "•")
	if strings.ContainsAny(line, "•·") {
		line = strings.ReplaceAll(line, "·", "•")
		return strings.Split(line, "•")
	}
	return []string{line}
}

func cleanWarningItem(raw, defaultSev string, defaultSpoiler bool) (RawWarning, bool) {
	severity := defaultSev
	if severity == "" {
		severity = model.SeverityUnknown
	}
	spoiler := defaultSpoiler

	// Strip MediaWiki collapsible spoiler divs completely BEFORE stripping HTML tags
	// so hidden detail prose never leaks into the distilled warning label.
	raw = collapsibleDivRE.ReplaceAllStringFunc(raw, func(m string) string {
		if spoilerMarkerRE.MatchString(m) {
			spoiler = true
		}
		return " "
	})
	raw = collapsibleUnclRE.ReplaceAllStringFunc(raw, func(m string) string {
		if spoilerMarkerRE.MatchString(m) {
			spoiler = true
		}
		return " "
	})

	s := cleanWikiText(raw)
	if s == "" || emptyTWRE.MatchString(s) {
		return RawWarning{}, false
	}

	// Inspect parenthetical content for severity or spoiler hints, then strip it
	// completely so no plot-detail prose leaks into the distilled dataset.
	for _, m := range parenRE.FindAllStringSubmatch(s, -1) {
		note := strings.ToLower(m[1])
		if spoilerMarkerRE.MatchString(note) {
			spoiler = true
		}
		if severity == model.SeverityUnknown {
			switch {
			case strings.Contains(note, "graphic") || strings.Contains(note, "explicit") || strings.Contains(note, "on-page") || strings.Contains(note, "on page"):
				severity = model.SeverityGraphic
			case strings.Contains(note, "moderate"):
				severity = model.SeverityModerate
			case strings.Contains(note, "minor") || strings.Contains(note, "brief") || strings.Contains(note, "mentioned") || strings.Contains(note, "off-page") || strings.Contains(note, "off page") || strings.Contains(note, "implied"):
				severity = model.SeverityMinor
			}
		}
	}
	s = parenRE.ReplaceAllString(s, "")
	if spoilerMarkerRE.MatchString(s) {
		spoiler = true
	}

	// Strip spaced-dash explanations (e.g., "Racism - Targeted at ...") without
	// breaking hyphenated words like "Self-harm" or "Slut-shaming".
	if loc := spacedDashRE.FindStringIndex(s); loc != nil {
		left := strings.TrimSpace(s[:loc[0]])
		if left != "" {
			s = left
		}
	}

	s = strings.TrimSpace(strings.Trim(s, "*•·-:;,. \t"))
	// Strip leading qualifier phrases (iteratively for combinations like "past minor ...").
	for changed := true; changed; {
		changed = false
		lower := strings.ToLower(s)
		for _, q := range leadingQualifiers {
			if strings.HasPrefix(lower, q.prefix) {
				if q.sev != "" && severity == model.SeverityUnknown {
					severity = q.sev
				}
				s = strings.TrimSpace(s[len(q.prefix):])
				changed = true
				break
			}
		}
	}
	s = strings.TrimSpace(strings.Trim(s, "*•·-:;,. \t"))
	if s == "" || len(s) > 100 || emptyTWRE.MatchString(s) {
		return RawWarning{}, false
	}
	return RawWarning{
		Label:    s,
		Severity: severity,
		Spoiler:  spoiler,
	}, true
}

func cleanWikiText(s string) string {
	s = commentRE.ReplaceAllString(s, "")
	s = refTagRE.ReplaceAllString(s, "")
	s = wikiLinkRE.ReplaceAllStringFunc(s, func(m string) string {
		parts := wikiLinkRE.FindStringSubmatch(m)
		if len(parts) == 3 && parts[2] != "" {
			return parts[2]
		}
		if len(parts) >= 2 {
			return parts[1]
		}
		return m
	})
	s = extLinkRE.ReplaceAllStringFunc(s, func(m string) string {
		parts := extLinkRE.FindStringSubmatch(m)
		if len(parts) == 2 && parts[1] != "" {
			return parts[1]
		}
		return ""
	})
	s = boldItalicRE.ReplaceAllString(s, "")
	s = htmlTagRE.ReplaceAllString(s, " ")
	s = html.UnescapeString(s)
	return strings.Join(strings.Fields(s), " ")
}

func dedupeRawWarnings(in []RawWarning) []RawWarning {
	if len(in) == 0 {
		return nil
	}
	seen := make(map[string]int, len(in))
	out := make([]RawWarning, 0, len(in))
	for _, w := range in {
		key := model.NormalizeText(w.Label)
		if key == "" {
			continue
		}
		if idx, ok := seen[key]; ok {
			out[idx].Severity = model.MaxSeverity(out[idx].Severity, w.Severity)
			if w.Spoiler {
				out[idx].Spoiler = true
			}
			continue
		}
		seen[key] = len(out)
		out = append(out, w)
	}
	return out
}
