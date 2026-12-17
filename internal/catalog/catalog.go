// Package catalog holds the built-in catalog of generic pantry items.
package catalog

import (
	_ "embed"
	"encoding/json"
	"sort"
	"strings"
	"sync"
)

// Category is a catalog category with the emoji used as row icon.
type Category struct {
	Name, Emoji string
}

// Categories lists the categories in display order.
var Categories = []Category{
	{"Mercearia", "🛒"},
	{"Hortifruti", "🥬"},
	{"Carnes e ovos", "🥩"},
	{"Laticínios e frios", "🧀"},
	{"Padaria", "🥖"},
	{"Bebidas", "🥤"},
	{"Congelados", "🧊"},
	{"Limpeza", "🧴"},
	{"Higiene", "🧼"},
	{"Casa", "🏠"},
	{"Pet", "🐾"},
}

// CategoryIndex returns the position of the named category in Categories.
func CategoryIndex(name string) (int, bool) {
	for i, c := range Categories {
		if c.Name == name {
			return i, true
		}
	}
	return 0, false
}

// Entry is one generic catalog item. UnitContent is in the base unit of
// Measure (g, ml or un); YieldBp is the cooked/raw ratio times 10000 (0 = none).
type Entry struct {
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	Category    string   `json:"category"`
	Measure     string   `json:"measure"`
	UnitName    string   `json:"unitName"`
	UnitContent int64    `json:"unitContent"`
	Weighed     bool     `json:"weighed"`
	YieldBp     int64    `json:"yieldBp,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
}

//go:embed catalog.json
var raw []byte

// loaded holds the parsed catalog and its indexes.
var loaded = sync.OnceValue(func() *index {
	var all []Entry
	if err := json.Unmarshal(raw, &all); err != nil {
		panic("catalog: invalid catalog.json: " + err.Error())
	}
	ix := &index{all: all, byKey: map[string]int{}, words: make([][]string, len(all))}
	for i, e := range all {
		ix.byKey[e.Key] = i
		ix.words[i] = words(e.Name)
		for _, a := range e.Aliases {
			ix.words[i] = append(ix.words[i], words(a)...)
		}
	}
	return ix
})

// index is the parsed catalog with lookup helpers.
type index struct {
	all   []Entry
	byKey map[string]int
	words [][]string
}

// All returns every catalog entry. The slice must not be modified.
func All() []Entry { return loaded().all }

// ByKey returns the entry with the given key.
func ByKey(key string) (Entry, bool) {
	ix := loaded()
	i, ok := ix.byKey[key]
	if !ok {
		return Entry{}, false
	}
	return ix.all[i], true
}

// Search returns up to limit entries where every folded word of q is a prefix
// of a word of the name or an alias. Names starting with q come first, then
// the rest by name.
func Search(q string, limit int) []Entry {
	qw := words(q)
	if len(qw) == 0 || limit <= 0 {
		return nil
	}
	fq := strings.Join(qw, " ")
	ix := loaded()
	type hit struct {
		e      Entry
		prefix bool
		folded string
	}
	var hits []hit
	for i, e := range ix.all {
		if !matchesAll(qw, ix.words[i]) {
			continue
		}
		f := Fold(e.Name)
		hits = append(hits, hit{e, strings.HasPrefix(f, fq), f})
	}
	sort.SliceStable(hits, func(a, b int) bool {
		if hits[a].prefix != hits[b].prefix {
			return hits[a].prefix
		}
		return hits[a].folded < hits[b].folded
	})
	if len(hits) > limit {
		hits = hits[:limit]
	}
	out := make([]Entry, len(hits))
	for i, h := range hits {
		out[i] = h.e
	}
	return out
}

// matchesAll reports whether every query word prefixes some word.
func matchesAll(qw, words []string) bool {
	for _, q := range qw {
		ok := false
		for _, w := range words {
			if strings.HasPrefix(w, q) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	return true
}

// words folds s and splits it into words, treating hyphens as separators.
func words(s string) []string {
	return strings.Fields(strings.ReplaceAll(Fold(s), "-", " "))
}
