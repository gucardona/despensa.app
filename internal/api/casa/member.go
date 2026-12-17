package casa

import (
	"context"
	"database/sql"
	"net/http"
	"strings"

	"despensa/internal/api/httpx"
)

// memberDTO is a casa member as the API returns it.
type memberDTO struct {
	UserID int64  `json:"userId"`
	Name   string `json:"name"`
	Email  string `json:"email"`
	Role   string `json:"role"`
}

// memberByID returns userID's membership in casaID.
func (s *Handler) memberByID(ctx context.Context, casaID, userID int64) (memberDTO, error) {
	var m memberDTO
	err := s.DB.QueryRowContext(ctx, `
		SELECT u.id, u.name, u.email, wm.role
		FROM casa_members wm JOIN users u ON u.id = wm.user_id
		WHERE wm.casa_id = ? AND wm.user_id = ?`, casaID, userID).
		Scan(&m.UserID, &m.Name, &m.Email, &m.Role)
	return m, err
}

// listMembers handles GET /members.
func (s *Handler) listMembers(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.QueryContext(r.Context(), `
		SELECT u.id, u.name, u.email, wm.role
		FROM casa_members wm JOIN users u ON u.id = wm.user_id
		WHERE wm.casa_id = ?
		ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.name, u.id`,
		httpx.CasaIDFrom(r.Context()))
	if err != nil {
		return err
	}
	defer rows.Close() //nolint:errcheck,gosec // moved unchanged, see docs/security.md
	out := []memberDTO{}
	for rows.Next() {
		var m memberDTO
		if err := rows.Scan(&m.UserID, &m.Name, &m.Email, &m.Role); err != nil {
			return err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, out)
	return nil
}

// addMember handles POST /members: adds an existing user, by e-mail, as editor or reader.
func (s *Handler) addMember(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	if rl, ok := httpx.ParseRole(in.Role); !ok || rl == httpx.RoleOwner {
		return httpx.ValidationError(map[string]string{"role": "deve ser editor ou reader"})
	}
	var userID int64
	if err := s.DB.QueryRowContext(r.Context(), `SELECT id FROM users WHERE email = ?`, in.Email).Scan(&userID); err != nil {
		if err == sql.ErrNoRows {
			return httpx.ErrNotFoundMsg("Usuário não encontrado")
		}
		return err
	}
	casaID := httpx.CasaIDFrom(r.Context())
	if _, err := s.DB.ExecContext(r.Context(),
		`INSERT INTO casa_members (casa_id, user_id, role) VALUES (?, ?, ?)`, casaID, userID, in.Role); err != nil {
		if httpx.IsUnique(err) {
			return httpx.ErrConflict("Usuário já faz parte da casa")
		}
		return err
	}
	m, err := s.memberByID(r.Context(), casaID, userID)
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusCreated, m)
	return nil
}

// updateMember handles PATCH /members/{userID}: role.
// The owner's role cannot change.
func (s *Handler) updateMember(w http.ResponseWriter, r *http.Request) error {
	target, err := httpx.PathID(r, "userID")
	if err != nil {
		return err
	}
	var in struct {
		Role *string `json:"role"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	casaID := httpx.CasaIDFrom(r.Context())
	cur, err := s.memberByID(r.Context(), casaID, target)
	if err != nil {
		return err
	}
	if in.Role != nil {
		if cur.Role == "owner" {
			return httpx.ErrBadRequest("O papel do owner não pode ser alterado")
		}
		if rl, ok := httpx.ParseRole(*in.Role); !ok || rl == httpx.RoleOwner {
			return httpx.ValidationError(map[string]string{"role": "deve ser editor ou reader"})
		}
		if _, err := s.DB.ExecContext(r.Context(), `UPDATE casa_members SET role = ? WHERE casa_id = ? AND user_id = ?`,
			*in.Role, casaID, target); err != nil {
			return err
		}
	}
	m, err := s.memberByID(r.Context(), casaID, target)
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, m)
	return nil
}

// removeMember handles DELETE /members/{userID}: the owner removes a member, or a member leaves.
// The owner cannot leave.
func (s *Handler) removeMember(w http.ResponseWriter, r *http.Request) error {
	target, err := httpx.PathID(r, "userID")
	if err != nil {
		return err
	}
	me := httpx.UserIDFrom(r.Context())
	if httpx.RoleFrom(r.Context()) != httpx.RoleOwner && target != me {
		return httpx.ErrForbidden
	}
	casaID := httpx.CasaIDFrom(r.Context())
	cur, err := s.memberByID(r.Context(), casaID, target)
	if err != nil {
		return err
	}
	if cur.Role == "owner" {
		return httpx.ErrBadRequest("O owner não pode ser removido nem sair da casa")
	}
	if _, err := s.DB.ExecContext(r.Context(), `DELETE FROM casa_members WHERE casa_id = ? AND user_id = ?`,
		casaID, target); err != nil {
		return err
	}
	s.Mutated(r)
	s.NotifyUsers(target) // no longer a member, so mutated does not reach them
	w.WriteHeader(http.StatusNoContent)
	return nil
}
