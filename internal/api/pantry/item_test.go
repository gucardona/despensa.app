package pantry_test

import (
	"testing"
	"time"

	"despensa/internal/api/apitest"
	"despensa/internal/api/httpx"
	"despensa/internal/api/pantry"
)

// errBody is the error envelope of a failed request.
type errBody struct {
	Error httpx.APIError `json:"error"`
}

// addUnit inserts a unit at home for the item, as the purchase endpoint will.
func addUnit(t *testing.T, app *apitest.App, c *apitest.Client, itemID int64) {
	t.Helper()
	_, err := app.Server().DB.Exec(`INSERT INTO units (casa_id, item_id, content, origin, created_op, acquired_on, created_by)
		VALUES (?, ?, 5000, 'initial', 'op1', '2026-12-01', ?)`, c.CasaID, itemID, c.User.ID)
	if err != nil {
		t.Fatal(err)
	}
}

func TestCreateItemFromCatalogCopiesEntry(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	var it pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), map[string]any{"catalogKey": "arroz-branco"}, 201, &it)
	if it.Name != "Arroz" || it.UnitContent != 5000 || it.YieldBp == nil || *it.YieldBp != 25000 || it.Measure != "mass" ||
		it.CatalogKey == nil || *it.CatalogKey != "arroz-branco" || it.Forecast.Used != "" || it.Forecast.DaysLeft != nil {
		t.Fatalf("item: %+v", it)
	}
}

func TestCreateFreeItemValidates(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	var e errBody
	ana.Do("POST", ana.CPath("/items"), map[string]any{"name": "", "measure": "peso"}, 400, &e)
	if e.Error.Fields["name"] == "" || e.Error.Fields["measure"] == "" {
		t.Fatalf("fields: %+v", e.Error.Fields)
	}
	body := map[string]any{"name": "Coisa", "category": "Nada", "measure": "mass", "unitName": "kg", "unitContent": 1000}
	ana.Do("POST", ana.CPath("/items"), body, 400, &e)
	if e.Error.Fields["category"] == "" {
		t.Fatalf("fields: %+v", e.Error.Fields)
	}
	body["category"] = "Mercearia"
	ana.Do("POST", ana.CPath("/items"), body, 201, nil)
}

func TestCreateSameCatalogKeyReturnsExisting(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	first := apitest.NewItem(t, ana, "arroz-branco")
	var again pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), map[string]any{"catalogKey": "arroz-branco"}, 200, &again)
	if again.ID != first.ID {
		t.Fatalf("ids %d and %d", first.ID, again.ID)
	}
}

func TestCreateSameNameRestoresArchived(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	first := apitest.NewItem(t, ana, "arroz-branco")
	ana.Do("PATCH", ana.CPath("/items/%d", first.ID), map[string]any{"archived": true}, 200, nil)
	var again pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), map[string]any{"catalogKey": "arroz-branco"}, 200, &again)
	if again.ID != first.ID || again.Archived {
		t.Fatalf("restored: %+v", again)
	}
	// by name, case-insensitive, for a free item
	ana.Do("PATCH", ana.CPath("/items/%d", first.ID), map[string]any{"archived": true}, 200, nil)
	body := map[string]any{"name": " arroz ", "category": "Mercearia", "measure": "mass", "unitName": "pacote", "unitContent": 1000}
	ana.Do("POST", ana.CPath("/items"), body, 200, &again)
	if again.ID != first.ID || again.Archived {
		t.Fatalf("restored by name: %+v", again)
	}
}

func TestCreateDuplicateActiveNameConflicts(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	body := map[string]any{"name": "Arroz", "category": "Mercearia", "measure": "mass", "unitName": "pacote", "unitContent": 1000}
	ana.Do("POST", ana.CPath("/items"), body, 201, nil)
	var e errBody
	ana.Do("POST", ana.CPath("/items"), body, 409, &e)
	if e.Error.Message != "Já existe um item com esse nome." {
		t.Fatalf("message %q", e.Error.Message)
	}
}

func TestCatalogSearchListsCasaItemsFirst(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	apitest.NewItem(t, ana, "arroz-branco")
	var res struct {
		Items   []pantry.ItemDTO `json:"items"`
		Catalog []struct {
			Key string `json:"key"`
		} `json:"catalog"`
	}
	ana.Do("GET", ana.CPath("/catalog?q=arr"), nil, 200, &res)
	if len(res.Items) == 0 || res.Items[0].Name != "Arroz" {
		t.Fatalf("items: %+v", res.Items)
	}
	if len(res.Catalog) == 0 {
		t.Fatal("no catalog entries for arr")
	}
	for _, e := range res.Catalog {
		if e.Key == "arroz-branco" {
			t.Fatal("catalog lists an entry the casa already has")
		}
	}
}

