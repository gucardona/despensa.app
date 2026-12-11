package casa

import (
	"net/http"

	"despensa/internal/api/httpx"
)

// RequireCasa requires the user to be a member of the casa in the path with role >= minRole.
// Non-members get 404 so the casa's existence is not revealed.
func (s *Handler) RequireCasa(minRole httpx.Role, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		casaID, err := httpx.PathID(r, "casaID")
		if err != nil {
			s.WriteError(w, r, err)
			return
		}
		var roleStr string
		err = s.DB.QueryRowContext(r.Context(),
			`SELECT role FROM casa_members WHERE casa_id = ? AND user_id = ?`,
			casaID, httpx.UserIDFrom(r.Context())).Scan(&roleStr)
		if err != nil {
			s.WriteError(w, r, err) // ErrNoRows → 404
			return
		}
		have, _ := httpx.ParseRole(roleStr)
		if have < minRole {
			s.WriteError(w, r, httpx.ErrForbidden)
			return
		}
		ctx := httpx.WithCasa(r.Context(), casaID, have)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
