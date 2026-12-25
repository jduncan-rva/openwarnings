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

	t.Run("collapsible spoiler divs closed and unclosed stripped", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = Act Your Age
| author = Talia Hibbert
}}
==Trigger Warnings==
To view more details about a given item, click the "Expand" button beside it. Please note that these details may include spoilers.
*Ableism <div class="mw-collapsible mw-collapsed">Inclusion of the r-word in a non-derogatory manner</div>
*Car accident <div class="mw-collapsible mw-collapsed">A character is hit by a car<div>
*Death <div class="mw-collapsible mw-collapsed">Spoiler: major twist in chapter 10</div>`
		rec, ok := ParseWikitext(13333, "Act Your Age", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if len(rec.Warnings) != 3 {
			t.Fatalf("got %d warnings: %+v", len(rec.Warnings), rec.Warnings)
		}
		if rec.Warnings[0].Label != "Ableism" || rec.Warnings[0].Spoiler {
			t.Errorf("Ableism = %+v, want clean label + spoiler=false", rec.Warnings[0])
		}
		if rec.Warnings[1].Label != "Car accident" || rec.Warnings[1].Spoiler {
			t.Errorf("Car accident = %+v, want clean label + spoiler=false", rec.Warnings[1])
		}
		if rec.Warnings[2].Label != "Death" || !rec.Warnings[2].Spoiler {
			t.Errorf("Death = %+v, want clean label + spoiler=true", rec.Warnings[2])
		}
	})

	t.Run("spaced dash suffix stripped without breaking hyphens", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = Dash Test
| author = Author
}}
==Trigger Warnings==
* Racism - Targeted at Mexicans and Hispanics.
* Self-harm
* Slut-shaming – brief mention`
		rec, ok := ParseWikitext(10, "Dash Test", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		want := []string{"Racism", "Self-harm", "Slut-shaming"}
		if len(rec.Warnings) != len(want) {
			t.Fatalf("got %+v, want %v", rec.Warnings, want)
		}
		for i, label := range want {
			if rec.Warnings[i].Label != label {
				t.Errorf("warning[%d] = %q, want %q", i, rec.Warnings[i].Label, label)
			}
		}
	})

	t.Run("comma-separated author blockquote", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = The Affair of the Mysterious Letter
| author = Alexis Hall
}}
==Trigger Warnings==
===Author-Provided Warnings===
The following content warnings are listed on the [https://example.com author's website]:
<blockquote>
Violence, threats of violence, guns, imprisonment, and smoking
<blockquote>
==Tropes==`
		rec, ok := ParseWikitext(17261, "The Affair of the Mysterious Letter by Alexis Hall", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		want := []string{"Violence", "threats of violence", "guns", "imprisonment", "smoking"}
		if len(rec.Warnings) != len(want) {
			t.Fatalf("got %d warnings: %+v", len(rec.Warnings), rec.Warnings)
		}
		for i, label := range want {
			if rec.Warnings[i].Label != label {
				t.Errorf("warning[%d] = %q, want %q", i, rec.Warnings[i].Label, label)
			}
		}
	})

	t.Run("prose author letter blockquote skipped", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = Absolution
| author = Author
}}
==Trigger Warnings==
===Author-Provided Warnings===
<blockquote>
This story is meant to take you out of your comfort zone. There may be topics you find offensive.<br>
The two main characters are toxic to each other. These are not morally gray individuals.<br>
If you are not okay with dark themes, skip this book.<br>
Happy reading!<br>
xx- Stevie and LP
</blockquote>`
		rec, ok := ParseWikitext(26084, "Absolution", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if len(rec.Warnings) != 0 {
			t.Fatalf("expected prose letter to yield 0 warnings, got %+v", rec.Warnings)
		}
	})

	t.Run("leading qualifiers stripped with severity inference", func(t *testing.T) {
		t.Parallel()
		wiki := `{{InfoBox
| title = Qualifier Test
| author = Author
}}
==Trigger Warnings==
* brief violence
* references to infidelity
* past child abuse`
		rec, ok := ParseWikitext(11, "Qualifier Test", "1", "2026-01-01T00:00:00Z", "2026-12-24T00:00:00Z", wiki)
		if !ok {
			t.Fatal("expected valid book record")
		}
		if len(rec.Warnings) != 3 {
			t.Fatalf("got %+v", rec.Warnings)
		}
		if rec.Warnings[0].Label != "violence" || rec.Warnings[0].Severity != model.SeverityMinor {
			t.Errorf("got %+v", rec.Warnings[0])
		}
		if rec.Warnings[1].Label != "infidelity" || rec.Warnings[1].Severity != model.SeverityMinor {
			t.Errorf("got %+v", rec.Warnings[1])
		}
		if rec.Warnings[2].Label != "child abuse" || rec.Warnings[2].Severity != model.SeverityUnknown {
			t.Errorf("got %+v", rec.Warnings[2])
		}
	})
}