func TestMeasureCannotChangeWithUnits(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"measure": "volume"}, 200, nil)
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"measure": "mass"}, 200, nil)
	addUnit(t, app, ana, it.ID)
	var e errBody
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"measure": "volume"}, 400, &e)
	if e.Error.Fields["measure"] != "não dá para mudar depois de registrar unidades" {
		t.Fatalf("fields: %+v", e.Error.Fields)
	}
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"measure": "mass", "note": "ok"}, 200, nil)
}

func TestPatchYieldAndSource(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	var got pantry.ItemDTO
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"yieldBp": nil, "forecastSource": "diet"}, 200, &got)
	if got.YieldBp != nil || got.ForecastSource == nil || *got.ForecastSource != "diet" {
		t.Fatalf("patched: %+v", got)
	}
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"yieldBp": 5000}, 400, nil)
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"forecastSource": nil}, 200, &got)
	if got.ForecastSource != nil || got.Name != "Arroz" {
		t.Fatalf("patched: %+v", got)
	}
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"bogus": 1}, 400, nil)
}

func TestItemDetailHistory(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	addUnit(t, app, ana, it.ID)
	var d struct {
		pantry.ItemDTO
		History []pantry.UnitDTO `json:"history"`
	}
	ana.Do("GET", ana.CPath("/items/%d", it.ID), nil, 200, &d)
	if d.UnitsAtHome != 1 || len(d.History) != 1 || d.History[0].FinishedOn != nil || d.History[0].AcquiredOn != "2026-12-01" {
		t.Fatalf("detail: %+v", d)
	}
}

func TestDeleteOnlyWithoutUnits(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	withUnit := apitest.NewItem(t, ana, "arroz-branco")
	addUnit(t, app, ana, withUnit.ID)
	ana.Do("DELETE", ana.CPath("/items/%d", withUnit.ID), nil, 409, nil)
	empty := apitest.NewItem(t, ana, "feijao-carioca")
	ana.Do("DELETE", ana.CPath("/items/%d", empty.ID), nil, 204, nil)
	ana.Do("GET", ana.CPath("/items/%d", empty.ID), nil, 404, nil)
}

func TestReaderCannotWrite(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "reader")
	bia.Do("POST", bia.CPath("/items"), map[string]any{"catalogKey": "arroz-branco"}, 403, nil)
	bia.Do("GET", bia.CPath("/items"), nil, 200, nil)
}

func TestItemsAreIsolatedBetweenCasas(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	cleo := app.Register("Cleo", "cleo@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	cleo.Do("GET", cleo.CPath("/items/%d", it.ID), nil, 404, nil)
	cleo.Do("DELETE", cleo.CPath("/items/%d", it.ID), nil, 404, nil)
	cleo.Do("PATCH", cleo.CPath("/items/%d", it.ID), map[string]any{"note": "x"}, 404, nil)
}

func TestArchivedItemsHidden(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"archived": true}, 200, nil)
	var list []pantry.ItemDTO
	ana.Do("GET", ana.CPath("/items"), nil, 200, &list)
	if len(list) != 0 {
		t.Fatalf("active list: %+v", list)
	}
	ana.Do("GET", ana.CPath("/items?archived=1"), nil, 200, &list)
	if len(list) != 1 || !list[0].Archived {
		t.Fatalf("with archived: %+v", list)
	}
}

func TestDeleteCasaCascadesPantryRows(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	addUnit(t, app, ana, it.ID)
	ana.Do("DELETE", ana.CPath(""), nil, 204, nil)
	if n := apitest.CountRows(t, app, `SELECT COUNT(*) FROM items`) + apitest.CountRows(t, app, `SELECT COUNT(*) FROM units`); n != 0 {
		t.Fatalf("%d pantry rows left", n)
	}
}

func TestItemForecastFromDiet(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	app.SetNow(func() time.Time { return time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC) })
	it := apitest.NewItem(t, ana, "arroz-branco")
	addUnit(t, app, ana, it.ID) // 5000 g acquired 10 days ago
	_, err := app.Server().DB.Exec(`INSERT INTO diet_entries (casa_id, meal_id, item_id, amount, days_per_week)
		SELECT ?, (SELECT id FROM meals WHERE casa_id = ? LIMIT 1), ?, 100, 7`, ana.CasaID, ana.CasaID, it.ID)
	if err != nil {
		t.Fatal(err)
	}
	got := apitest.Item(t, ana, it.ID)
	f := got.Forecast
	// 100 g/day over 25000 bp yield = 40 g/day; 10 days used = 400 g; 4600 g left = 115 days
	if f.Used != "diet" || f.DietRate == nil || *f.DietRate != 40 || f.DaysLeft == nil || *f.DaysLeft != 115 || got.UnitsAtHome != 1 {
		t.Fatalf("forecast: %+v at home %d", f, got.UnitsAtHome)
	}
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"archived": true}, 200, &got)
	if got.Forecast.DietRate != nil {
		t.Fatalf("archived item keeps its diet rate: %+v", got.Forecast)
	}
}

