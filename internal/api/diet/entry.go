package diet

import (
	"database/sql"
	"net/http"

	"despensa/internal/api/httpx"
)

// amountMax is the largest amount of an entry, in the item's base unit.
const amountMax = 1_000_000

// errDuplicateEntry is the 409 for an item that the meal already has.
var errDuplicateEntry = httpx.ErrConflict("Esse item já está nessa refeição.")

// checkAmount records an error when amount is out of range.
func checkAmount(fe httpx.FieldErrors, amount int64) {
	if amount < 1 || amount > amountMax {
		fe.Add("amount", "deve ser entre 1 e 1000000")
	}
}

// checkDays records an error when days is not a day count of a week.
func checkDays(fe httpx.FieldErrors, days int) {
	if days < 1 || days > 7 {
		fe.Add("daysPerWeek", "deve ser entre 1 e 7")
	}
}

// createEntry handles POST /diet: adds an item to a meal. Both must belong to the casa and the item must not
// be archived.
func (s *Handler) createEntry(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		MealID      int64 `json:"mealId"`
		ItemID      int64 `json:"itemId"`
		Amount      int64 `json:"amount"`
		DaysPerWeek *int  `json:"daysPerWeek"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	days := 7
	if in.DaysPerWeek != nil {
		days = *in.DaysPerWeek
	}
	fe := httpx.FieldErrors{}
	checkAmount(fe, in.Amount)
	checkDays(fe, days)
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	e := EntryDTO{ItemID: in.ItemID, Amount: in.Amount, DaysPerWeek: days}
	err := s.InTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM meals WHERE casa_id = ? AND id = ?`, casaID, in.MealID).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			fe.Add("mealId", "refeição não encontrada")
		}
		err := tx.QueryRowContext(ctx, `SELECT name, measure FROM items WHERE casa_id = ? AND id = ? AND archived_at IS NULL`,
			casaID, in.ItemID).Scan(&e.Name, &e.Measure)
		if err == sql.ErrNoRows {
			fe.Add("itemId", "item não encontrado")
		} else if err != nil {
			return err
		}
		if err := fe.Err(); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO diet_entries (casa_id, meal_id, item_id, amount, days_per_week) VALUES (?, ?, ?, ?, ?)`,
			casaID, in.MealID, in.ItemID, in.Amount, days)
		if httpx.IsUnique(err) {
			return errDuplicateEntry
		} else if err != nil {
			return err
		}
		e.ID, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusCreated, e)
	return nil
}

// updateEntry handles PATCH /diet/{id}: changes the amount and/or the days per week.
func (s *Handler) updateEntry(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Amount      *int64 `json:"amount"`
		DaysPerWeek *int   `json:"daysPerWeek"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	fe := httpx.FieldErrors{}
	if in.Amount != nil {
		checkAmount(fe, *in.Amount)
	}
	if in.DaysPerWeek != nil {
		checkDays(fe, *in.DaysPerWeek)
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	var e EntryDTO
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `
			SELECT d.item_id, i.name, i.measure, d.amount, d.days_per_week
			FROM diet_entries d JOIN items i ON i.id = d.item_id
			WHERE d.casa_id = ? AND d.id = ?`, casaID, id).Scan(&e.ItemID, &e.Name, &e.Measure, &e.Amount, &e.DaysPerWeek)
		if err != nil {
			return err // sql.ErrNoRows is a 404
		}
		if err := fe.Err(); err != nil {
			return err
		}
		e.ID = id
		if in.Amount != nil {
			e.Amount = *in.Amount
		}
		if in.DaysPerWeek != nil {
			e.DaysPerWeek = *in.DaysPerWeek
		}
		_, err = tx.ExecContext(ctx, `UPDATE diet_entries SET amount = ?, days_per_week = ? WHERE casa_id = ? AND id = ?`,
			e.Amount, e.DaysPerWeek, casaID, id)
		return err
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, e)
	return nil
}

// deleteEntry handles DELETE /diet/{id}.
func (s *Handler) deleteEntry(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	res, err := s.DB.ExecContext(r.Context(), `DELETE FROM diet_entries WHERE casa_id = ? AND id = ?`, httpx.CasaIDFrom(r.Context()), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return httpx.ErrNotFound
	}
	s.Mutated(r)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
