package openlibrary

import "strings"

// NormalizeISBN cleans and validates an ISBN-10 or ISBN-13 checksum, computing
// both forms when possible (978-prefixed ISBN-13 <-> ISBN-10).
func NormalizeISBN(raw string) (isbn10, isbn13 string, ok bool) {
	cleaned := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(raw), "-", ""), " ", ""))
	if len(cleaned) == 10 && validISBN10(cleaned) {
		return cleaned, isbn10To13(cleaned), true
	}
	if len(cleaned) == 13 && validISBN13(cleaned) {
		i10 := ""
		if strings.HasPrefix(cleaned, "978") {
			i10 = isbn13To10(cleaned)
		}
		return i10, cleaned, true
	}
	return "", "", false
}

func validISBN10(s string) bool {
	if len(s) != 10 {
		return false
	}
	sum := 0
	for i := 0; i < 10; i++ {
		c := s[i]
		var val int
		switch {
		case c >= '0' && c <= '9':
			val = int(c - '0')
		case i == 9 && c == 'X':
			val = 10
		default:
			return false
		}
		sum += val * (10 - i)
	}
	return sum%11 == 0
}

func validISBN13(s string) bool {
	if len(s) != 13 {
		return false
	}
	sum := 0
	for i := 0; i < 13; i++ {
		c := s[i]
		if c < '0' || c > '9' {
			return false
		}
		weight := 1
		if i%2 == 1 {
			weight = 3
		}
		sum += int(c-'0') * weight
	}
	return sum%10 == 0
}

func isbn10To13(i10 string) string {
	body := "978" + i10[:9]
	sum := 0
	for i := 0; i < 12; i++ {
		w := 1
		if i%2 == 1 {
			w = 3
		}
		sum += int(body[i]-'0') * w
	}
	check := (10 - (sum % 10)) % 10
	return body + string(rune('0'+check))
}

func isbn13To10(i13 string) string {
	body := i13[3:12]
	sum := 0
	for i := 0; i < 9; i++ {
		sum += int(body[i]-'0') * (10 - i)
	}
	rem := (11 - (sum % 11)) % 11
	if rem == 10 {
		return body + "X"
	}
	return body + string(rune('0'+rem))
}
