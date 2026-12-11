package casa

import (
	"context"

	"despensa/internal/api/httpx"
)

// defaultMeals are the meals every new casa starts with, in order.
var defaultMeals = []string{"Café da manhã", "Almoço", "Lanche", "Jantar"}

// seedCasa creates what a new casa starts with: the default settings (a 7-day period, automatic forecast) and the
// four default meals.
func seedCasa(ctx context.Context, q httpx.Querier, casaID int64) error {
	if _, err := q.ExecContext(ctx,
		`INSERT INTO casa_settings (casa_id, period_days, forecast_source) VALUES (?, 7, 'auto')`, casaID); err != nil {
		return err
	}
	for i, name := range defaultMeals {
		if _, err := q.ExecContext(ctx,
			`INSERT INTO meals (casa_id, name, position) VALUES (?, ?, ?)`, casaID, name, i); err != nil {
			return err
		}
	}
	return nil
}
