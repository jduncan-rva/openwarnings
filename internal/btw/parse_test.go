package btw

import (
	"testing"

	"github.com/jduncan-rva/openwarnings/internal/model"
)

func TestParseWikitextDialects(t *testing.T) {
	t.Parallel()

	t.Run("standard asterisk bullets", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = 'Salem's Lot
| author = Stephen King
| published = October 17, 1975
}}
'''Salem's Lot'' by Stephen King.
==Trigger Warnings==
*Child abuse
*Death
*Infidelity
*Violence
==Representation==
*None`
		rec, ok := ParseWikitext(18122, "'Salem's Lot by Stephen King", "501", "2026-01-02T03:04:05Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if rec.Title != "'Salem's Lot" || rec.ReleaseYear != 1975 || len(rec.Authors) != 1 || rec.Authors[0] != "Stephen King" {
			t.Fatalf("unexpected metadata: %+v", rec)
		}
		if len(rec.Warnings) != 4 {
			t.Fatalf("got %d warnings: %+v", len(rec.Warnings), rec.Warnings)
		}
	})

	t.Run("author-provided blockquote explicit and non-explicit", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = The [Un]Popular Vote
| author = Jasper Sanchez
| published = June 1, 2021
}}
==Trigger Warnings==
===Author-Provided Warnings===
The following content warnings are listed on the [https://example.com author's website]:
<blockquote>
'''explicit:'''
transphobia • deadnaming • brief violence

'''non-explicit:'''
racism • classism
</blockquote>
===Additional Trigger Warnings===
*Hate speech
==Tropes==`
		rec, ok := ParseWikitext(22722, "The (Un)Popular Vote by Jasper Sanchez", "777", "2026-02-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		got := map[string]string{}
		for _, w := range rec.Warnings {
			got[w.Label] = w.Severity
		}
		if got["transphobia"] != model.SeverityGraphic {
			t.Errorf("transphobia severity = %q, want graphic", got["transphobia"])
		}
		if got["racism"] != model.SeverityMinor {
			t.Errorf("racism severity = %q, want minor", got["racism"])
		}
		if got["Hate speech"] != model.SeverityUnknown {
			t.Errorf("Hate speech severity = %q, want unknown", got["Hate speech"])
		}
	})

	t.Run("unicode bullets strip parenthetical spoiler prose", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
  | title = How Beautiful We Were
  | author = Imbolo Mbue
  | published = March 9, 2021
}}
==Trigger Warnings==
• child death (spoiler: by poisoning in chapter 9)
• animal abuse (graphic)
==Representation==`
		rec, ok := ParseWikitext(31489, "How Beautiful We Were by Imbolo Mbue", "888", "2026-03-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if len(rec.Warnings) != 2 {
			t.Fatalf("got %d warnings: %+v", len(rec.Warnings), rec.Warnings)
		}
		if rec.Warnings[0].Label != "child death" || !rec.Warnings[0].Spoiler {
			t.Fatalf("child death = %+v, want clean label + spoiler=true", rec.Warnings[0])
		}
		if rec.Warnings[1].Label != "animal abuse" || rec.Warnings[1].Severity != model.SeverityGraphic {
			t.Fatalf("animal abuse = %+v, want clean label + graphic", rec.Warnings[1])
		}
	})

	t.Run("empty boilerplate warnings ignored", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = Sample Book
| author = Jane Doe
}}
==Trigger Warnings==
''No trigger warnings have been added yet. To add some, click on the edit button!''
==Tropes==`
		rec, ok := ParseWikitext(99, "Sample Book by Jane Doe", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if len(rec.Warnings) != 0 {
			t.Fatalf("expected 0 warnings, got %+v", rec.Warnings)
		}
	})

	t.Run("spam page without infobox rejected", func(t *testing.T) {
		t.Parallel()
		spam := `Best Local Seo For Dentists To Draw More Sufferers Domestically!`
		if _, ok := ParseWikitext(35226, "Local Seo For Dentists", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", spam); ok {
			t.Fatal("expected spam page to be rejected")
		}
	})
}
