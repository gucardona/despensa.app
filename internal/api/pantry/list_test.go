package pantry_test

import (
	"encoding/json"
	"testing"

	"despensa/internal/api/apitest"
	"despensa/internal/api/pantry"
)

// getList fetches the shopping list as c.
func getList(t *testing.T, c *apitest.Client) pantry.ListDTO {
	t.Helper()
	var l pantry.ListDTO
	c.Do("GET", c.CPath("/list"), nil, 200, &l)
	return l
}

// findEntry returns the entry of the item in any group, or nil.
func findEntry(l pantry.ListDTO, itemID int64) *pantry.ListEntryDTO {
	for _, g := range l.Groups {
		for i := range g.Entries {
			if g.Entries[i].ItemID == itemID {
				return &g.Entries[i]
			}
		}
	}
	return nil
}

// listArroz adds rice with a measured rate of 500 g/day and one pack open, at opNow (2026-12-10).
//
// Two 5000 g packs bought on 11-12: the first is finished on 11-22 (10 days) and the second on 12-02
// (10 days), so the rate is 10000 / 20 = 500 g/day. One more pack bought on 12-02 is the open one: it has
// been open 8 days, used 8 × 500 = 4000 g and 1000 g is left. Days left = 1000 / 500 = 2. With period 7
// the need is 7 × 500 − 1000 = 2500 g, which is ceil(2500 / 5000) = 1 pack.
func listArroz(t *testing.T, c *apitest.Client) pantry.ItemDTO {
	t.Helper()
	arroz := apitest.NewItem(t, c, "arroz-branco")
	purchase(t, c, arroz.ID, opID(101), "2026-11-12", 2)
	finish(t, c, arroz.ID, opID(102), "2026-11-22")
	finish(t, c, arroz.ID, opID(103), "2026-12-02")
	purchase(t, c, arroz.ID, opID(104), "2026-12-02", 1)
	return arroz
}

func TestListSuggestsFromForecast(t *testing.T) {
	_, ana := opApp(t)
	arroz := listArroz(t, ana)
	apitest.NewItem(t, ana, "feijao-carioca") // no history, no diet: no forecast, not suggested

	l := getList(t, ana)
	if l.PeriodDays != 7 {
		t.Fatalf("periodDays %d, want 7", l.PeriodDays)
	}
	if len(l.Groups) != 1 || l.Groups[0].Category != "Mercearia" || l.Groups[0].Emoji != "🛒" || len(l.Groups[0].Entries) != 1 {
		t.Fatalf("groups: %+v", l.Groups)
	}
	e := l.Groups[0].Entries[0]
	if e.ItemID != arroz.ID || e.Name != "Arroz" || e.Measure != "mass" || e.UnitName != "pacote" || e.UnitContent != 5000 ||
		e.Weighed || e.Quantity != 1 || e.DaysLeft == nil || *e.DaysLeft != 2 || e.Manual || e.AddedBy != nil {
		t.Fatalf("entry: %+v", e)
	}
	if len(l.BoughtToday) != 0 {
		t.Fatalf("boughtToday: %+v", l.BoughtToday)
	}
}

func TestListSuggestsWeighedInBaseUnits(t *testing.T) {
	_, ana := opApp(t)
	tomate := apitest.NewItem(t, ana, "tomate")
	// two 1000 g buys on 11-12, finished on 11-17 and 11-22: 2000 g in 10 days = 200 g/day. Nothing is at
	// home, so the need is 7 × 200 = 1400 g, already a multiple of the 100 g step.
	for _, id := range []string{opID(1), opID(2)} {
		doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", tomate.ID),
			map[string]any{"opId": id, "occurredOn": "2026-11-12", "quantity": 1, "content": 1000}, 200)
	}
	finish(t, ana, tomate.ID, opID(3), "2026-11-17")
	finish(t, ana, tomate.ID, opID(4), "2026-11-22")

	e := findEntry(getList(t, ana), tomate.ID)
	if e == nil || !e.Weighed || e.Quantity != 1400 || e.DaysLeft == nil || *e.DaysLeft != 0 || e.UnitContent != 1000 {
		t.Fatalf("entry: %+v", e)
	}
}

func TestListMergesManualEntry(t *testing.T) {
	_, ana := opApp(t)
	arroz := listArroz(t, ana)
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 3}, 200)

	l := getList(t, ana)
	if len(l.Groups) != 1 || len(l.Groups[0].Entries) != 1 {
		t.Fatalf("one entry expected: %+v", l.Groups)
	}
	e := l.Groups[0].Entries[0]
	if e.Quantity != 3 || !e.Manual || e.AddedBy == nil || *e.AddedBy != "Ana" || e.DaysLeft == nil || *e.DaysLeft != 2 {
		t.Fatalf("entry: %+v", e)
	}

	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(3), "itemId": feijao.ID, "quantity": 2}, 200)
	if e := findEntry(getList(t, ana), feijao.ID); e == nil || e.Quantity != 2 || !e.Manual || e.DaysLeft != nil {
		t.Fatalf("manual only entry: %+v", e)
	}
}

