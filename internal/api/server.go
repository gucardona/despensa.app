// Package api serves the JSON API under /api, the web app and /healthz.
package api

import (
	"database/sql"
	"io/fs"
	"log/slog"
	"net/http"
	"time"

	"despensa/internal/api/auth"
	"despensa/internal/api/casa"
	"despensa/internal/api/diet"
	"despensa/internal/api/httpx"
	"despensa/internal/api/pantry"
	"despensa/internal/config"
	"despensa/internal/events"
)

// Server holds what the HTTP handlers share: the database, the settings and the background services.
type Server struct {
	*httpx.Env
	casa   *casa.Handler
	auth   *auth.Handler
	pantry *pantry.Handler
	diet   *diet.Handler
}

// New returns a Server ready to route requests.
func New(db *sql.DB, cfg config.Config, bus *events.Bus, log *slog.Logger) *Server {
	env := &httpx.Env{DB: db, Cfg: cfg, Bus: bus, Log: log, Now: time.Now}
	c := &casa.Handler{Env: env}
	return &Server{Env: env, casa: c, auth: auth.New(env, httpx.NewRateLimiter(10, 15*time.Minute), c), pantry: &pantry.Handler{Env: env}, diet: &diet.Handler{Env: env}}
}

// Routes returns the handler for every route: the API, /healthz and the web app served from spa,
// wrapped in logging, panic recovery and the security headers.
func (s *Server) Routes(spa fs.FS) http.Handler {
	mux := http.NewServeMux()
	public := s.Handle
	user := func(h httpx.HandlerFunc) http.Handler { return s.auth.RequireUser(s.Handle(h)) }
	inCasa := func(minRole httpx.Role, h httpx.HandlerFunc) http.Handler {
		return s.auth.RequireUser(s.casa.RequireCasa(minRole, s.Handle(h)))
	}

	s.auth.Routes(mux, public, user)
	mux.Handle("GET /api/events", user(s.events))

	s.casa.Routes(mux, user, inCasa)
	s.pantry.Routes(mux, inCasa)
	s.diet.Routes(mux, inCasa)

	mux.HandleFunc("GET /healthz", s.healthz)
	mux.Handle("/api/", public(func(http.ResponseWriter, *http.Request) error { return httpx.ErrNotFound }))
	mux.Handle("/", spaHandler(spa))

	return s.logRequests(s.recoverPanic(s.securityHeaders(s.devCORS(s.sameOriginWrites(mux)))))
}

// healthz answers "ok" while the database responds, and 503 otherwise.
func (s *Server) healthz(w http.ResponseWriter, r *http.Request) {
	if err := s.DB.PingContext(r.Context()); err != nil {
		http.Error(w, "database unavailable", http.StatusServiceUnavailable)
		return
	}
	_, _ = w.Write([]byte("ok"))
}
