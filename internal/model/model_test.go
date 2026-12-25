package model

import "testing"

func TestNormalizeAndMatchKey(t *testing.T) {
	t.Parallel()
	cases := []struct {
		title   string
		creator string
		want    string
	}{
		{"'Salem's Lot", "Stephen King", "salem s lot::stephen king"},
		{"The [Un]Popular Vote", "Jasper Sanchez", "un popular vote::jasper sanchez"},
		{"A Wizard of Earthsea", "Ursula K. Le Guin", "wizard of earthsea::ursula k le guin"},
		{"Dracula", "Bram Stoker", "dracula::bram stoker"},
	}
	for _, tc := range cases {
		if got := MatchKey(tc.title, tc.creator); got != tc.want {
			t.Errorf("MatchKey(%q, %q) = %q, want %q", tc.title, tc.creator, got, tc.want)
		}
	}
}

func TestWorkIDPrecedence(t *testing.T) {
	t.Parallel()
	mk := "dracula::bram stoker"
	if got := WorkID(MediaBook, map[string][]string{"openlibrary_work": {"OL85892W"}, "isbn13": {"9780141439846"}}, mk); got != "ow:book:ol:OL85892W" {
		t.Fatalf("got %q", got)
	}
	if got := WorkID(MediaBook, map[string][]string{"wikidata": {"Q41542"}, "isbn13": {"9780141439846"}}, mk); got != "ow:book:wd:Q41542" {
		t.Fatalf("got %q", got)
	}
	if got := WorkID(MediaBook, map[string][]string{"isbn13": {"9780141439846"}}, mk); got != "ow:book:isbn13:9780141439846" {
		t.Fatalf("got %q", got)
	}
	fallback1 := WorkID(MediaBook, nil, mk)
	fallback2 := WorkID(MediaMovie, nil, mk)
	if fallback1 == fallback2 {
		t.Fatalf("expected distinct fallback IDs per media type, both %q", fallback1)
	}
}

func TestMaxSeverity(t *testing.T) {
	t.Parallel()
	if got := MaxSeverity(SeverityUnknown, SeverityMinor); got != SeverityMinor {
		t.Fatalf("got %q", got)
	}
	if got := MaxSeverity(SeverityMinor, SeverityModerate); got != SeverityModerate {
		t.Fatalf("got %q", got)
	}
	if got := MaxSeverity(SeverityModerate, SeverityGraphic); got != SeverityGraphic {
		t.Fatalf("got %q", got)
	}
	if got := MaxSeverity(SeverityGraphic, SeverityMinor); got != SeverityGraphic {
		t.Fatalf("got %q", got)
	}
}