func TestListManualBelowSuggestionDoesNotLower(t *testing.T) {
	_, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	// two 5000 g packs bought on 11-12 and finished on 11-17 and 11-22: 10000 g in 10 days = 1000 g/day.
	// Nothing is at home, so the need is 7 × 1000 = 7000 g = ceil(7000 / 5000) = 2 packs.
	purchase(t, ana, arroz.ID, opID(101), "2026-11-12", 2)
	finish(t, ana, arroz.ID, opID(102), "2026-11-17")
	finish(t, ana, arroz.ID, opID(103), "2026-11-22")
	if e := findEntry(getList(t, ana), arroz.ID); e == nil || e.Quantity != 2 || e.Manual {
		t.Fatalf("suggestion: %+v", e)
	}
	// a manual 1 does not lower the suggested 2
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 1}, 200)
	if e := findEntry(getList(t, ana), arroz.ID); e == nil || e.Quantity != 2 || !e.Manual {
		t.Fatalf("manual 1 over suggested 2: %+v", e)
	}
	// a manual 5 wins over it
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(2), "itemId": arroz.ID, "quantity": 5}, 200)
	if e := findEntry(getList(t, ana), arroz.ID); e == nil || e.Quantity != 5 || !e.Manual {
		t.Fatalf("manual 5 over suggested 2: %+v", e)
	}
}

func TestListEmptyIsEmptyArrays(t *testing.T) {
	_, ana := opApp(t)
	var raw map[string]json.RawMessage
	ana.Do("GET", ana.CPath("/list"), nil, 200, &raw)
	if string(raw["groups"]) != "[]" || string(raw["boughtToday"]) != "[]" {
		t.Fatalf("groups %s, boughtToday %s", raw["groups"], raw["boughtToday"])
	}
}

func TestListFirstNameOfWhoAdded(t *testing.T) {
	_, ana := opApp(t)
	// Bia's full name is two words; the list shows the first
	app := ana.App()
	bia := app.Register("Bia Souza", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	doOp(t, bia, "POST", bia.CPath("/list"), map[string]any{"opId": opID(1), "itemId": feijao.ID, "quantity": 2}, 200)
	if e := findEntry(getList(t, ana), feijao.ID); e == nil || e.AddedBy == nil || *e.AddedBy != "Bia" {
		t.Fatalf("entry: %+v", e)
	}
}

func TestListIgnoresArchived(t *testing.T) {
	_, ana := opApp(t)
	arroz := listArroz(t, ana)
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": feijao.ID, "quantity": 2}, 200)
	ana.Do("PATCH", ana.CPath("/items/%d", feijao.ID), map[string]any{"archived": true}, 200, nil)
	ana.Do("PATCH", ana.CPath("/items/%d", arroz.ID), map[string]any{"archived": true}, 200, nil)

	if l := getList(t, ana); len(l.Groups) != 0 {
		t.Fatalf("archived items on the list: %+v", l.Groups)
	}
}

func TestListGroupsInCatalogOrder(t *testing.T) {
	_, ana := opApp(t)
	sabao := apitest.NewItem(t, ana, "sabao-em-po")         // Limpeza
	feijao := apitest.NewItem(t, ana, "feijao-carioca")     // Mercearia, "Feijão carioca"
	arroz := apitest.NewItem(t, ana, "arroz-branco")        // Mercearia, "Arroz"
	tomate := apitest.NewItem(t, ana, "tomate")             // Hortifruti
	extrato := apitest.NewItem(t, ana, "extrato-de-tomate") // Mercearia, "Extrato de tomate"
	for i, it := range []pantry.ItemDTO{sabao, feijao, arroz, tomate, extrato} {
		doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(i + 1), "itemId": it.ID, "quantity": 1}, 200)
	}

	l := getList(t, ana)
	var cats []string
	var names [][]string
	for _, g := range l.Groups {
		cats = append(cats, g.Category)
		var ns []string
		for _, e := range g.Entries {
			ns = append(ns, e.Name)
		}
		names = append(names, ns)
	}
	if len(cats) != 3 || cats[0] != "Mercearia" || cats[1] != "Hortifruti" || cats[2] != "Limpeza" {
		t.Fatalf("categories %v", cats)
	}
	if l.Groups[2].Emoji != "🧴" || l.Groups[1].Emoji != "🥬" {
		t.Fatalf("emoji: %+v", l.Groups)
	}
	if got := names[0]; len(got) != 3 || got[0] != "Arroz" || got[1] != "Extrato de tomate" || got[2] != "Feijão carioca" {
		t.Fatalf("Mercearia order %v", got)
	}
}

