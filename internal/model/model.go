package model

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode"
)

const (
	SchemaVersion = "0.1.0"

	MediaBook      = "book"
	MediaAudiobook = "audiobook"
	MediaMovie     = "movie"
	MediaTVSeries  = "tv_series"
	MediaTVEpisode = "tv_episode"
	MediaGame      = "game"
	MediaPodcast   = "podcast"

	SeverityUnknown  = "unknown"
	SeverityMinor    = "minor"
	SeverityModerate = "moderate"
	SeverityGraphic  = "graphic"

	StatusHasWarnings  = "has_warnings"
	StatusVerifiedNone = "verified_none"
	StatusUnreviewed   = "unreviewed"
)

var validMediaTypes = map[string]bool{
	MediaBook:      true,
	MediaAudiobook: true,
	MediaMovie:     true,
	MediaTVSeries:  true,
	MediaTVEpisode: true,
	MediaGame:      true,
	MediaPodcast:   true,
}

func ValidMediaType(m string) bool {
	return validMediaTypes[m]
}

func ValidSeverity(s string) bool {
	switch s {
	case SeverityUnknown, SeverityMinor, SeverityModerate, SeverityGraphic:
		return true
	default:
		return false
	}
}

func SeverityRank(s string) int {
	switch s {
	case SeverityGraphic:
		return 3
	case SeverityModerate:
		return 2
	case SeverityMinor:
		return 1
	default:
		return 0
	}
}

func MaxSeverity(a, b string) string {
	if SeverityRank(b) > SeverityRank(a) {
		return b
	}
	if !ValidSeverity(a) {
		return SeverityUnknown
	}
	return a
}

type Creator struct {
	Name string `json:"name" yaml:"name"`
	Role string `json:"role" yaml:"role"`
}

type WarningRollup struct {
	ID            string   `json:"id"`
	Severity      string   `json:"severity"`
	Spoiler       bool     `json:"spoiler"`
	Sources       []string `json:"sources"`
	LastUpdatedAt string   `json:"last_updated_at"`
}

type Assertion struct {
	WarningID       string `json:"warning_id"`
	SourceID        string `json:"source_id"`
	Severity        string `json:"severity"`
	Spoiler         bool   `json:"spoiler"`
	Scope           string `json:"scope,omitempty"`
	SourceURL       string `json:"source_url,omitempty"`
	SourceRev       string `json:"source_rev,omitempty"`
	SourceUpdatedAt string `json:"source_updated_at,omitempty"`
	IngestedAt      string `json:"ingested_at"`
	Note            string `json:"note,omitempty"`
}

type SourceMeta struct {
	Name      string `json:"name"`
	URL       string `json:"url,omitempty"`
	License   string `json:"license"`
	FetchedAt string `json:"fetched_at"`
}

type Work struct {
	ID            string                `json:"id"`
	MediaType     string                `json:"media_type"`
	Title         string                `json:"title"`
	Creators      []Creator             `json:"creators"`
	ReleaseYear   int                   `json:"release_year,omitempty"`
	MatchKey      string                `json:"match_key"`
	Identifiers   map[string][]string   `json:"identifiers"`
	WarningStatus string                `json:"warning_status"`
	Warnings      []WarningRollup       `json:"warnings"`
	Assertions    []Assertion           `json:"assertions"`
	Sources       map[string]SourceMeta `json:"sources"`
	UpdatedAt     string                `json:"updated_at"`
}

type ContributionWarning struct {
	ID        string `yaml:"id"`
	Severity  string `yaml:"severity"`
	Spoiler   bool   `yaml:"spoiler"`
	Scope     string `yaml:"scope"`
	UpdatedAt string `yaml:"updated_at"`
	Note      string `yaml:"note"`
}

type Contribution struct {
	MediaType    string                `yaml:"media_type"`
	Title        string                `yaml:"title"`
	Creators     []Creator             `yaml:"creators"`
	ReleaseYear  int                   `yaml:"release_year"`
	Identifiers  map[string][]string   `yaml:"identifiers"`
	VerifiedNone bool                  `yaml:"verified_none"`
	Warnings     []ContributionWarning `yaml:"warnings"`
}

