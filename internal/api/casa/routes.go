// Package casa serves casas and their members: the list, create, update and delete of casas,
// membership and roles, and the access check for /api/casas/{casaID}.
package casa

import (
	"net/http"

	"despensa/internal/api/httpx"
)

// Handler serves the casa and member routes.
type Handler struct {
	*httpx.Env
}

// Routes registers the casa and member routes on mux. user wraps a route that needs a session and
// inCasa one that also needs membership of the casa in the path.
func (s *Handler) Routes(mux *http.ServeMux, user func(httpx.HandlerFunc) http.Handler, inCasa httpx.RouteWrap) {
	mux.Handle("GET /api/casas", user(s.listCasas))
	mux.Handle("POST /api/casas", user(s.createCasa))
	mux.Handle("PATCH /api/casas/{casaID}", inCasa(httpx.RoleOwner, s.updateCasa))
	mux.Handle("DELETE /api/casas/{casaID}", inCasa(httpx.RoleOwner, s.deleteCasa))
	mux.Handle("GET /api/casas/{casaID}/members", inCasa(httpx.RoleReader, s.listMembers))
	mux.Handle("POST /api/casas/{casaID}/members", inCasa(httpx.RoleOwner, s.addMember))
	mux.Handle("PATCH /api/casas/{casaID}/members/{userID}", inCasa(httpx.RoleOwner, s.updateMember))
	mux.Handle("DELETE /api/casas/{casaID}/members/{userID}", inCasa(httpx.RoleReader, s.removeMember)) // owner or the member themselves: checked in the handler
}
