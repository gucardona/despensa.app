package casa_test

import (
	"strings"
	"testing"

	"despensa/internal/api/apitest"
	"despensa/internal/api/casa"
	"despensa/internal/api/httpx"
)

func TestRegisterCreatesPersonalCasa(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	var me struct {
		Casas []casa.CasaDTO `json:"casas"`
	}
	ana.Do("GET", "/api/me", nil, 200, &me)
	if len(me.Casas) != 1 || me.Casas[0].Name != "Pessoal" || me.Casas[0].Role != "owner" || me.Casas[0].OwnerName != "Ana" {
		t.Fatalf("casas after sign-up: %+v", me.Casas)
	}
}

func TestCasaIsolation(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	bia.CasaID = ana.CasaID
	bia.Do("GET", bia.CPath("/members"), nil, 404, nil)
}

func TestRoles(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "reader")

	bia.Do("GET", bia.CPath("/members"), nil, 200, nil)
	bia.Do("POST", bia.CPath("/members"), map[string]string{"email": "x@example.com", "role": "reader"}, 403, nil)

	ana.Do("PATCH", ana.CPath("/members/%d", bia.User.ID), map[string]any{"role": "editor"}, 200, nil)
	bia.Do("PATCH", bia.CPath(""), map[string]any{"name": "Hackeada"}, 403, nil)
}

func TestMemberLeave(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")

	bia.Do("DELETE", bia.CPath("/members/%d", ana.User.ID), nil, 403, nil) // an editor/reader cannot remove someone else
	ana.Do("DELETE", ana.CPath("/members/%d", ana.User.ID), nil, 400, nil) // the owner cannot leave
	bia.Do("DELETE", bia.CPath("/members/%d", bia.User.ID), nil, 204, nil)
	bia.Do("GET", bia.CPath("/members"), nil, 404, nil)
}

func TestOwnerRemovesAMember(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	ana.Do("DELETE", ana.CPath("/members/%d", bia.User.ID), nil, 204, nil)
	bia.Do("GET", bia.CPath("/members"), nil, 404, nil)
}

func TestAddMemberErrors(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")

	ana.Do("POST", ana.CPath("/members"), map[string]string{"email": "ninguem@example.com", "role": "editor"}, 404, nil)
	ana.Do("POST", ana.CPath("/members"), map[string]string{"email": bia.User.Email, "role": "owner"}, 400, nil)
	ana.Do("POST", ana.CPath("/members"), map[string]string{"email": bia.User.Email, "role": "editor"}, 201, nil)
	ana.Do("POST", ana.CPath("/members"), map[string]string{"email": bia.User.Email, "role": "reader"}, 409, nil)
}

func TestCasaCRUD(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")

	var created casa.CasaDTO
	ana.Do("POST", "/api/casas", map[string]any{"name": "Casa"}, 201, &created)
	if created.Role != "owner" || created.OwnerName != "Ana" {
		t.Fatalf("created casa: %+v", created)
	}

	var list []casa.CasaDTO
	ana.Do("GET", "/api/casas", nil, 200, &list)
	if len(list) != 2 {
		t.Fatalf("%d casas, want 2", len(list))
	}

	ana.Do("DELETE", ana.CPath(""), nil, 204, nil)
	ana.Do("DELETE", "/api/casas/"+apitest.Itoa(created.ID), nil, 204, nil)
	ana.Do("GET", "/api/casas", nil, 200, &list)
	if len(list) != 0 {
		t.Fatalf("%d casas after deleting, want 0", len(list))
	}
}

func TestUpdateCasa(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	var w casa.CasaDTO

	ana.Do("PATCH", ana.CPath(""), map[string]any{"name": "  Casa nova  "}, 200, &w)
	if w.Name != "Casa nova" {
		t.Fatalf("the name should change and be trimmed: %+v", w)
	}

	var res struct {
		Error httpx.APIError `json:"error"`
	}
	ana.Do("PATCH", ana.CPath(""), map[string]any{}, 400, nil)
	ana.Do("PATCH", ana.CPath(""), map[string]any{"name": "   "}, 400, &res)
	if res.Error.Fields["name"] == "" {
		t.Errorf("missing field error: %+v", res.Error)
	}
	ana.Do("PATCH", ana.CPath(""), map[string]any{"nome": "x"}, 400, nil) // unknown field
}

func TestCreateCasaValidation(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	ana.Do("POST", "/api/casas", map[string]any{"name": ""}, 400, nil)
	var w casa.CasaDTO
	ana.Do("POST", "/api/casas", map[string]any{"name": "Viagem"}, 201, &w)
	ana.Do("GET", "/api/casas/"+apitest.Itoa(w.ID)+"/members", nil, 200, nil)
}

// TestNewCasaIsSeeded checks that a new casa starts with the default settings and four meals.
func TestNewCasaIsSeeded(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	var created casa.CasaDTO
	ana.Do("POST", "/api/casas", map[string]any{"name": "Casa"}, 201, &created)
	id := apitest.Itoa(created.ID)

	if n := apitest.CountRows(t, app, `SELECT count(*) FROM casa_settings WHERE casa_id = `+id+
		` AND period_days = 7 AND forecast_source = 'auto'`); n != 1 {
		t.Fatalf("default settings rows = %d, want 1", n)
	}
	rows, err := app.Server().DB.Query(`SELECT name FROM meals WHERE casa_id = ? ORDER BY position`, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	var got []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		got = append(got, n)
	}
	want := []string{"Café da manhã", "Almoço", "Lanche", "Jantar"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("meals = %v, want %v", got, want)
	}
	// The personal casa made at sign-up is seeded too.
	if n := apitest.CountRows(t, app, `SELECT count(*) FROM casa_settings`); n != 2 {
		t.Fatalf("settings rows = %d, want 2", n)
	}
}
