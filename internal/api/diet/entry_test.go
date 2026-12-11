package diet_test

import (
	"testing"

	"despensa/internal/api/apitest"
)

func TestDietPerItemRawDaily(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco") // yield 25000
	addEntry(t, ana, mealID(t, ana, "Almoço"), arroz.ID, 200)
	addEntry(t, ana, mealID(t, ana, "Jantar"), arroz.ID, 200)
	m := getMeals(t, ana)
	if len(m.PerItem) != 1 || m.PerItem[0].ItemID != arroz.ID || m.PerItem[0].DailyRaw != 160 ||
		m.PerItem[0].Name != "Arroz" || m.PerItem[0].Measure != "mass" {
		t.Fatalf("perItem = %+v", m.PerItem)
	}
	if got := apitest.Item(t, ana, arroz.ID); got.Forecast.DietRate == nil || *got.Forecast.DietRate != 160 {
		t.Fatalf("item forecast = %+v", got.Forecast)
	}
}

func TestDietDaysPerWeek(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	var e struct {
		ID int64 `json:"id"`
	}
	ana.Do("POST", ana.CPath("/diet"), map[string]any{"mealId": mealID(t, ana, "Almoço"), "itemId": arroz.ID, "amount": 200, "daysPerWeek": 5}, 201, &e)
	m := getMeals(t, ana)
	if m.PerItem[0].DailyRaw != 57 { // 200*5/7/2.5 = 57.14
		t.Fatalf("dailyRaw = %d", m.PerItem[0].DailyRaw)
	}
	ana.Do("PATCH", ana.CPath("/diet/%d", e.ID), map[string]any{"amount": 400, "daysPerWeek": 7}, 200, nil)
	m = getMeals(t, ana)
	if en := m.Meals[1].Entries; len(en) != 1 || en[0].Amount != 400 || en[0].DaysPerWeek != 7 {
		t.Fatalf("entries = %+v", en)
	}
	ana.Do("DELETE", ana.CPath("/diet/%d", e.ID), nil, 204, nil)
	if m = getMeals(t, ana); len(m.PerItem) != 0 || len(m.Meals[1].Entries) != 0 {
		t.Fatalf("after delete: %+v", m)
	}
}

func TestDietRejectsOtherCasaItem(t *testing.T) {
	app, ana := start(t)
	bia := app.Register("Bia", "bia@example.com")
	foreign := apitest.NewItem(t, bia, "arroz-branco")
	f := fields(t, ana, "POST", ana.CPath("/diet"), map[string]any{"mealId": mealID(t, ana, "Almoço"), "itemId": foreign.ID, "amount": 100})
	if f["itemId"] == "" {
		t.Fatalf("fields = %v", f)
	}
	own := apitest.NewItem(t, ana, "feijao-carioca")
	f = fields(t, ana, "POST", ana.CPath("/diet"), map[string]any{"mealId": mealID(t, bia, "Almoço"), "itemId": own.ID, "amount": 100})
	if f["mealId"] == "" {
		t.Fatalf("fields = %v", f)
	}
}

func TestDietValidation(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	meal := mealID(t, ana, "Almoço")
	for name, tc := range map[string]struct {
		body  map[string]any
		field string
	}{
		"amount zero":  {map[string]any{"mealId": meal, "itemId": arroz.ID, "amount": 0}, "amount"},
		"amount big":   {map[string]any{"mealId": meal, "itemId": arroz.ID, "amount": 1000001}, "amount"},
		"days 8":       {map[string]any{"mealId": meal, "itemId": arroz.ID, "amount": 10, "daysPerWeek": 8}, "daysPerWeek"},
		"days 0":       {map[string]any{"mealId": meal, "itemId": arroz.ID, "amount": 10, "daysPerWeek": 0}, "daysPerWeek"},
		"missing meal": {map[string]any{"itemId": arroz.ID, "amount": 10}, "mealId"},
		"missing item": {map[string]any{"mealId": meal, "amount": 10}, "itemId"},
	} {
		if f := fields(t, ana, "POST", ana.CPath("/diet"), tc.body); f[tc.field] == "" {
			t.Errorf("%s: fields = %v", name, f)
		}
	}
	id := addEntry(t, ana, meal, arroz.ID, 100)
	if f := fields(t, ana, "PATCH", ana.CPath("/diet/%d", id), map[string]any{"amount": 0}); f["amount"] == "" {
		t.Errorf("patch amount: %v", f)
	}
	if f := fields(t, ana, "PATCH", ana.CPath("/diet/%d", id), map[string]any{"daysPerWeek": 8}); f["daysPerWeek"] == "" {
		t.Errorf("patch days: %v", f)
	}
}