// freeBody returns the body of a free item with the given name.
func freeBody(name string) map[string]any {
	return map[string]any{"name": name, "category": "Mercearia", "measure": "volume", "unitName": "garrafa", "unitContent": 900}
}

func TestNameMatchingIgnoresAccentsAndCase(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	ana.Do("POST", ana.CPath("/items"), freeBody("Óleo"), 201, nil)
	var e errBody
	ana.Do("POST", ana.CPath("/items"), freeBody("oleo"), 409, &e)
	if e.Error.Message != "Já existe um item com esse nome." {
		t.Fatalf("message %q", e.Error.Message)
	}

	var acu pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), freeBody("Açúcar"), 201, &acu)
	ana.Do("PATCH", ana.CPath("/items/%d", acu.ID), map[string]any{"archived": true}, 200, nil)
	var again pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), freeBody("AÇUCAR"), 200, &again)
	if again.ID != acu.ID || again.Archived {
		t.Fatalf("restore by folded name: %+v", again)
	}

	var sal pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), freeBody("Sal"), 201, &sal)
	ana.Do("PATCH", ana.CPath("/items/%d", sal.ID), map[string]any{"name": "ÓLEO"}, 409, nil)
	ana.Do("PATCH", ana.CPath("/items/%d", sal.ID), map[string]any{"archived": true}, 200, nil)
	ana.Do("PATCH", ana.CPath("/items/%d", acu.ID), map[string]any{"archived": true}, 200, nil)
	ana.Do("POST", ana.CPath("/items"), freeBody("Sal"), 200, nil) // restores Sal
	ana.Do("PATCH", ana.CPath("/items/%d", acu.ID), map[string]any{"name": "sal", "archived": false}, 409, nil)
}

func TestPatchBadTypesGiveOneMessage(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	it := apitest.NewItem(t, ana, "arroz-branco")
	var e errBody
	ana.Do("PATCH", ana.CPath("/items/%d", it.ID), map[string]any{"yieldBp": "x", "forecastSource": 5}, 400, &e)
	if e.Error.Fields["yieldBp"] != "deve ser um número" || e.Error.Fields["forecastSource"] != "deve ser um texto" {
		t.Fatalf("fields: %+v", e.Error.Fields)
	}
}

func TestContentAtHome(t *testing.T) {
	_, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	if arroz.ContentAtHome != 0 || arroz.UnitsAtHome != 0 {
		t.Fatalf("no units: %+v", arroz)
	}
	doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", arroz.ID), map[string]any{"opId": opID(1), "occurredOn": "2026-12-01", "quantity": 2}, 200)
	doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", arroz.ID), map[string]any{"opId": opID(2), "occurredOn": "2026-12-02", "quantity": 1, "content": 1000}, 200)
	got := apitest.Item(t, ana, arroz.ID)
	if got.ContentAtHome != 11000 || got.UnitsAtHome != 3 {
		t.Fatalf("after purchases: %d g, %d units", got.ContentAtHome, got.UnitsAtHome)
	}
	finish(t, ana, arroz.ID, opID(3), "2026-12-05")
	got = apitest.Item(t, ana, arroz.ID)
	if got.ContentAtHome != 6000 || got.UnitsAtHome != 2 {
		t.Fatalf("after finish: %d g, %d units", got.ContentAtHome, got.UnitsAtHome)
	}

	var tomate pantry.ItemDTO
	ana.Do("POST", ana.CPath("/items"), map[string]any{"catalogKey": "tomate"}, 201, &tomate)
	if !tomate.Weighed {
		t.Fatal("catalog tomate should be weighed")
	}
	doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", tomate.ID), map[string]any{"opId": opID(4), "occurredOn": "2026-12-09", "quantity": 1, "content": 1200}, 200)
	if got := apitest.Item(t, ana, tomate.ID); got.ContentAtHome != 1200 || got.UnitsAtHome != 1 {
		t.Fatalf("weighed lot: %d, %d units", got.ContentAtHome, got.UnitsAtHome)
	}

	var list []pantry.ItemDTO
	ana.Do("GET", ana.CPath("/items"), nil, 200, &list)
	var res struct {
		Items []pantry.ItemDTO `json:"items"`
	}
	ana.Do("GET", ana.CPath("/catalog?q=arroz"), nil, 200, &res)
	for _, set := range [][]pantry.ItemDTO{list, res.Items} {
		var found bool
		for _, it := range set {
			if it.ID == arroz.ID {
				found = it.ContentAtHome == 6000
			}
		}
		if !found {
			t.Fatalf("list or search lacks contentAtHome 6000: %+v", set)
		}
	}
}
