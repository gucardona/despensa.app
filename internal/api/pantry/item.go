package pantry

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"despensa/internal/api/httpx"
	"despensa/internal/catalog"
	"despensa/internal/forecast"
)

// ForecastDTO is the forecast of an item. A nil rate means there is no such rate.
type ForecastDTO struct {
	DietRate     *float64 `json:"dietRate"`
	MeasuredRate *float64 `json:"measuredRate"`
	Measures     int      `json:"measures"`
	Used         string   `json:"used"` // "consumption" | "diet" | "" (no forecast)
	DaysLeft     *int     `json:"daysLeft"`
	ToBuy        int64    `json:"toBuy"`
	Disagree     bool     `json:"disagree"`
}

// ItemDTO is an item as the API returns it.
type ItemDTO struct {
	ID             int64   `json:"id"`
	CatalogKey     *string `json:"catalogKey"`
	Name           string  `json:"name"`
	Category       string  `json:"category"`
	Measure        string  `json:"measure"`
	UnitName       string  `json:"unitName"`
	UnitContent    int64   `json:"unitContent"`
	Weighed        bool    `json:"weighed"`
	YieldBp        *int64  `json:"yieldBp"`
	ForecastSource *string `json:"forecastSource"`
	Note           string  `json:"note"`
	Archived       bool    `json:"archived"`
	UnitsAtHome    int     `json:"unitsAtHome"`
	// ContentAtHome is the sum of the content of the unfinished units, in base units (g, ml or un).
	ContentAtHome int64       `json:"contentAtHome"`
	Forecast      ForecastDTO `json:"forecast"`
}

// UnitDTO is one unit in the history of an item.
type UnitDTO struct {
	ID         int64   `json:"id"`
	Content    int64   `json:"content"`
	Origin     string  `json:"origin"`
	AcquiredOn string  `json:"acquiredOn"`
	FinishedOn *string `json:"finishedOn"`
	EndReason  *string `json:"endReason"`
}

// ItemDetailDTO is an item with the last units it had.
type ItemDetailDTO struct {
	ItemDTO
	History []UnitDTO `json:"history"`
}

// historyLimit is how many units the item detail lists.
const historyLimit = 50

// searchLimit is how many catalog entries a search returns.
const searchLimit = 20

// measures lists the valid measures.
var measures = []string{"mass", "volume", "count"}

// itemCols selects the columns scanItem reads.
const itemCols = `id, catalog_key, name, category, measure, unit_name, unit_content, weighed, yield_bp,
	forecast_source, note, archived_at IS NOT NULL`

// scanItem reads one row selected with itemCols.
func scanItem(sc interface{ Scan(...any) error }) (ItemDTO, error) {
	var it ItemDTO
	err := sc.Scan(&it.ID, &it.CatalogKey, &it.Name, &it.Category, &it.Measure, &it.UnitName, &it.UnitContent,
		&it.Weighed, &it.YieldBp, &it.ForecastSource, &it.Note, &it.Archived)
	return it, err
}

// forecastDTO converts a forecast result to its DTO.
func forecastDTO(r forecast.Result) ForecastDTO {
	d := ForecastDTO{Measures: r.Measures, Used: string(r.Used), ToBuy: r.ToBuy, Disagree: r.Disagree}
	if r.HasDiet {
		v := r.DietRate
		d.DietRate = &v
	}
	if r.HasMeasured {
		v := r.MeasuredRate
		d.MeasuredRate = &v
	}
	if r.DaysLeft >= 0 {
		v := r.DaysLeft
		d.DaysLeft = &v
	}
	return d
}

