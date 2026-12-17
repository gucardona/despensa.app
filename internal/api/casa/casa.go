package casa

import (
	"context"
	"database/sql"
	"net/http"
	"strings"

	"despensa/internal/api/httpx"
)

// CasaDTO is a casa as the API returns it, with the caller's role in it.
type CasaDTO struct { //nolint:revive // moved unchanged, see docs/security.md
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	OwnerName string `json:"ownerName"`
}

// CasasFor returns the casas userID is a member of.
func (s *Handler) CasasFor(ctx context.Context, userID int64) ([]CasaDTO, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT w.id, w.name, me.role, u.name
		FROM casas w
		JOIN casa_members me ON me.casa_id = w.id AND me.user_id = ?
		JOIN casa_members ow ON ow.casa_id = w.id AND ow.role = 'owner'
		JOIN users u ON u.id = ow.user_id
		ORDER BY w.created_at, w.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // moved unchanged, see docs/security.md
	out := []CasaDTO{}
	for rows.Next() {
		var d CasaDTO
		if err := rows.Scan(&d.ID, &d.Name, &d.Role, &d.OwnerName); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// casaByID returns casaID as seen by userID.
func (s *Handler) casaByID(ctx context.Context, userID, casaID int64) (CasaDTO, error) {
	var d CasaDTO
	err := s.DB.QueryRowContext(ctx, `
		SELECT w.id, w.name, me.role, u.name
		FROM casas w
		JOIN casa_members me ON me.casa_id = w.id AND me.user_id = ?
		JOIN casa_members ow ON ow.casa_id = w.id AND ow.role = 'owner'
		JOIN users u ON u.id = ow.user_id
		WHERE w.id = ?`, userID, casaID).Scan(&d.ID, &d.Name, &d.Role, &d.OwnerName)
	return d, err
}

// CreateCasa inserts the casa, the owner and the defaults the casa starts with.
func CreateCasa(ctx context.Context, q httpx.Querier, name string, ownerID int64) (int64, error) {
	var id int64
	if err := q.QueryRowContext(ctx, `INSERT INTO casas (name) VALUES (?) RETURNING id`, name).Scan(&id); err != nil {
		return 0, err
	}
	if _, err := q.ExecContext(ctx, `INSERT INTO casa_members (casa_id, user_id, role) VALUES (?, ?, 'owner')`,
		id, ownerID); err != nil {
		return 0, err
	}
	return id, seedCasa(ctx, q, id)
}

// listCasas handles GET /api/casas: the caller's casas.
func (s *Handler) listCasas(w http.ResponseWriter, r *http.Request) error {
	list, err := s.CasasFor(r.Context(), httpx.UserIDFrom(r.Context()))
	if err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, list)
	return nil
}

// validCasaName requires a name of 1 to 60 characters.
func validCasaName(fe httpx.FieldErrors, name string) {
	if name == "" || len([]rune(name)) > 60 {
		fe.Add("name", "obrigatório, até 60 caracteres")
	}
}

// createCasa handles POST /api/casas: a new casa owned by the caller.
func (s *Handler) createCasa(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Name string `json:"name"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	in.Name = strings.TrimSpace(in.Name)
	fe := httpx.FieldErrors{}
	validCasaName(fe, in.Name)
	if err := fe.Err(); err != nil {
		return err
	}
	userID := httpx.UserIDFrom(r.Context())
	var id int64
	err := s.InTx(r.Context(), func(tx *sql.Tx) (err error) {
		id, err = CreateCasa(r.Context(), tx, in.Name, userID)
		return err
	})
	if err != nil {
		return err
	}
	d, err := s.casaByID(r.Context(), userID, id)
	if err != nil {
		return err
	}
	s.NotifyUsers(userID) // the creator's other tabs list the new casa
	httpx.WriteJSON(w, http.StatusCreated, d)
	return nil
}

// updateCasa handles PATCH /api/casas/{casaID}: name, owner only.
func (s *Handler) updateCasa(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Name *string `json:"name"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	if in.Name == nil {
		return httpx.ErrBadRequest("Nenhuma alteração informada")
	}
	casaID := httpx.CasaIDFrom(r.Context())
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		fe := httpx.FieldErrors{}
		validCasaName(fe, name)
		if err := fe.Err(); err != nil {
			return err
		}
		if _, err := s.DB.ExecContext(r.Context(), `UPDATE casas SET name = ? WHERE id = ?`, name, casaID); err != nil {
			return err
		}
	}
	d, err := s.casaByID(r.Context(), httpx.UserIDFrom(r.Context()), casaID)
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, d)
	return nil
}

// deleteCasa handles DELETE /api/casas/{casaID}, owner only, and notifies every member.
func (s *Handler) deleteCasa(w http.ResponseWriter, r *http.Request) error {
	casaID := httpx.CasaIDFrom(r.Context())
	members, err := s.CasaMembers(r.Context(), casaID) // read before the delete takes them away
	if err != nil {
		return err
	}
	if _, err := s.DB.ExecContext(r.Context(), `DELETE FROM casas WHERE id = ?`, casaID); err != nil {
		return err
	}
	s.NotifyUsers(members...)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
