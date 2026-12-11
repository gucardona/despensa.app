package casa

import (
	"context"

	"despensa/internal/api/httpx"
)

// seedCasa creates what a new casa starts with. There is nothing yet; the pantry tasks add the defaults here.
func seedCasa(_ context.Context, _ httpx.Querier, _ int64) error {
	return nil
}
