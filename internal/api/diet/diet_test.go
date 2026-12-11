package diet_test

import (
	"testing"
	"time"

	"despensa/internal/api/apitest"
)

// now is the fixed clock of the diet tests.
var now = time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

// mealDTO mirrors a meal of GET /meals.
type mealDTO struct {
	ID       int64      `json:"id"`
	Name     string     `json:"name"`
	Position int        `json:"position"`
	Entries  []entryDTO `json:"entries"`
}

// entryDTO mirrors a diet entry of GET /meals.
type entryDTO struct {
	ID          int64  `json:"id"`
	ItemID      int64  `json:"itemId"`
	Name        string `json:"name"`
	Measure     string `json:"measure"`
	Amount      int64  `json:"amount"`
	DaysPerWeek int    `json:"daysPerWeek"`
}

// perItemDTO mirrors a per-item total of GET /meals.
type perItemDTO struct {
	ItemID   int64  `json:"itemId"`
	Name     string `json:"name"`
	Measure  string `json:"measure"`
	DailyRaw int64  `json:"dailyRaw"`
}

// mealsDTO mirrors the body of GET /meals.
type mealsDTO struct {
	Meals   []mealDTO    `json:"meals"`
	PerItem []perItemDTO `json:"perItem"`
}

// start returns an app with the clock fixed and Ana signed in.
func start(t *testing.T) (*apitest.App, *apitest.Client) {
	t.Helper()
	app := apitest.New(t)
	app.SetNow(func() time.Time { return now })
	return app, app.Register("Ana", "ana@example.com")
}

// getMeals fetches GET /meals as c.
func getMeals(t *testing.T, c *apitest.Client) mealsDTO {
	t.Helper()
	var m mealsDTO
	c.Do("GET", c.CPath("/meals"), nil, 200, &m)
	return m
}

// mealID returns the id of the meal called name.
func mealID(t *testing.T, c *apitest.Client, name string) int64 {
	t.Helper()
	for _, m := range getMeals(t, c).Meals {
		if m.Name == name {
			return m.ID
		}
	}
	t.Fatalf("meal %q not found", name)
	return 0
}

// addEntry posts a diet entry and returns its id.
func addEntry(t *testing.T, c *apitest.Client, meal, item, amount int64) int64 {
	t.Helper()
	var e struct {
		ID int64 `json:"id"`
	}
	c.Do("POST", c.CPath("/diet"), map[string]any{"mealId": meal, "itemId": item, "amount": amount}, 201, &e)
	return e.ID
}

// fields returns the fields of a validation error.
func fields(t *testing.T, c *apitest.Client, method, path string, body any) map[string]string {
	t.Helper()
	var out struct {
		Error struct {
			Fields map[string]string `json:"fields"`
		} `json:"error"`
	}
	c.Do(method, path, body, 400, &out)
	return out.Error.Fields
}
