// Package i18n renders trusted templates for HTTP responses and background jobs.
package i18n

import (
	"embed"
	"encoding/json"
	"regexp"
	"strings"
)

//go:embed locales/*.json
var files embed.FS
var catalogs = load()
var slot = regexp.MustCompile(`\{([a-zA-Z0-9_]+)\}`)

func load() map[string]map[string]string {
	result := make(map[string]map[string]string)
	entries, err := files.ReadDir("locales")
	if err != nil {
		panic(err)
	}
	for _, entry := range entries {
		b, err := files.ReadFile("locales/" + entry.Name())
		if err != nil {
			panic(err)
		}
		var dict map[string]string
		if err := json.Unmarshal(b, &dict); err != nil {
			panic(err)
		}
		result[strings.TrimSuffix(entry.Name(), ".json")] = dict
	}
	if result["en"]["INTERNAL_ERROR"] == "" {
		panic("missing English fallback")
	}
	return result
}

// Locale resolves explicitly selected language tags. New catalogs register by filename.
func Locale(raw string) string {
	tag := strings.ToLower(strings.TrimSpace(raw))
	switch tag {
	case "zh", "zh-cn", "zh-sg":
		tag = "zh-hans"
	case "zh-hk", "zh-tw", "zh-mo":
		tag = "zh-hant"
	}
	for name := range catalogs {
		if strings.EqualFold(name, tag) {
			return name
		}
	}
	base, _, _ := strings.Cut(tag, "-")
	if _, ok := catalogs[base]; ok {
		return base
	}
	return "en"
}

// Text substitutes named values once. Missing keys or arguments never expose template internals.
func Text(locale, key string, args map[string]string) string {
	msg := catalogs[Locale(locale)][key]
	if msg == "" {
		msg = catalogs["en"][key]
	}
	fallback := catalogs[Locale(locale)]["INTERNAL_ERROR"]
	if fallback == "" {
		fallback = catalogs["en"]["INTERNAL_ERROR"]
	}
	if msg == "" {
		return fallback
	}
	missing := false
	result := slot.ReplaceAllStringFunc(msg, func(token string) string {
		value, ok := args[token[1:len(token)-1]]
		if !ok {
			missing = true
		}
		return value
	})
	if missing {
		return fallback
	}
	return result
}