type ManifestCounts struct {
	Domains          int `json:"domains"`
	TaxonomyWarnings int `json:"taxonomy_warnings"`
	Works            int `json:"works"`
	Warnings         int `json:"warnings"`
	Assertions       int `json:"assertions"`
	VerifiedNone     int `json:"verified_none"`
}

type ManifestArtifact struct {
	Name      string `json:"name"`
	SHA256    string `json:"sha256"`
	SizeBytes int64  `json:"size_bytes"`
}

type Manifest struct {
	Version         string             `json:"version"`
	SchemaVersion   string             `json:"schema_version"`
	TaxonomyVersion string             `json:"taxonomy_version"`
	GeneratedAt     string             `json:"generated_at"`
	ContributeURL   string             `json:"contribute_url,omitempty"`
	Counts          ManifestCounts     `json:"counts"`
	Artifacts       []ManifestArtifact `json:"artifacts"`
}

var spaceRE = regexp.MustCompile(`\s+`)

// NormalizeText lowercases s, replaces common punctuation/separators with spaces,
// collapses whitespace runs, and trims edges.
func NormalizeText(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range strings.ToLower(s) {
		switch r {
		case '\'', '’', '"', ':', ';', ',', '.', '!', '?', '(', ')', '[', ']', '-', '–', '—', '/', '&', '_', '{', '}':
			b.WriteByte(' ')
		default:
			if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsSpace(r) {
				b.WriteRune(r)
			} else {
				b.WriteByte(' ')
			}
		}
	}
	return strings.TrimSpace(spaceRE.ReplaceAllString(b.String(), " "))
}

// NormalizeTitle runs NormalizeText and strips a single leading English article
// when non-empty text remains.
func NormalizeTitle(title string) string {
	t := NormalizeText(title)
	for _, prefix := range []string{"the ", "an ", "a "} {
		if strings.HasPrefix(t, prefix) && len(t) > len(prefix) {
			return strings.TrimSpace(t[len(prefix):])
		}
	}
	return t
}

// MatchKey builds the normalized fallback lookup key: "<title>::<primary_creator>".
func MatchKey(title, primaryCreator string) string {
	return NormalizeTitle(title) + "::" + NormalizeText(primaryCreator)
}

// NormalizeIdentifiers deduplicates and sorts values for each namespace and drops empty entries.
func NormalizeIdentifiers(in map[string][]string) map[string][]string {
	out := make(map[string][]string, len(in))
	for ns, vals := range in {
		ns = strings.TrimSpace(strings.ToLower(ns))
		if ns == "" {
			continue
		}
		seen := make(map[string]bool, len(vals))
		clean := make([]string, 0, len(vals))
		for _, v := range vals {
			v = strings.TrimSpace(v)
			if ns == "isbn13" || ns == "isbn10" {
				v = strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(v, "-", ""), " ", ""))
			}
			if v == "" || seen[v] {
				continue
			}
			seen[v] = true
			clean = append(clean, v)
		}
		if len(clean) > 0 {
			sort.Strings(clean)
			out[ns] = clean
		}
	}
	return out
}

// WorkID derives the deterministic canonical work ID per SPEC.md §6.
func WorkID(mediaType string, identifiers map[string][]string, matchKey string) string {
	if ids := identifiers["openlibrary_work"]; len(ids) > 0 {
		return fmt.Sprintf("ow:%s:ol:%s", mediaType, ids[0])
	}
	if ids := identifiers["wikidata"]; len(ids) > 0 {
		return fmt.Sprintf("ow:%s:wd:%s", mediaType, ids[0])
	}
	if ids := identifiers["isbn13"]; len(ids) > 0 {
		return fmt.Sprintf("ow:%s:isbn13:%s", mediaType, ids[0])
	}
	sum := sha256.Sum256([]byte(mediaType + "\x00" + matchKey))
	return fmt.Sprintf("ow:%s:mk:%s", mediaType, hex.EncodeToString(sum[:8]))
}
