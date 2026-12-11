package catalog

import (
	"regexp"
	"strings"
	"testing"
)

// TestCatalogIsValid checks the structural invariants of the embedded file.
func TestCatalogIsValid(t *testing.T) {
	all := All()
	if len(all) < 300 {
		t.Fatalf("only %d entries", len(all))
	}
	kebab := regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	keys, names := map[string]bool{}, map[string]bool{}
	perCat := map[string]int{}
	for _, e := range all {
		if !kebab.MatchString(e.Key) || keys[e.Key] {
			t.Errorf("bad or duplicate key %q", e.Key)
		}
		keys[e.Key] = true
		if f := Fold(e.Name); names[f] {
			t.Errorf("duplicate name %q", e.Name)
		} else {
			names[f] = true
		}
		if _, ok := CategoryIndex(e.Category); !ok {
			t.Errorf("%s: unknown category %q", e.Key, e.Category)
		}
		perCat[e.Category]++
		switch e.Measure {
		case "mass", "volume", "count":
		default:
			t.Errorf("%s: bad measure %q", e.Key, e.Measure)
		}
		if e.UnitName == "" || e.UnitContent <= 0 {
			t.Errorf("%s: bad unit %q/%d", e.Key, e.UnitName, e.UnitContent)
		}
		if e.Weighed && e.Measure == "count" {
			t.Errorf("%s: weighed count item", e.Key)
		}
		if e.YieldBp != 0 && e.YieldBp < 10000 {
			t.Errorf("%s: yield %d", e.Key, e.YieldBp)
		}
	}
	for _, c := range Categories {
		if perCat[c.Name] < 15 {
			t.Errorf("category %s has %d entries", c.Name, perCat[c.Name])
		}
	}
}

// TestSearchAccentsAndAliases checks accent-insensitive and alias matching.
func TestSearchAccentsAndAliases(t *testing.T) {
	r := Search("feijao", 10)
	if len(r) == 0 || !strings.HasPrefix(r[0].Name, "Feijão") {
		t.Fatalf("feijao: %v", r)
	}
	found := false
	for _, e := range Search("lava roupas", 10) {
		if e.Name == "Sabão em pó" {
			found = true
		}
	}
	if !found {
		t.Error("alias lava roupas did not find Sabão em pó")
	}
}

// TestSearchPrefixFirst checks that names starting with the query come first.
func TestSearchPrefixFirst(t *testing.T) {
	r := Search("arr", 10)
	if len(r) == 0 || r[0].Key != "arroz-branco" {
		t.Fatalf("got %v", r)
	}
}

// TestStaplesHaveYield checks the cooked/raw ratios of the staples.
func TestStaplesHaveYield(t *testing.T) {
	if e, ok := ByKey("arroz-branco"); !ok || e.YieldBp != 25000 {
		t.Errorf("arroz-branco: %+v", e)
	}
	for _, k := range []string{"feijao-carioca", "macarrao-espaguete", "lentilha", "grao-de-bico", "aveia-em-flocos"} {
		if e, ok := ByKey(k); !ok || e.YieldBp <= 10000 {
			t.Errorf("%s: %+v", k, e)
		}
	}
	for _, k := range []string{"leite-integral", "ovos", "tomate", "detergente", "papel-higienico"} {
		if _, ok := ByKey(k); !ok {
			t.Errorf("missing %s", k)
		}
	}
}