func TestDietDuplicateEntry(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	meal := mealID(t, ana, "Almoço")
	addEntry(t, ana, meal, arroz.ID, 100)
	var out struct {
		Error struct{ Message string } `json:"error"`
	}
	ana.Do("POST", ana.CPath("/diet"), map[string]any{"mealId": meal, "itemId": arroz.ID, "amount": 50}, 409, &out)
	if out.Error.Message != "Esse item já está nessa refeição." {
		t.Fatalf("message = %q", out.Error.Message)
	}
}

func TestDietArchivedItemHidden(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	meal := mealID(t, ana, "Almoço")
	addEntry(t, ana, meal, arroz.ID, 100)
	addEntry(t, ana, meal, feijao.ID, 80)
	ana.Do("PATCH", ana.CPath("/items/%d", arroz.ID), map[string]any{"archived": true}, 200, nil)
	m := getMeals(t, ana)
	if len(m.PerItem) != 1 || m.PerItem[0].ItemID != feijao.ID {
		t.Fatalf("perItem = %+v", m.PerItem)
	}
	if en := m.Meals[1].Entries; len(en) != 1 || en[0].ItemID != feijao.ID {
		t.Fatalf("entries = %+v", en)
	}
	// an archived item cannot get new entries
	dinner := mealID(t, ana, "Jantar")
	if f := fields(t, ana, "POST", ana.CPath("/diet"), map[string]any{"mealId": dinner, "itemId": arroz.ID, "amount": 10}); f["itemId"] == "" {
		t.Fatalf("fields = %v", f)
	}
}

func TestDietEntriesSortedByItemName(t *testing.T) {
	_, ana := start(t)
	meal := mealID(t, ana, "Almoço")
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	addEntry(t, ana, meal, feijao.ID, 80)
	addEntry(t, ana, meal, arroz.ID, 100)
	m := getMeals(t, ana)
	if en := m.Meals[1].Entries; len(en) != 2 || en[0].Name != "Arroz" || en[1].Name != "Feijão carioca" && en[1].Name != "Feijão" {
		t.Fatalf("entries = %+v", en)
	}
	if m.PerItem[0].Name != "Arroz" {
		t.Fatalf("perItem = %+v", m.PerItem)
	}
}

func TestDietTenancy(t *testing.T) {
	app, ana := start(t)
	bia := app.Register("Bia", "bia@example.com")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	id := addEntry(t, ana, mealID(t, ana, "Almoço"), arroz.ID, 100)
	if st := bia.Status("PATCH", bia.CPath("/diet/%d", id), map[string]any{"amount": 5}); st != 404 {
		t.Fatalf("patch foreign entry = %d", st)
	}
	if st := bia.Status("DELETE", bia.CPath("/diet/%d", id), nil); st != 404 {
		t.Fatalf("delete foreign entry = %d", st)
	}
	if m := getMeals(t, ana); len(m.Meals[1].Entries) != 1 {
		t.Fatalf("entry was touched: %+v", m)
	}
	// Bia cannot reach Ana's casa at all
	if st := bia.Status("GET", ana.CPath("/meals"), nil); st != 404 {
		t.Fatalf("outsider GET = %d", st)
	}
}
