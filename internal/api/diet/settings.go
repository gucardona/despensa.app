package diet

import (
	"database/sql"
	"net/http"
	"slices"

	"despensa/internal/api/httpx"
)

// SettingsDTO is the casa's forecast settings.
type SettingsDTO struct {
	PeriodDays     int    `json:"periodDays"`
	ForecastSource string `json:"forecastSource"`
}

// forecastSources lists the valid casa forecast sources.
var forecastSources = []string{"auto", "consumption", "diet"}

// getSettings handles GET /settings.
func (s *Handler) getSettings(w http.ResponseWriter, r *http.Request) error {
	var d SettingsDTO
	err := s.DB.QueryRowContext(r.Context(), `SELECT period_days, forecast_source FROM casa_settings WHERE casa_id = ?`,
		httpx.CasaIDFrom(r.Context())).Scan(&d.PeriodDays, &d.ForecastSource)
	if err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, d)
	return nil
}

// updateSettings handles PATCH /settings (owner): the shopping period and the default forecast source.
func (s *Handler) updateSettings(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		PeriodDays     *int    `json:"periodDays"`
		ForecastSource *string `json:"forecastSource"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	fe := httpx.FieldErrors{}
	if in.PeriodDays != nil && (*in.PeriodDays < 1 || *in.PeriodDays > 90) {
		fe.Add("periodDays", "deve ser entre 1 e 90")
	}
	if in.ForecastSource != nil && !slices.Contains(forecastSources, *in.ForecastSource) {
		fe.Add("forecastSource", "deve ser auto, consumption ou diet")
	}
	if err := fe.Err(); err != nil {
		return err
	}
	ctx, casaID := r.Context(), httpx.CasaIDFrom(r.Context())
	var d SettingsDTO
	err := s.InTx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT period_days, forecast_source FROM casa_settings WHERE casa_id = ?`, casaID).
			Scan(&d.PeriodDays, &d.ForecastSource); err != nil {
			return err
		}
		if in.PeriodDays != nil {
			d.PeriodDays = *in.PeriodDays
		}
		if in.ForecastSource != nil {
			d.ForecastSource = *in.ForecastSource
		}
		_, err := tx.ExecContext(ctx, `UPDATE casa_settings SET period_days = ?, forecast_source = ? WHERE casa_id = ?`,
			d.PeriodDays, d.ForecastSource, casaID)
		return err
	})
	if err != nil {
		return err
	}
	s.Mutated(r)
	httpx.WriteJSON(w, http.StatusOK, d)
	return nil
}
