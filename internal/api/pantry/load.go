package pantry

import (
	"context"
	"strings"
	"time"

	"despensa/internal/api/httpx"
	"despensa/internal/forecast"
)

// today returns the current date in the configured time zone as midnight UTC, the form forecast expects.
func (s *Handler) today() time.Time {
	y, m, d := s.Now().In(s.Cfg.Location).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// placeholders returns "?,?,..." for n ids and the ids as query arguments after casaID.
func placeholders(casaID int64, ids []int64) (string, []any) {
	args := make([]any, 0, len(ids)+1)
	args = append(args, casaID)
	for _, id := range ids {
		args = append(args, id)
	}
	return strings.TrimSuffix(strings.Repeat("?,", len(ids)), ","), args
}

// parseDate parses a stored YYYY-MM-DD date as midnight UTC.
func parseDate(s string) (time.Time, error) {
	return time.ParseInLocation(httpx.DateLayout, s, time.UTC)
}

// loadForecasts computes the forecast of each item in itemIDs (items of the casa). It reads the items with
// the casa settings, their units and the diet entries of non-archived items in three queries, however many
// items there are.
func (s *Handler) loadForecasts(ctx context.Context, q httpx.Querier, casaID int64, itemIDs []int64, today time.Time) (map[int64]forecast.Result, error) {
	out, _, err := s.loadForecastsAndContent(ctx, q, casaID, itemIDs, today)
	return out, err
}

// loadForecastsAndContent is loadForecasts that also returns, per item, the sum of the content of its
// unfinished units in base units, taken from the same units query.
func (s *Handler) loadForecastsAndContent(ctx context.Context, q httpx.Querier, casaID int64, itemIDs []int64, today time.Time) (map[int64]forecast.Result, map[int64]int64, error) {
	out := make(map[int64]forecast.Result, len(itemIDs))
	content := make(map[int64]int64, len(itemIDs))
	if len(itemIDs) == 0 {
		return out, content, nil
	}
	in, args := placeholders(casaID, itemIDs)

	inputs := make(map[int64]*forecast.Input, len(itemIDs))
	rows, err := q.QueryContext(ctx, `
		SELECT i.id, COALESCE(i.yield_bp, 0), i.unit_content, i.weighed, COALESCE(i.forecast_source, ''),
		       cs.forecast_source, cs.period_days
		FROM items i JOIN casa_settings cs ON cs.casa_id = i.casa_id
		WHERE i.casa_id = ? AND i.id IN (`+in+`)`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	for rows.Next() {
		var id int64
		var src, casaSrc string
		fi := &forecast.Input{Today: today}
		if err := rows.Scan(&id, &fi.YieldBp, &fi.UnitContent, &fi.Weighed, &src, &casaSrc, &fi.PeriodDays); err != nil {
			return nil, nil, err
		}
		fi.ItemSource, fi.CasaSource = forecast.Source(src), forecast.Source(casaSrc)
		inputs[id] = fi
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	urows, err := q.QueryContext(ctx, `
		SELECT id, item_id, content, origin, acquired_on, finished_on, COALESCE(finish_seq, 0), COALESCE(end_reason, '')
		FROM units WHERE casa_id = ? AND item_id IN (`+in+`)`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer urows.Close() //nolint:errcheck,gosec // read-only rows
	for urows.Next() {
		var itemID int64
		var acquired string
		var finished *string
		var u forecast.Unit
		if err := urows.Scan(&u.ID, &itemID, &u.Content, &u.Origin, &acquired, &finished, &u.FinishSeq, &u.EndReason); err != nil {
			return nil, nil, err
		}
		if u.AcquiredOn, err = parseDate(acquired); err != nil {
			return nil, nil, err
		}
		if finished != nil {
			if u.FinishedOn, err = parseDate(*finished); err != nil {
				return nil, nil, err
			}
		}
		if fi := inputs[itemID]; fi != nil {
			fi.Units = append(fi.Units, u)
			if u.FinishedOn.IsZero() {
				content[itemID] += u.Content
			}
		}
	}
	if err := urows.Err(); err != nil {
		return nil, nil, err
	}

	drows, err := q.QueryContext(ctx, `
		SELECT d.item_id, d.amount, d.days_per_week
		FROM diet_entries d JOIN items i ON i.id = d.item_id
		WHERE d.casa_id = ? AND i.archived_at IS NULL AND d.item_id IN (`+in+`)`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer drows.Close() //nolint:errcheck,gosec // read-only rows
	for drows.Next() {
		var itemID int64
		var e forecast.DietEntry
		if err := drows.Scan(&itemID, &e.Amount, &e.DaysPerWeek); err != nil {
			return nil, nil, err
		}
		if fi := inputs[itemID]; fi != nil {
			fi.Diet = append(fi.Diet, e)
		}
	}
	if err := drows.Err(); err != nil {
		return nil, nil, err
	}

	for id, fi := range inputs {
		out[id] = forecast.Compute(*fi)
	}
	return out, content, nil
}

// Forecasts computes the forecast of each item in itemIDs (items of the casa) for the packages that
// need the same numbers as the pantry, such as the diet totals.
func (s *Handler) Forecasts(ctx context.Context, q httpx.Querier, casaID int64, itemIDs []int64) (map[int64]forecast.Result, error) {
	return s.loadForecasts(ctx, q, casaID, itemIDs, s.today())
}
