package diet

import (
	"context"
	"database/sql"
	"math"
	"net/http"
	"slices"
	"strings"

	"despensa/internal/api/httpx"
	"despensa/internal/catalog"
)

// EntryDTO is what one meal has of one item, in the item's base unit as eaten.
type EntryDTO struct {
	ID          int64  `json:"id"`
	ItemID      int64  `json:"itemId"`
	Name        string `json:"name"`
	Measure     string `json:"measure"`
	Amount      int64  `json:"amount"`
	DaysPerWeek int    `json:"daysPerWeek"`
}

// MealDTO is a meal with its entries.
type MealDTO struct {
	ID       int64      `json:"id"`
	Name     string     `json:"name"`
	Position int        `json:"position"`
	Entries  []EntryDTO `json:"entries"`
}

// PerItemDTO is the raw daily need of an item over all meals: grams, ml or units per day, after the yield.
type PerItemDTO struct {
	ItemID   int64  `json:"itemId"`
	Name     string `json:"name"`
	Measure  string `json:"measure"`
	DailyRaw int64  `json:"dailyRaw"`
}

// MealsDTO is the body of GET /meals.
type MealsDTO struct {
	Meals   []MealDTO    `json:"meals"`
	PerItem []PerItemDTO `json:"perItem"`
}

// errDuplicateMeal is the 409 for a meal name that the casa already has.
var errDuplicateMeal = httpx.ErrConflict("Já existe uma refeição com esse nome.")

// mealNameMax is the longest meal name, in characters.
const mealNameMax = 40

// listMeals handles GET /meals: the meals by position with their entries (archived items left out) and the
// raw daily need of each item that has entries.
func (s *Handler) listMeals(w http.ResponseWriter, r *http.Request) error {
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	out := MealsDTO{Meals: []MealDTO{}, PerItem: []PerItemDTO{}}
	byID := map[int64]*MealDTO{}

	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, position FROM meals WHERE casa_id = ? ORDER BY position, id`, casaID)
	if err != nil {
		return err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	for rows.Next() {
		m := MealDTO{Entries: []EntryDTO{}}
		if err := rows.Scan(&m.ID, &m.Name, &m.Position); err != nil {
			return err
		}
		out.Meals = append(out.Meals, m)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range out.Meals {
		byID[out.Meals[i].ID] = &out.Meals[i]
	}

	erows, err := s.DB.QueryContext(ctx, `
		SELECT d.id, d.meal_id, d.item_id, i.name, i.measure, d.amount, d.days_per_week
		FROM diet_entries d JOIN items i ON i.id = d.item_id
		WHERE d.casa_id = ? AND i.archived_at IS NULL`, casaID)
	if err != nil {
		return err
	}
	defer erows.Close() //nolint:errcheck,gosec // read-only rows
	items := map[int64]*PerItemDTO{}
	var ids []int64
	for erows.Next() {
		var mealID int64
		var e EntryDTO
		if err := erows.Scan(&e.ID, &mealID, &e.ItemID, &e.Name, &e.Measure, &e.Amount, &e.DaysPerWeek); err != nil {
			return err
		}
		if m := byID[mealID]; m != nil {
			m.Entries = append(m.Entries, e)
		}
		if items[e.ItemID] == nil {
			items[e.ItemID] = &PerItemDTO{ItemID: e.ItemID, Name: e.Name, Measure: e.Measure}
			ids = append(ids, e.ItemID)
		}
	}
	if err := erows.Err(); err != nil {
		return err
	}
	for i := range out.Meals {
		slices.SortStableFunc(out.Meals[i].Entries, func(a, b EntryDTO) int {
			return strings.Compare(catalog.Fold(a.Name), catalog.Fold(b.Name))
		})
	}

	fc, err := s.forecasts().Forecasts(ctx, s.DB, casaID, ids)
	if err != nil {
		return err
	}
	for _, id := range ids {
		p := items[id]
		p.DailyRaw = int64(math.Round(fc[id].DietRate))
		out.PerItem = append(out.PerItem, *p)
	}
	slices.SortStableFunc(out.PerItem, func(a, b PerItemDTO) int {
		return strings.Compare(catalog.Fold(a.Name), catalog.Fold(b.Name))
	})
	httpx.WriteJSON(w, http.StatusOK, out)
	return nil
}

// mealName reads and validates the name of a meal request.
func mealName(w http.ResponseWriter, r *http.Request) (string, error) {
	var in struct {
		Name string `json:"name"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return "", err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > mealNameMax {
		return "", httpx.ValidationError(map[string]string{"name": "obrigatório, até 40 caracteres"})
	}
	return name, nil
}

// hasMealNamed reports whether a meal of the casa other than exceptID has the name, ignoring case and accents.
func hasMealNamed(ctx context.Context, q httpx.Querier, casaID, exceptID int64, name string) (bool, error) {
	rows, err := q.QueryContext(ctx, `SELECT name FROM meals WHERE casa_id = ? AND id <> ?`, casaID, exceptID)
	if err != nil {
		return false, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	want := catalog.Fold(name)
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			return false, err
		}
		if catalog.Fold(n) == want {
			return true, nil
		}
	}
	return false, rows.Err()
}

// createMeal handles POST /meals: a new meal after the last one.
func (s *Handler) createMeal(w http.ResponseWriter, r *http.Request) error {
	name, err := mealName(w, r)
	if err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	m := MealDTO{Name: name, Entries: []EntryDTO{}}
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		if dup, err := hasMealNamed(ctx, tx, casaID, 0, name); err != nil {
			return err
		} else if dup {
			return errDuplicateMeal
		}
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(position), 0) + 1 FROM meals WHERE casa_id = ?`, casaID).Scan(&m.Position); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO meals (casa_id, name, position) VALUES (?, ?, ?)`, casaID, name, m.Position)
		if err != nil {
			return err
		}
		m.ID, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusCreated, m)
	return nil
}

// renameMeal handles PATCH /meals/{id}.
func (s *Handler) renameMeal(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	name, err := mealName(w, r)
	if err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	m := MealDTO{ID: id, Name: name}
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT position FROM meals WHERE casa_id = ? AND id = ?`, casaID, id).Scan(&m.Position); err != nil {
			return err
		}
		if dup, err := hasMealNamed(ctx, tx, casaID, id, name); err != nil {
			return err
		} else if dup {
			return errDuplicateMeal
		}
		_, err := tx.ExecContext(ctx, `UPDATE meals SET name = ? WHERE casa_id = ? AND id = ?`, name, casaID, id)
		return err
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, m)
	return nil
}

// deleteMeal handles DELETE /meals/{id}: the meal and its entries.
func (s *Handler) deleteMeal(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM diet_entries WHERE casa_id = ? AND meal_id = ?`, casaID, id); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM meals WHERE casa_id = ? AND id = ?`, casaID, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return httpx.ErrNotFound
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
