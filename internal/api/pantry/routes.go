// Package pantry serves the casa's pantry: the catalog search and the items with their forecasts.
package pantry

import (
	"net/http"

	"despensa/internal/api/httpx"
)

// Handler serves the catalog and item routes.
type Handler struct {
	*httpx.Env
}

// Routes registers the catalog and item routes on mux. inCasa wraps a route that needs membership of the
// casa in the path.
func (s *Handler) Routes(mux *http.ServeMux, inCasa httpx.RouteWrap) {
	const base = "/api/casas/{casaID}"
	mux.Handle("GET "+base+"/catalog", inCasa(httpx.RoleReader, s.searchCatalog))
	mux.Handle("GET "+base+"/items", inCasa(httpx.RoleReader, s.listItems))
	mux.Handle("POST "+base+"/items", inCasa(httpx.RoleEditor, s.createItem))
	mux.Handle("GET "+base+"/items/{id}", inCasa(httpx.RoleReader, s.getItem))
	mux.Handle("PATCH "+base+"/items/{id}", inCasa(httpx.RoleEditor, s.updateItem))
	mux.Handle("DELETE "+base+"/items/{id}", inCasa(httpx.RoleEditor, s.deleteItem))
}