func TestTickedItemLeavesTheList(t *testing.T) {
	_, ana := opApp(t)
	arroz := listArroz(t, ana)
	if findEntry(getList(t, ana), arroz.ID) == nil {
		t.Fatal("rice should be suggested")
	}

	// buying one pack today: stock is 1000 + 5000 = 6000 g, more than the 3500 g of the period
	purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 1)
	l := getList(t, ana)
	if findEntry(l, arroz.ID) != nil {
		t.Fatalf("rice is still on the list: %+v", l.Groups)
	}
	if len(l.BoughtToday) != 1 {
		t.Fatalf("boughtToday: %+v", l.BoughtToday)
	}
	b := l.BoughtToday[0]
	if b.OpID != opID(1) || b.ItemID != arroz.ID || b.Name != "Arroz" || b.Quantity != 1 || b.Content != 5000 ||
		b.UnitName != "pacote" || b.Measure != "mass" {
		t.Fatalf("bought: %+v", b)
	}

	// yesterday's purchase is not "today", and newest comes first
	purchase(t, ana, arroz.ID, opID(2), "2026-12-09", 1)
	purchase(t, ana, arroz.ID, opID(3), "2026-12-10", 2)
	l = getList(t, ana)
	if len(l.BoughtToday) != 2 || l.BoughtToday[0].OpID != opID(3) || l.BoughtToday[0].Quantity != 2 || l.BoughtToday[1].OpID != opID(1) {
		t.Fatalf("boughtToday: %+v", l.BoughtToday)
	}

	undo(t, ana, opID(3), opID(13))
	undo(t, ana, opID(2), opID(12))
	undo(t, ana, opID(1), opID(11))
	l = getList(t, ana)
	if len(l.BoughtToday) != 0 || findEntry(l, arroz.ID) == nil {
		t.Fatalf("after undo: %+v", l)
	}
}

func TestListRolesAndIsolation(t *testing.T) {
	app, ana := opApp(t)
	bia := app.Register("Bia", "bia@example.com")
	cleo := app.Register("Cleo", "cleo@example.com")
	apitest.ShareCasa(ana, bia, "reader")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 2}, 200)

	if e := findEntry(getList(t, bia), arroz.ID); e == nil || e.Quantity != 2 {
		t.Fatalf("reader sees %+v", e)
	}
	bia.Do("DELETE", bia.CPath("/list/%d", arroz.ID), nil, 403, nil)
	if findEntry(getList(t, ana), arroz.ID) == nil {
		t.Fatal("a reader deleted the entry")
	}
	// Cleo has her own casa: her list is empty, and Ana's casa is not hers
	if l := getList(t, cleo); len(l.Groups) != 0 {
		t.Fatalf("cleo sees %+v", l.Groups)
	}
	cleo.CasaID = ana.CasaID
	cleo.Do("GET", cleo.CPath("/list"), nil, 404, nil)
	cleo.Do("DELETE", cleo.CPath("/list/%d", arroz.ID), nil, 404, nil)
}

func TestDeleteListEntryKeepsSuggestion(t *testing.T) {
	app, ana := opApp(t)
	arroz := listArroz(t, ana)
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 3}, 200)
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(2), "itemId": feijao.ID, "quantity": 1}, 200)
	ops := apitest.CountRows(t, app, `SELECT COUNT(*) FROM ops`)

	ana.Do("DELETE", ana.CPath("/list/%d", arroz.ID), nil, 204, nil)
	l := getList(t, ana)
	if e := findEntry(l, arroz.ID); e == nil || e.Manual || e.Quantity != 1 || e.AddedBy != nil {
		t.Fatalf("suggestion after delete: %+v", e)
	}
	ana.Do("DELETE", ana.CPath("/list/%d", feijao.ID), nil, 204, nil)
	if findEntry(getList(t, ana), feijao.ID) != nil {
		t.Fatal("manual-only entry still there")
	}
	// nothing manual left: 404, and no ops were recorded
	ana.Do("DELETE", ana.CPath("/list/%d", feijao.ID), nil, 404, nil)
	if n := apitest.CountRows(t, app, `SELECT COUNT(*) FROM ops`); n != ops {
		t.Fatalf("ops %d -> %d", ops, n)
	}
}
