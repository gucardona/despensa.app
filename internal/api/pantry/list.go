package pantry

import (
	"cmp"
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"despensa/internal/api/httpx"
	"despensa/internal/catalog"
)

// ListEntryDTO is one line of the shopping list.
type ListEntryDTO struct {
	ItemID      int64   `json:"itemId"`
	Name        string  `json:"name"`
	Measure     string  `json:"measure"`
	UnitName    string  `json:"unitName"`
	UnitContent int64   `json:"unitContent"`
	Weighed     bool    `json:"weighed"`
	Quantity    int64   `json:"quantity"` // units, or base units for a weighed item
	DaysLeft    *int    `json:"daysLeft"` // null when there is no forecast
	Manual      bool    `json:"manual"`   // someone put it on the list by hand
	AddedBy     *string `json:"addedBy"`  // first name of who made the manual entry
}

// ListGroupDTO is the entries of one category.
type ListGroupDTO struct {
	Category string         `json:"category"`
	Emoji    string         `json:"emoji"`
	Entries  []ListEntryDTO `json:"entries"`
}

// BoughtDTO is a purchase made today, still ticked on the list.
type BoughtDTO struct {
	OpID     string `json:"opId"`
	ItemID   int64  `json:"itemId"`
	Name     string `json:"name"`
	Quantity int    `json:"quantity"` // units the purchase created
	Content  int64  `json:"content"`  // content of the first unit, in base units
	UnitName string `json:"unitName"`
	Measure  string `json:"measure"`
}

// ListDTO is the shopping list: what to buy by category and what was bought today.
type ListDTO struct {
	PeriodDays  int            `json:"periodDays"`
	Groups      []ListGroupDTO `json:"groups"`
	BoughtToday []BoughtDTO    `json:"boughtToday"`
}

// getList handles GET /list.
func (s *Handler) getList(w http.ResponseWriter, r *http.Request) error {
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	var out ListDTO
	if err := s.DB.QueryRowContext(ctx, `SELECT period_days FROM casa_settings WHERE casa_id = ?`, casaID).Scan(&out.PeriodDays); err != nil {
		return err
	}
	today := s.today()
	groups, err := s.listGroups(ctx, casaID, today)
	if err != nil {
		return err
	}
	out.Groups = groups
	if out.BoughtToday, err = s.boughtToday(ctx, casaID, today.Format(httpx.DateLayout)); err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, out)
	return nil
}

// listGroups builds the entries to buy: the active items the forecast says to buy plus the manual
// entries of active items, merged by item (the larger quantity wins), grouped by category in catalog
// order with unknown categories last, entries by name ignoring accents.
func (s *Handler) listGroups(ctx context.Context, casaID int64, today time.Time) ([]ListGroupDTO, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT i.id, i.name, i.category, i.measure, i.unit_name, i.unit_content, i.weighed,
		       COALESCE(le.quantity, 0), COALESCE(u.name, '')
		FROM items i
		LEFT JOIN list_entries le ON le.item_id = i.id AND le.casa_id = i.casa_id
		LEFT JOIN users u ON u.id = le.created_by
		WHERE i.casa_id = ? AND i.archived_at IS NULL`, casaID)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	type row struct {
		ListEntryDTO
		category string
		manualQ  int64
		by       string
	}
	var all []row
	var ids []int64
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.ItemID, &x.Name, &x.category, &x.Measure, &x.UnitName, &x.UnitContent, &x.Weighed,
			&x.manualQ, &x.by); err != nil {
			return nil, err
		}
		all = append(all, x)
		ids = append(ids, x.ItemID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	fc, err := s.loadForecasts(ctx, s.DB, casaID, ids, today)
	if err != nil {
		return nil, err
	}

	byCat := map[string][]ListEntryDTO{}
	for _, x := range all {
		f := fc[x.ItemID]
		x.Quantity = max(f.ToBuy, x.manualQ)
		if x.Quantity <= 0 {
			continue
		}
		if f.DaysLeft >= 0 {
			d := f.DaysLeft
			x.DaysLeft = &d
		}
		if x.manualQ > 0 {
			x.Manual = true
			first, _, _ := strings.Cut(strings.TrimSpace(x.by), " ")
			if first != "" {
				x.AddedBy = &first
			}
		}
		byCat[x.category] = append(byCat[x.category], x.ListEntryDTO)
	}

	groups := []ListGroupDTO{}
	add := func(name, emoji string) {
		es := byCat[name]
		if len(es) == 0 {
			return
		}
		slices.SortFunc(es, func(a, b ListEntryDTO) int {
			return cmp.Or(cmp.Compare(catalog.Fold(a.Name), catalog.Fold(b.Name)), cmp.Compare(a.ItemID, b.ItemID))
		})
		groups = append(groups, ListGroupDTO{Category: name, Emoji: emoji, Entries: es})
		delete(byCat, name)
	}
	for _, c := range catalog.Categories {
		add(c.Name, c.Emoji)
	}
	unknown := make([]string, 0, len(byCat))
	for name := range byCat {
		unknown = append(unknown, name)
	}
	slices.Sort(unknown)
	for _, name := range unknown {
		add(name, "")
	}
	return groups, nil
}

// boughtToday lists the purchase ops dated day that are not undone, newest first, each with the units
// it created.
func (s *Handler) boughtToday(ctx context.Context, casaID int64, day string) ([]BoughtDTO, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT o.op_id, i.id, i.name, i.unit_name, i.measure, u.content
		FROM ops o
		JOIN items i ON i.casa_id = o.casa_id AND i.id = json_extract(o.result, '$.itemId')
		JOIN units u ON u.casa_id = o.casa_id AND u.created_op = o.op_id
		WHERE o.casa_id = ? AND o.kind = ? AND o.occurred_on = ? AND o.undone_at IS NULL
		ORDER BY o.id DESC, u.id`, casaID, kindPurchase, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	out := []BoughtDTO{}
	for rows.Next() {
		var b BoughtDTO
		if err := rows.Scan(&b.OpID, &b.ItemID, &b.Name, &b.UnitName, &b.Measure, &b.Content); err != nil {
			return nil, err
		}
		if n := len(out); n > 0 && out[n-1].OpID == b.OpID {
			out[n-1].Quantity++ // later units of the same op; the first one set the content
			continue
		}
		b.Quantity = 1
		out = append(out, b)
	}
	return out, rows.Err()
}

// deleteListEntry handles DELETE /list/{itemID}: takes the casa's manual entry for the item off the list.
// It is not an op: nothing is recorded and there is nothing to undo.
func (s *Handler) deleteListEntry(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "itemID")
	if err != nil {
		return err
	}
	casaID := httpx.CasaIDFrom(r.Context())
	res, err := s.DB.ExecContext(r.Context(), `DELETE FROM list_entries WHERE casa_id = ? AND item_id = ?`, casaID, id)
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
