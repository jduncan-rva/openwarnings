package taxonomy

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"

	"github.com/jduncan-rva/openwarnings/internal/model"
	"gopkg.in/yaml.v3"
)

type Domain struct {
	ID          string `yaml:"id" json:"id"`
	Label       string `yaml:"label" json:"label"`
	Description string `yaml:"description" json:"description"`
}

type Warning struct {
	ID          string   `yaml:"id" json:"id"`
	Domain      string   `yaml:"domain" json:"domain"`
	Parent      string   `yaml:"parent,omitempty" json:"parent,omitempty"`
	Label       string   `yaml:"label" json:"label"`
	Description string   `yaml:"description" json:"description"`
	MediaTypes  []string `yaml:"media_types,omitempty" json:"media_types,omitempty"`
	Aliases     []string `yaml:"aliases,omitempty" json:"aliases,omitempty"`
	Deprecated  bool     `yaml:"deprecated,omitempty" json:"deprecated,omitempty"`
	ReplacedBy  string   `yaml:"replaced_by,omitempty" json:"replaced_by,omitempty"`
}

type Taxonomy struct {
	Version  string    `yaml:"version" json:"version"`
	Domains  []Domain  `yaml:"domains" json:"domains"`
	Warnings []Warning `yaml:"warnings" json:"warnings"`
}

// Index provides fast O(1) lookup by canonical ID, label, or alias.
type Index struct {
	Taxonomy *Taxonomy
	byID     map[string]Warning
	byTerm   map[string]Warning
}

var (
	semverRE = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
	domainRE = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	warnIDRE = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$`)
)

func Load(path string) (*Index, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read taxonomy %s: %w", path, err)
	}
	return Parse(data)
}

func Parse(data []byte) (*Index, error) {
	var t Taxonomy
	if err := yaml.Unmarshal(data, &t); err != nil {
		return nil, fmt.Errorf("parse taxonomy yaml: %w", err)
	}
	return BuildIndex(&t)
}

func BuildIndex(t *Taxonomy) (*Index, error) {
	if t == nil {
		return nil, fmt.Errorf("taxonomy is nil")
	}
	if !semverRE.MatchString(t.Version) {
		return nil, fmt.Errorf("invalid taxonomy version %q (expected semver)", t.Version)
	}
	if len(t.Domains) == 0 {
		return nil, fmt.Errorf("taxonomy must define at least one domain")
	}
	if len(t.Warnings) == 0 {
		return nil, fmt.Errorf("taxonomy must define at least one warning")
	}

	domains := make(map[string]bool, len(t.Domains))
	for _, d := range t.Domains {
		if !domainRE.MatchString(d.ID) {
			return nil, fmt.Errorf("invalid domain id %q", d.ID)
		}
		if domains[d.ID] {
			return nil, fmt.Errorf("duplicate domain id %q", d.ID)
		}
		if strings.TrimSpace(d.Label) == "" || strings.TrimSpace(d.Description) == "" {
			return nil, fmt.Errorf("domain %q missing label or description", d.ID)
		}
		domains[d.ID] = true
	}

	byID := make(map[string]Warning, len(t.Warnings))
	for _, w := range t.Warnings {
		if !warnIDRE.MatchString(w.ID) {
			return nil, fmt.Errorf("invalid warning id %q", w.ID)
		}
		if _, dup := byID[w.ID]; dup {
			return nil, fmt.Errorf("duplicate warning id %q", w.ID)
		}
		if !domains[w.Domain] {
			return nil, fmt.Errorf("warning %q references unknown domain %q", w.ID, w.Domain)
		}
		prefix, _, _ := strings.Cut(w.ID, ".")
		if prefix != w.Domain {
			return nil, fmt.Errorf("warning %q prefix %q does not match domain %q", w.ID, prefix, w.Domain)
		}
		if strings.TrimSpace(w.Label) == "" || strings.TrimSpace(w.Description) == "" {
			return nil, fmt.Errorf("warning %q missing label or description", w.ID)
		}
		for _, m := range w.MediaTypes {
			if m != "*" && !model.ValidMediaType(m) {
				return nil, fmt.Errorf("warning %q has invalid media_type %q", w.ID, m)
			}
		}
		byID[w.ID] = w
	}

	// Second pass: validate parent and replaced_by references, and build collision-free term index.
	byTerm := make(map[string]Warning, len(t.Warnings)*4)
	for _, w := range t.Warnings {
		if w.Parent != "" {
			if w.Parent == w.ID {
				return nil, fmt.Errorf("warning %q cannot be its own parent", w.ID)
			}
			if _, ok := byID[w.Parent]; !ok {
				return nil, fmt.Errorf("warning %q references unknown parent %q", w.ID, w.Parent)
			}
		}
		if w.ReplacedBy != "" {
			if !w.Deprecated {
				return nil, fmt.Errorf("warning %q sets replaced_by without deprecated: true", w.ID)
			}
			if _, ok := byID[w.ReplacedBy]; !ok {
				return nil, fmt.Errorf("warning %q replaced_by references unknown id %q", w.ID, w.ReplacedBy)
			}
		}
		if w.Deprecated {
			continue
		}
		// Register normalized canonical label and all aliases; disallow cross-warning collisions.
		normLabel := model.NormalizeText(w.Label)
		if existing, exists := byTerm[normLabel]; exists && existing.ID != w.ID {
			return nil, fmt.Errorf("label collision on %q between %q and %q", w.Label, existing.ID, w.ID)
		}
		byTerm[normLabel] = w

		for _, alias := range w.Aliases {
			norm := model.NormalizeText(alias)
			if norm == "" {
				return nil, fmt.Errorf("warning %q has empty alias %q", w.ID, alias)
			}
			if existing, exists := byTerm[norm]; exists && existing.ID != w.ID {
				return nil, fmt.Errorf("alias collision on %q (normalized %q) between %q and %q", alias, norm, existing.ID, w.ID)
			}
			byTerm[norm] = w
		}
	}

	return &Index{Taxonomy: t, byID: byID, byTerm: byTerm}, nil
}

func (idx *Index) LookupID(id string) (Warning, bool) {
	w, ok := idx.byID[id]
	return w, ok
}

// Resolve maps a raw warning string (or canonical ID) to its canonical Warning.
// Deprecated IDs with replaced_by resolve transparently to their replacement.
func (idx *Index) Resolve(raw string) (Warning, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return Warning{}, false
	}
	if w, ok := idx.byID[trimmed]; ok {
		return idx.followReplacement(w), true
	}
	norm := model.NormalizeText(trimmed)
	if w, ok := idx.byTerm[norm]; ok {
		return w, true
	}
	return Warning{}, false
}

func (idx *Index) followReplacement(w Warning) Warning {
	seen := map[string]bool{}
	for w.Deprecated && w.ReplacedBy != "" && !seen[w.ID] {
		seen[w.ID] = true
		next, ok := idx.byID[w.ReplacedBy]
		if !ok {
			break
		}
		w = next
	}
	return w
}

func (idx *Index) WriteJSON(path string) error {
	b, err := json.MarshalIndent(idx.Taxonomy, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal taxonomy json: %w", err)
	}
	b = append(b, '\n')
	if err := os.WriteFile(path, b, 0o644); err != nil {
		return fmt.Errorf("write taxonomy json %s: %w", path, err)
	}
	return nil
}
