package diet_test

import (
	"testing"

	"despensa/internal/api/apitest"
)

// settingsDTO mirrors the body of GET /settings.
type settingsDTO struct {
	PeriodDays     int    `json:"periodDays"`
	ForecastSource string `json:"forecastSource"`
}

func TestSettingsOwnerOnly(t *testing.T) {
	app, ana := start(t)
	cleo := app.Register("Cleo", "cleo@example.com")
	bia := app.Register("Bia", "bia@example.com")
	_ = bia
	var s settingsDTO
	ana.Do("GET", ana.CPath("/settings"), nil, 200, &s)
	if s.PeriodDays != 7 || s.ForecastSource != "auto" {
		t.Fatalf("defaults = %+v", s)
	}
	apitest.ShareCasa(ana, cleo, "editor")
	cleo.Do("PATCH", cleo.CPath("/settings"), map[string]any{"periodDays": 30}, 403, nil)
	cleo.Do("GET", cleo.CPath("/settings"), nil, 200, &s) // an editor can read
	ana.Do("PATCH", ana.CPath("/settings"), map[string]any{"periodDays": 30}, 200, nil)
	ana.Do("GET", ana.CPath("/settings"), nil, 200, &s)
	if s.PeriodDays != 30 || s.ForecastSource != "auto" {
		t.Fatalf("after patch = %+v", s)
	}
	ana.Do("PATCH", ana.CPath("/settings"), map[string]any{"forecastSource": "diet"}, 200, &s)
	if s.PeriodDays != 30 || s.ForecastSource != "diet" {
		t.Fatalf("after source patch = %+v", s)
	}
	if st := bia.Status("GET", ana.CPath("/settings"), nil); st != 404 {
		t.Fatalf("outsider = %d", st)
	}
}

func TestSettingsValidation(t *testing.T) {
	_, ana := start(t)
	for field, body := range map[string]map[string]any{
		"periodDays":     {"periodDays": 0},
		"periodDays ":    {"periodDays": 91},
		"forecastSource": {"forecastSource": "magic"},
	} {
		f := fields(t, ana, "PATCH", ana.CPath("/settings"), body)
		if len(f) != 1 {
			t.Errorf("%s: fields = %v", field, f)
		}
	}
}
