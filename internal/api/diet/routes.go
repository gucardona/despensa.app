// Package diet serves the household diet (meals and what is eaten at each) and the casa settings the
// forecast reads.
package diet

import (
	"net/http"

	"despensa/internal/api/httpx"
	"despensa/internal/api/pantry"
)

// Handler serves the meal, diet entry and settings routes.
type Handler struct {
	*httpx.Env
}

// Routes registers the meal, diet entry and settings routes on mux. inCasa wraps a route that needs
// membership of the casa in the path.
func (s *Handler) Routes(mux *http.ServeMux, inCasa httpx.RouteWrap) {
	const base = "/api/casas/{casaID}"
	mux.Handle("GET "+base+"/meals", inCasa(httpx.RoleReader, s.listMeals))
	mux.Handle("POST "+base+"/meals", inCasa(httpx.RoleEditor, s.createMeal))
	mux.Handle("PATCH "+base+"/meals/{id}", inCasa(httpx.RoleEditor, s.renameMeal))
	mux.Handle("DELETE "+base+"/meals/{id}", inCasa(httpx.RoleEditor, s.deleteMeal))
	mux.Handle("POST "+base+"/diet", inCasa(httpx.RoleEditor, s.createEntry))
	mux.Handle("PATCH "+base+"/diet/{id}", inCasa(httpx.RoleEditor, s.updateEntry))
	mux.Handle("DELETE "+base+"/diet/{id}", inCasa(httpx.RoleEditor, s.deleteEntry))
	mux.Handle("GET "+base+"/settings", inCasa(httpx.RoleReader, s.getSettings))
	mux.Handle("PATCH "+base+"/settings", inCasa(httpx.RoleOwner, s.updateSettings))
}

// forecasts returns the pantry loader, the one place that turns items into forecasts.
func (s *Handler) forecasts() *pantry.Handler { return &pantry.Handler{Env: s.Env} }
