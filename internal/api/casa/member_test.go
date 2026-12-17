package casa_test

import (
	"testing"

	"despensa/internal/api/apitest"
)

// memberDTO is a casa member as the API returns it.
type memberDTO struct {
	UserID int64  `json:"userId"`
	Name   string `json:"name"`
	Email  string `json:"email"`
	Role   string `json:"role"`
}

func TestListMembers(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	caio := app.Register("Caio", "caio@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	apitest.ShareCasa(ana, caio, "reader")

	var list []memberDTO
	bia.Do("GET", bia.CPath("/members"), nil, 200, &list) // any member can list
	if len(list) != 3 {
		t.Fatalf("%d members, want 3: %+v", len(list), list)
	}
	// owner first, then editors, then readers
	if list[0].Role != "owner" || list[1].Role != "editor" || list[2].Role != "reader" {
		t.Fatalf("unexpected order: %+v", list)
	}
	if list[0].Email != "ana@example.com" || list[0].Name != "Ana" || list[0].UserID != ana.User.ID {
		t.Fatalf("first member's fields: %+v", list[0])
	}
}

func TestListMembersHiddenFromOutsiders(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	zeca := app.Register("Zeca", "zeca@example.com")
	zeca.CasaID = ana.CasaID
	zeca.Do("GET", zeca.CPath("/members"), nil, 404, nil)
}

func TestUpdateMemberRole(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")

	var m memberDTO
	ana.Do("PATCH", ana.CPath("/members/%d", bia.User.ID), map[string]any{"role": "reader"}, 200, &m)
	if m.Role != "reader" || m.UserID != bia.User.ID {
		t.Fatalf("role should change: %+v", m)
	}
	ana.Do("PATCH", ana.CPath("/members/%d", ana.User.ID), map[string]any{"role": "reader"}, 400, nil) // the owner's role cannot change
	ana.Do("PATCH", ana.CPath("/members/%d", bia.User.ID), map[string]any{"role": "owner"}, 400, nil)
	ana.Do("PATCH", ana.CPath("/members/9999"), map[string]any{"role": "reader"}, 404, nil)
}
