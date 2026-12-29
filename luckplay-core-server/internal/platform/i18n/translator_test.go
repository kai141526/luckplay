package i18n

import (
	"strings"
	"testing"
)

func TestCatalogs(t *testing.T) {
	for _, tag := range []string{"", "unknown", "fr-FR", "en-US"} {
		if Locale(tag) != "en" {
			t.Fatal(tag)
		}
	}
	if Locale("zh-TW") != "zh-Hant" || Locale("th-TH") != "th" {
		t.Fatal("alias")
	}
	for loc, dict := range catalogs {
		for key, english := range catalogs["en"] {
			if dict[key] == "" {
				t.Errorf("%s missing %s", loc, key)
			}
			for _, token := range slot.FindAllString(english, -1) {
				if !strings.Contains(dict[key], token) {
					t.Errorf("%s %s missing %s", loc, key, token)
				}
			}
		}
		if Text(loc, "private", nil) != dict["INTERNAL_ERROR"] || Text(loc, "PAYOUT_BELOW_MINIMUM", nil) != dict["INTERNAL_ERROR"] {
			t.Fatal(loc)
		}
	}
	if !strings.Contains(Text("en", "PAYOUT_BELOW_MINIMUM", map[string]string{"actual": "{limit}", "limit": "100"}), "{limit}") {
		t.Fatal("recursive substitution")
	}
}