// withForecasts fills the forecast and the units at home of every item.
func (s *Handler) withForecasts(ctx context.Context, q httpx.Querier, casaID int64, items []ItemDTO) error {
	ids := make([]int64, len(items))
	for i, it := range items {
		ids[i] = it.ID
	}
	fc, content, err := s.loadForecastsAndContent(ctx, q, casaID, ids, s.today())
	if err != nil {
		return err
	}
	for i := range items {
		r := fc[items[i].ID]
		items[i].Forecast = forecastDTO(r)
		items[i].UnitsAtHome = r.UnitsAtHome
		items[i].ContentAtHome = content[items[i].ID]
	}
	return nil
}

// queryItems returns the casa's items matching where (a SQL condition on items, may be empty), sorted by name.
func (s *Handler) queryItems(ctx context.Context, q httpx.Querier, casaID int64, where string, args ...any) ([]ItemDTO, error) {
	query := `SELECT ` + itemCols + ` FROM items WHERE casa_id = ?`
	if where != "" {
		query += ` AND ` + where
	}
	rows, err := q.QueryContext(ctx, query, append([]any{casaID}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	items := []ItemDTO{}
	for rows.Next() {
		it, err := scanItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	slices.SortStableFunc(items, func(a, b ItemDTO) int {
		return strings.Compare(catalog.Fold(a.Name), catalog.Fold(b.Name))
	})
	return items, s.withForecasts(ctx, q, casaID, items)
}

// itemByID returns one item of the casa with its forecast, or sql.ErrNoRows.
func (s *Handler) itemByID(ctx context.Context, q httpx.Querier, casaID, id int64) (ItemDTO, error) {
	items, err := s.queryItems(ctx, q, casaID, `id = ?`, id)
	if err != nil {
		return ItemDTO{}, err
	}
	if len(items) == 0 {
		return ItemDTO{}, sql.ErrNoRows
	}
	return items[0], nil
}

// matchesQuery reports whether every folded word of q prefixes a word of name.
func matchesQuery(name string, q []string) bool {
	nw := strings.Fields(strings.ReplaceAll(catalog.Fold(name), "-", " "))
	for _, w := range q {
		if !slices.ContainsFunc(nw, func(n string) bool { return strings.HasPrefix(n, w) }) {
			return false
		}
	}
	return true
}

// searchCatalog handles GET /catalog?q=: the casa's active items matching first, then catalog entries the
// casa has no active item for.
func (s *Handler) searchCatalog(w http.ResponseWriter, r *http.Request) error {
	casaID := httpx.CasaIDFrom(r.Context())
	q := strings.Fields(strings.ReplaceAll(catalog.Fold(r.URL.Query().Get("q")), "-", " "))
	active, err := s.queryItems(r.Context(), s.DB, casaID, `archived_at IS NULL`)
	if err != nil {
		return err
	}
	items := []ItemDTO{}
	have := map[string]bool{}
	for _, it := range active {
		if it.CatalogKey != nil {
			have[*it.CatalogKey] = true
		}
		if matchesQuery(it.Name, q) {
			items = append(items, it)
		}
	}
	entries := []catalog.Entry{}
	for _, e := range catalog.Search(strings.Join(q, " "), searchLimit+len(have)) {
		if !have[e.Key] && len(entries) < searchLimit {
			entries = append(entries, e)
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"items": items, "catalog": entries})
	return nil
}

// listItems handles GET /items: the active items, plus the archived ones with archived=1.
func (s *Handler) listItems(w http.ResponseWriter, r *http.Request) error {
	where := `archived_at IS NULL`
	if r.URL.Query().Get("archived") == "1" {
		where = ""
	}
	items, err := s.queryItems(r.Context(), s.DB, httpx.CasaIDFrom(r.Context()), where)
	if err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, items)
	return nil
}

// getItem handles GET /items/{id}: the item and its last units.
func (s *Handler) getItem(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	casaID := httpx.CasaIDFrom(r.Context())
	it, err := s.itemByID(r.Context(), s.DB, casaID, id)
	if err != nil {
		return err
	}
	rows, err := s.DB.QueryContext(r.Context(), `
		SELECT id, content, origin, acquired_on, finished_on, end_reason FROM units
		WHERE casa_id = ? AND item_id = ?
		ORDER BY acquired_on DESC, id DESC LIMIT ?`, casaID, id, historyLimit)
	if err != nil {
		return err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	d := ItemDetailDTO{ItemDTO: it, History: []UnitDTO{}}
	for rows.Next() {
		var u UnitDTO
		if err := rows.Scan(&u.ID, &u.Content, &u.Origin, &u.AcquiredOn, &u.FinishedOn, &u.EndReason); err != nil {
			return err
		}
		d.History = append(d.History, u)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, d)
	return nil
}

// optional is a JSON field that may be absent, null or a value.
type optional = json.RawMessage

// isNull reports whether a present field is JSON null.
func isNull(o optional) bool { return string(o) == "null" }

// itemFields are the editable fields of an item, validated by validateFields.
type itemFields struct {
	Name           string
	Category       string
	Measure        string
	UnitName       string
	UnitContent    int64
	Weighed        bool
	YieldBp        *int64
	ForecastSource *string
	Note           string
}

// validateFields records an error for each invalid field of f.
func validateFields(fe httpx.FieldErrors, f *itemFields) {
	f.Name = strings.TrimSpace(f.Name)
	f.UnitName = strings.TrimSpace(f.UnitName)
	f.Note = strings.TrimSpace(f.Note)
	if f.Name == "" || len([]rune(f.Name)) > 60 {
		fe.Add("name", "obrigatório, até 60 caracteres")
	}
	if _, ok := catalog.CategoryIndex(f.Category); !ok {
		fe.Add("category", "categoria inválida")
	}
	if !slices.Contains(measures, f.Measure) {
		fe.Add("measure", "deve ser mass, volume ou count")
	}
	if f.UnitName == "" || len([]rune(f.UnitName)) > 30 {
		fe.Add("unitName", "obrigatório, até 30 caracteres")
	}
	if f.UnitContent <= 0 {
		fe.Add("unitContent", "deve ser maior que zero")
	}
	if f.Weighed && f.Measure == "count" {
		fe.Add("weighed", "só vale para peso ou volume")
	}
	if f.YieldBp != nil && *f.YieldBp < 10000 {
		fe.Add("yieldBp", "deve ser pelo menos 10000")
	}
	if f.ForecastSource != nil && !slices.Contains([]string{"auto", "consumption", "diet"}, *f.ForecastSource) {
		fe.Add("forecastSource", "deve ser auto, consumption ou diet")
	}
	if len([]rune(f.Note)) > 500 {
		fe.Add("note", "até 500 caracteres")
	}
}

// sameName returns the ids of the casa's items, other than exceptID, whose name equals name ignoring case
// and accents; archived selects the archived items or the active ones. Newest first.
func sameName(ctx context.Context, q httpx.Querier, casaID, exceptID int64, name string, archived bool) ([]int64, error) {
	cond := `archived_at IS NULL`
	if archived {
		cond = `archived_at IS NOT NULL`
	}
	rows, err := q.QueryContext(ctx, `SELECT id, name FROM items WHERE casa_id = ? AND id <> ? AND `+cond+` ORDER BY id DESC`, casaID, exceptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	want := catalog.Fold(name)
	var ids []int64
	for rows.Next() {
		var id int64
		var n string
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		if catalog.Fold(n) == want {
			ids = append(ids, id)
		}
	}
	return ids, rows.Err()
}

// errDuplicateName is the 409 for a name that an active item already has.
var errDuplicateName = httpx.ErrConflict("Já existe um item com esse nome.")

// createItem handles POST /items: from a catalog key or free. It returns 201 for a new item and 200 for
// the existing or restored one.
func (s *Handler) createItem(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		CatalogKey     *string `json:"catalogKey"`
		Name           string  `json:"name"`
		Category       string  `json:"category"`
		Measure        string  `json:"measure"`
		UnitName       string  `json:"unitName"`
		UnitContent    int64   `json:"unitContent"`
		Weighed        bool    `json:"weighed"`
		YieldBp        *int64  `json:"yieldBp"`
		ForecastSource *string `json:"forecastSource"`
		Note           string  `json:"note"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	f := itemFields{in.Name, in.Category, in.Measure, in.UnitName, in.UnitContent, in.Weighed, in.YieldBp, in.ForecastSource, in.Note}
	if in.CatalogKey != nil {
		e, ok := catalog.ByKey(*in.CatalogKey)
		if !ok {
			return httpx.ValidationError(map[string]string{"catalogKey": "item do catálogo não encontrado"})
		}
		f = itemFields{Name: e.Name, Category: e.Category, Measure: e.Measure, UnitName: e.UnitName,
			UnitContent: e.UnitContent, Weighed: e.Weighed, Note: in.Note}
		if e.YieldBp > 0 {
			y := e.YieldBp
			f.YieldBp = &y
		}
	}
	fe := httpx.FieldErrors{}
	validateFields(fe, &f)
	if err := fe.Err(); err != nil {
		return err
	}

	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	var id int64
	existing := false // the active item with the key was returned: nothing written
	status := http.StatusCreated
	err := s.InTx(ctx, func(tx *sql.Tx) error {
		var err error
		if in.CatalogKey != nil { // the same entry already at home: return it
			err = tx.QueryRowContext(ctx, `SELECT id FROM items WHERE casa_id = ? AND catalog_key = ? AND archived_at IS NULL`,
				casaID, *in.CatalogKey).Scan(&id)
			if err == nil {
				status, existing = http.StatusOK, true
				return nil
			} else if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		dup, err := sameName(ctx, tx, casaID, 0, f.Name, false)
		if err != nil {
			return err
		}
		if len(dup) > 0 {
			return errDuplicateName
		}
		// an archived item with the key or the name comes back, with its history
		err = nil
		id = 0
		if in.CatalogKey != nil {
			err = tx.QueryRowContext(ctx, `SELECT id FROM items WHERE casa_id = ? AND catalog_key = ? AND archived_at IS NOT NULL ORDER BY id DESC LIMIT 1`,
				casaID, *in.CatalogKey).Scan(&id)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		if id == 0 {
			archived, err := sameName(ctx, tx, casaID, 0, f.Name, true)
			if err != nil {
				return err
			}
			if len(archived) > 0 {
				id = archived[0]
			}
		}
		if id != 0 {
			status = http.StatusOK
			_, err = tx.ExecContext(ctx, `UPDATE items SET archived_at = NULL, updated_at = ? WHERE id = ?`,
				s.Now().UTC().Format(httpx.TSLayout), id)
			return err
		}
		return tx.QueryRowContext(ctx, `
			INSERT INTO items (casa_id, catalog_key, name, category, measure, unit_name, unit_content, weighed,
			                   yield_bp, forecast_source, note)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
			casaID, in.CatalogKey, f.Name, f.Category, f.Measure, f.UnitName, f.UnitContent, f.Weighed,
			f.YieldBp, f.ForecastSource, f.Note).Scan(&id)
	})
	if err != nil {
		if httpx.IsUnique(err) {
			return errDuplicateName
		}
		return err
	}
	it, err := s.itemByID(ctx, s.DB, casaID, id)
	if err != nil {
		return err
	}
	if !existing {
		s.Mutated(r)
	}
	httpx.WriteJSON(w, status, it)
	return nil
}

// updateItem handles PATCH /items/{id}: any of the editable fields, and archiving.
func (s *Handler) updateItem(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Name           *string  `json:"name"`
		Category       *string  `json:"category"`
		Measure        *string  `json:"measure"`
		UnitName       *string  `json:"unitName"`
		UnitContent    *int64   `json:"unitContent"`
		Weighed        *bool    `json:"weighed"`
		YieldBp        optional `json:"yieldBp"`
		ForecastSource optional `json:"forecastSource"`
		Note           *string  `json:"note"`
		Archived       *bool    `json:"archived"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		cur, err := scanItem(tx.QueryRowContext(ctx, `SELECT `+itemCols+` FROM items WHERE casa_id = ? AND id = ?`, casaID, id))
		if err != nil {
			return err
		}
		f := itemFields{cur.Name, cur.Category, cur.Measure, cur.UnitName, cur.UnitContent, cur.Weighed, cur.YieldBp, cur.ForecastSource, cur.Note}
		fe := httpx.FieldErrors{}
		set := func(dst *string, v *string) {
			if v != nil {
				*dst = *v
			}
		}
		set(&f.Name, in.Name)
		set(&f.Category, in.Category)
		set(&f.UnitName, in.UnitName)
		set(&f.Note, in.Note)
		if in.UnitContent != nil {
			f.UnitContent = *in.UnitContent
		}
		if in.Weighed != nil {
			f.Weighed = *in.Weighed
		}
		if in.Measure != nil && *in.Measure != cur.Measure {
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM units WHERE item_id = ?`, id).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				fe.Add("measure", "não dá para mudar depois de registrar unidades")
			}
			f.Measure = *in.Measure
		}
		if in.YieldBp != nil {
			f.YieldBp = nil
			if !isNull(in.YieldBp) {
				var v int64
				if json.Unmarshal(in.YieldBp, &v) != nil {
					fe.Add("yieldBp", "deve ser um número")
				} else {
					f.YieldBp = &v
				}
			}
		}
		if in.ForecastSource != nil {
			f.ForecastSource = nil
			if !isNull(in.ForecastSource) {
				var v string
				if json.Unmarshal(in.ForecastSource, &v) != nil {
					fe.Add("forecastSource", "deve ser um texto")
				} else {
					f.ForecastSource = &v
				}
			}
		}
		validateFields(fe, &f)
		if err := fe.Err(); err != nil {
			return err
		}
		archived := cur.Archived
		if in.Archived != nil {
			archived = *in.Archived
		}
		if !archived {
			dup, err := sameName(ctx, tx, casaID, id, f.Name, false)
			if err != nil {
				return err
			}
			if len(dup) > 0 {
				return errDuplicateName
			}
		}
		now := s.Now().UTC().Format(httpx.TSLayout)
		var archivedAt *string
		if archived {
			archivedAt = &now
			if cur.Archived { // keep the original archive time
				if err := tx.QueryRowContext(ctx, `SELECT archived_at FROM items WHERE id = ?`, id).Scan(&archivedAt); err != nil {
					return err
				}
			}
		}
		_, err = tx.ExecContext(ctx, `
			UPDATE items SET name = ?, category = ?, measure = ?, unit_name = ?, unit_content = ?, weighed = ?,
			       yield_bp = ?, forecast_source = ?, note = ?, archived_at = ?, updated_at = ?
			WHERE id = ?`, f.Name, f.Category, f.Measure, f.UnitName, f.UnitContent, f.Weighed, f.YieldBp,
			f.ForecastSource, f.Note, archivedAt, now, id)
		return err
	})
	if err != nil {
		if httpx.IsUnique(err) {
			return errDuplicateName
		}
		return err
	}
	it, err := s.itemByID(ctx, s.DB, casaID, id)
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, it)
	return nil
}

// deleteItem handles DELETE /items/{id}: only an item with no units can be deleted.
func (s *Handler) deleteItem(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	err = s.InTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM units WHERE casa_id = ? AND item_id = ?`, casaID, id).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return httpx.ErrConflict("Só dá para excluir um item sem unidades. Arquive-o.")
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM items WHERE casa_id = ? AND id = ?`, casaID, id)
		if err != nil {
			return err
		}
		if c, _ := res.RowsAffected(); c == 0 {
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
