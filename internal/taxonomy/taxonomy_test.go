package taxonomy

import (
	"path/filepath"
	"testing"
)

func TestCanonicalTaxonomy(t *testing.T) {
	t.Parallel()
	idx, err := Load(filepath.Join("..", "..", "taxonomy", "taxonomy.yaml"))
	if err != nil {
		t.Fatalf("load canonical taxonomy: %v", err)
	}
	if len(idx.Taxonomy.Domains) != 12 {
		t.Fatalf("domains = %d, want 12", len(idx.Taxonomy.Domains))
	}
	if len(idx.Taxonomy.Warnings) < 150 {
		t.Fatalf("warnings = %d, want >= 150", len(idx.Taxonomy.Warnings))
	}

	checks := map[string]string{
		"violence against animals": "animals.abuse",
		"dog dies":                 "animals.dog-death",
		"self harm":                "mental-health.self-harm",
		"emesis":                   "medical.emesis",
		"blood and gore":           "violence.blood-gore",
		"deadnaming":               "discrimination.deadnaming",
	}
	for raw, want := range checks {
		w, ok := idx.Resolve(raw)
		if !ok {
			t.Errorf("Resolve(%q) returned not found, want %q", raw, want)
			continue
		}
		if w.ID != want {
			t.Errorf("Resolve(%q) = %q, want %q", raw, w.ID, want)
		}
	}
}

func TestAliasCollisionRejected(t *testing.T) {
	t.Parallel()
	bad := []byte(`
version: "0.1.0"
domains:
  - id: animals
    label: Animals
    description: Animal warnings.
warnings:
  - id: animals.death
    domain: animals
    label: Animal death
    description: Death of an animal.
    aliases: ["pet harm"]
  - id: animals.abuse
    domain: animals
    label: Animal abuse
    description: Abuse of an animal.
    aliases: ["Pet Harm!"]
`)
	if _, err := Parse(bad); err == nil {
		t.Fatal("expected alias collision error, got nil")
	}
}

func TestDeprecatedReplacementResolution(t *testing.T) {
	t.Parallel()
	raw := []byte(`
version: "0.1.0"
domains:
  - id: animals
    label: Animals
    description: Animal warnings.
warnings:
  - id: animals.death
    domain: animals
    label: Animal death
    description: Death of an animal.
  - id: animals.old-death
    domain: animals
    label: Old animal death
    description: Deprecated slug.
    deprecated: true
    replaced_by: animals.death
`)
	idx, err := Parse(raw)
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	w, ok := idx.Resolve("animals.old-death")
	if !ok || w.ID != "animals.death" {
		t.Fatalf("Resolve deprecated = (%v, %q), want animals.death", ok, w.ID)
	}
}
