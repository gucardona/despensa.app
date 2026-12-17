package api_test

import (
	"context"
	"testing"
	"time"

	"despensa/internal/api/apitest"
)

const changedLine = `data: {"type":"changed"}`

// expectChanged waits for a change notice on the stream.
func expectChanged(t *testing.T, stream <-chan string, who string) {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case l := <-stream:
			if l == changedLine {
				return
			}
		case <-deadline:
			t.Fatalf("%s was not notified", who)
		}
	}
}

// expectQuiet fails if a change notice arrives on the stream within a short while.
func expectQuiet(t *testing.T, stream <-chan string, who string) {
	t.Helper()
	deadline := time.After(300 * time.Millisecond)
	for {
		select {
		case l := <-stream:
			if l == changedLine {
				t.Fatalf("%s should not have been notified", who)
			}
		case <-deadline:
			return
		}
	}
}

// mutateCasa makes a change that notifies the casa's members: a rename.
func mutateCasa(t *testing.T, c *apitest.Client) {
	t.Helper()
	c.Do("PATCH", c.CPath(""), map[string]any{"name": "Casa"}, 200, nil)
}

func TestSSEReachesTheSameUsersOtherTabs(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	tab1, tab2 := apitest.OpenStream(t, ana), apitest.OpenStream(t, ana)

	mutateCasa(t, ana)
	expectChanged(t, tab1, "the tab that made the change")
	expectChanged(t, tab2, "Ana's other tab")
}

func TestSSEReachesTheCasaMembersOnly(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	caio := app.Register("Caio", "caio@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	biaStream, caioStream := apitest.OpenStream(t, bia), apitest.OpenStream(t, caio)

	mutateCasa(t, ana)
	expectChanged(t, biaStream, "Bia, a member")
	expectQuiet(t, caioStream, "Caio, outside the casa")
}

func TestSSECreatingACasaReachesTheCreatorsOtherTabs(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	anaStream, biaStream := apitest.OpenStream(t, ana), apitest.OpenStream(t, bia)

	ana.Do("POST", "/api/casas", map[string]any{"name": "Viagem"}, 201, nil)
	expectChanged(t, anaStream, "Ana")
	expectQuiet(t, biaStream, "Bia")
}

func TestSSEDeletingACasaReachesItsFormerMembers(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "reader")
	anaStream, biaStream := apitest.OpenStream(t, ana), apitest.OpenStream(t, bia)

	ana.Do("DELETE", ana.CPath(""), nil, 204, nil)
	expectChanged(t, anaStream, "Ana")
	expectChanged(t, biaStream, "Bia")
}

func TestSSERenamingACasaReachesItsMembers(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "reader")
	biaStream := apitest.OpenStream(t, bia)

	ana.Do("PATCH", ana.CPath(""), map[string]any{"name": "Casa"}, 200, nil)
	expectChanged(t, biaStream, "Bia")
}

func TestSSEAddingAMemberReachesTheNewMember(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	biaStream := apitest.OpenStream(t, bia)

	apitest.ShareCasa(ana, bia, "editor")
	expectChanged(t, biaStream, "Bia, just added")
}

func TestSSEChangingAMemberReachesThatMember(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	biaStream := apitest.OpenStream(t, bia)

	ana.Do("PATCH", ana.CPath("/members/%d", bia.User.ID), map[string]any{"role": "reader"}, 200, nil)
	expectChanged(t, biaStream, "Bia, whose role changed")
}

func TestSSERemovingAMemberReachesTheRemovedUser(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	anaStream, biaStream := apitest.OpenStream(t, ana), apitest.OpenStream(t, bia)

	ana.Do("DELETE", ana.CPath("/members/%d", bia.User.ID), nil, 204, nil)
	expectChanged(t, biaStream, "Bia, just removed")
	expectChanged(t, anaStream, "Ana, the owner")
}

func TestSSERenamingYourselfReachesYourOtherTabsAndCoMembers(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	caio := app.Register("Caio", "caio@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	anaStream, biaStream, caioStream := apitest.OpenStream(t, ana), apitest.OpenStream(t, bia), apitest.OpenStream(t, caio)

	ana.Do("PATCH", "/api/me", map[string]string{"name": "Ana Maria"}, 200, nil)
	expectChanged(t, anaStream, "Ana's other tab")
	expectChanged(t, biaStream, "Bia, who shares a casa")
	expectQuiet(t, caioStream, "Caio, who shares nothing")
}

func TestSSENeedsASession(t *testing.T) {
	app := apitest.New(t)
	if status := app.Anon().Status("GET", "/api/events", nil); status != 401 {
		t.Fatalf("status %d, want 401", status)
	}
}

func TestSSEOldPerCasaRouteIsGone(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	ana.Do("GET", ana.CPath("/events"), nil, 404, nil)
}

// The change is saved before the notice goes out: a client that hangs up right after must not keep the others in the dark.
func TestNotifyCasaSurvivesACancelledRequest(t *testing.T) {
	app := apitest.New(t)
	ana := app.Register("Ana", "ana@example.com")
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	ch := app.Server().Bus.Subscribe(bia.User.ID)
	defer app.Server().Bus.Unsubscribe(bia.User.ID, ch)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	app.Server().NotifyCasa(ctx, ana.CasaID)
	select {
	case <-ch:
	default:
		t.Fatal("Bia was not notified")
	}
}
