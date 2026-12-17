// Package pantry serves the casa's pantry: the catalog search, the items with their forecasts and the
// quick ops (purchase, finish, stock, list) with their undo.
package pantry

import (
	"net/http"

	"despensa/internal/api/httpx"
)

// Handler serves the catalog, item and quick op routes.
type Handler struct {
	*httpx.Env
}

// Routes registers the catalog, item and quick op routes on mux. inCasa wraps a route that needs
// membership of the casa in the path.
func (s *Handler) Routes(mux *http.ServeMux, inCasa httpx.RouteWrap) {
	const base = "/api/casas/{casaID}"
	mux.Handle("GET "+base+"/catalog", inCasa(httpx.RoleReader, s.searchCatalog))
	mux.Handle("GET "+base+"/items", inCasa(httpx.RoleReader, s.listItems))
	mux.Handle("POST "+base+"/items", inCasa(httpx.RoleEditor, s.createItem))
	mux.Handle("GET "+base+"/items/{id}", inCasa(httpx.RoleReader, s.getItem))
	mux.Handle("PATCH "+base+"/items/{id}", inCasa(httpx.RoleEditor, s.updateItem))
	mux.Handle("DELETE "+base+"/items/{id}", inCasa(httpx.RoleEditor, s.deleteItem))
	mux.Handle("POST "+base+"/items/{id}/purchase", inCasa(httpx.RoleEditor, s.purchaseItem))
	mux.Handle("POST "+base+"/items/{id}/finish", inCasa(httpx.RoleEditor, s.finishItem))
	mux.Handle("PUT "+base+"/items/{id}/stock", inCasa(httpx.RoleEditor, s.setStock))
	mux.Handle("GET "+base+"/list", inCasa(httpx.RoleReader, s.getList))
	mux.Handle("DELETE "+base+"/list/{itemID}", inCasa(httpx.RoleEditor, s.deleteListEntry))
	mux.Handle("POST "+base+"/list", inCasa(httpx.RoleEditor, s.addToList))
	mux.Handle("POST "+base+"/ops/{opId}/undo", inCasa(httpx.RoleEditor, s.undoOpRoute))
	mux.Handle("POST "+base+"/ops", inCasa(httpx.RoleEditor, s.applyOps))
}
