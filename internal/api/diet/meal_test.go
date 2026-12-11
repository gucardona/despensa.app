package diet_test

import (
	"testing"

	"despensa/internal/api/apitest"
)

func TestMealsDefaultsAndCreate(t *testing.T) {
	_, ana := start(t)
	m := getMeals(t, ana)
	if len(m.Meals) != 4 || m.Meals[0].Name != "Café da manhã" || m.Meals[0].Entries == nil || m.PerItem == nil {
		t.Fatalf("meals = %+v", m)
	}
	last := m.Meals[3].Position
	var created mealDTO
	ana.Do("POST", ana.CPath("/meals"), map[string]any{"name": "  Ceia "}, 201, &created)
	if created.Name != "Ceia" || created.Position != last+1 {
		t.Fatalf("created = %+v (last %d)", created, last)
	}
	if m = getMeals(t, ana); len(m.Meals) != 5 || m.Meals[4].Name != "Ceia" {
		t.Fatalf("meals = %+v", m.Meals)
	}
	ana.Do("PATCH", ana.CPath("/meals/%d", created.ID), map[string]any{"name": "Ceia leve"}, 200, nil)
	if m = getMeals(t, ana); m.Meals[4].Name != "Ceia leve" {
		t.Fatalf("meals = %+v", m.Meals)
	}
}

func TestMealValidationAndDuplicate(t *testing.T) {
	_, ana := start(t)
	for _, name := range []string{"", "   ", "12345678901234567890123456789012345678901"} {
		if f := fields(t, ana, "POST", ana.CPath("/meals"), map[string]any{"name": name}); f["name"] == "" {
			t.Errorf("name %q: %v", name, f)
		}
	}
	ana.Do("POST", ana.CPath("/meals"), map[string]any{"name": "ALMOCO"}, 409, nil)
	ana.Do("POST", ana.CPath("/meals"), map[string]any{"name": "Almoço"}, 409, nil)
	lunch := mealID(t, ana, "Almoço")
	ana.Do("PATCH", ana.CPath("/meals/%d", lunch), map[string]any{"name": "jantar"}, 409, nil)
	ana.Do("PATCH", ana.CPath("/meals/%d", lunch), map[string]any{"name": "Almoço"}, 200, nil) // itself is fine
}

func TestDeleteMealDeletesEntries(t *testing.T) {
	_, ana := start(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	lunch := mealID(t, ana, "Almoço")
	addEntry(t, ana, lunch, arroz.ID, 100)
	ana.Do("DELETE", ana.CPath("/meals/%d", lunch), nil, 204, nil)
	m := getMeals(t, ana)
	if len(m.Meals) != 3 || len(m.PerItem) != 0 {
		t.Fatalf("meals = %+v", m)
	}
	if n := apitest.CountRows(t, ana.App(), "SELECT COUNT(*) FROM diet_entries"); n != 0 {
		t.Fatalf("diet_entries left: %d", n)
	}
	if got := apitest.Item(t, ana, arroz.ID); got.Forecast.DietRate != nil {
		t.Fatalf("forecast still has a diet rate: %+v", got.Forecast)
	}
}

func TestMealTenancy(t *testing.T) {
	app, ana := start(t)
	bia := app.Register("Bia", "bia@example.com")
	lunch := mealID(t, ana, "Almoço")
	if st := bia.Status("PATCH", bia.CPath("/meals/%d", lunch), map[string]any{"name": "X"}); st != 404 {
		t.Fatalf("patch foreign meal = %d", st)
	}
	if st := bia.Status("DELETE", bia.CPath("/meals/%d", lunch), nil); st != 404 {
		t.Fatalf("delete foreign meal = %d", st)
	}
	if m := getMeals(t, ana); len(m.Meals) != 4 || m.Meals[1].Name != "Almoço" {
		t.Fatalf("meals = %+v", m.Meals)
	}
	if m := getMeals(t, bia); len(m.Meals) != 4 {
		t.Fatalf("bia meals = %+v", m.Meals)
	}
}
