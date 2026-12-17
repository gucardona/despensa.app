package pantry

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"despensa/internal/api/httpx"
)

// errUnitFinished is the 409 for undoing an op whose units were used since.
var errUnitFinished = httpx.ErrConflict("Uma dessas unidades já acabou.")

// errUndoUndo is the 409 for undoing an undo.
var errUndoUndo = httpx.ErrConflict("Não dá para desfazer um desfazer.")

// errOpNotFound is the 404 for an undo whose target is not an op of the casa.
var errOpNotFound = httpx.ErrNotFoundMsg("Ação não encontrada.")

// undoOp undoes the op's target, all or nothing: the units it created go (409 if one of them has finished,
// with nothing changed), the units it finished are at home again, a trip left empty goes, and the manual
// list entry is as it was. Undoing an op already undone is applied with no change.
func (s *Handler) undoOp(ctx context.Context, t opTx) (storedResult, error) {
	var kind, stored string
	var undone sql.NullString
	err := t.tx.QueryRowContext(ctx, `SELECT kind, result, undone_at FROM ops WHERE casa_id = ? AND op_id = ?`,
		t.casaID, t.op.TargetOpID).Scan(&kind, &stored, &undone)
	if errors.Is(err, sql.ErrNoRows) {
		return storedResult{}, errOpNotFound
	}
	if err != nil {
		return storedResult{}, err
	}
	if kind == kindUndo {
		return storedResult{}, errUndoUndo
	}
	res := storedResult{OpResult: OpResult{Status: statusApplied}}
	if undone.Valid {
		return res, nil
	}
	var target storedResult
	if err := json.Unmarshal([]byte(stored), &target); err != nil {
		return storedResult{}, err
	}
	res.ItemID = target.ItemID

	if kind == kindList {
		err = undoList(ctx, t, target)
	} else {
		res.UnitIDs, err = undoUnits(ctx, t, target)
	}
	if err != nil {
		return storedResult{}, err
	}
	_, err = t.tx.ExecContext(ctx, `UPDATE ops SET undone_at = ? WHERE casa_id = ? AND op_id = ?`,
		s.Now().UTC().Format(httpx.TSLayout), t.casaID, t.op.TargetOpID)
	return res, err
}

// undoUnits deletes the units the target op created and clears the finish of those it finished, then drops
// the trips left empty and gives back the manual list entry a purchase took. It returns the units touched.
func undoUnits(ctx context.Context, t opTx, target storedResult) ([]int64, error) {
	rows, err := t.tx.QueryContext(ctx, `SELECT id, finished_on IS NOT NULL, COALESCE(purchase_id, 0) FROM units
		WHERE casa_id = ? AND created_op = ?`, t.casaID, t.op.TargetOpID)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	var ids, trips []int64
	finished := false
	for rows.Next() {
		var id, trip int64
		var done bool
		if err := rows.Scan(&id, &done, &trip); err != nil {
			return nil, err
		}
		ids = append(ids, id)
		finished = finished || done
		if trip != 0 {
			trips = append(trips, trip)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if finished {
		return nil, errUnitFinished
	}
	if _, err := t.tx.ExecContext(ctx, `DELETE FROM units WHERE casa_id = ? AND created_op = ?`, t.casaID, t.op.TargetOpID); err != nil {
		return nil, err
	}
	for _, trip := range trips {
		if _, err := t.tx.ExecContext(ctx, `DELETE FROM purchases WHERE id = ? AND NOT EXISTS (SELECT 1 FROM units WHERE purchase_id = ?)`,
			trip, trip); err != nil {
			return nil, err
		}
	}

	cleared, err := t.tx.QueryContext(ctx, `UPDATE units SET finished_on = NULL, finish_seq = NULL, end_reason = NULL,
		finished_op = NULL WHERE casa_id = ? AND finished_op = ? RETURNING id`, t.casaID, t.op.TargetOpID)
	if err != nil {
		return nil, err
	}
	defer cleared.Close() //nolint:errcheck,gosec // closed after reading
	for cleared.Next() {
		var id int64
		if err := cleared.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := cleared.Err(); err != nil {
		return nil, err
	}

	if target.ListQuantity > 0 {
		_, err = t.tx.ExecContext(ctx, `INSERT INTO list_entries (casa_id, item_id, quantity, created_by)
			VALUES (?, ?, ?, ?) ON CONFLICT (casa_id, item_id) DO NOTHING`, t.casaID, target.ItemID, target.ListQuantity, t.userID)
	}
	return ids, err
}

// undoList puts the manual list entry back as the target list op found it: the quantity it had, or no
// entry. An entry removed since (by a purchase) stays removed.
func undoList(ctx context.Context, t opTx, target storedResult) error {
	var err error
	if target.ListQuantity > 0 {
		_, err = t.tx.ExecContext(ctx, `UPDATE list_entries SET quantity = ? WHERE casa_id = ? AND item_id = ?`,
			target.ListQuantity, t.casaID, target.ItemID)
	} else {
		_, err = t.tx.ExecContext(ctx, `DELETE FROM list_entries WHERE casa_id = ? AND item_id = ?`, t.casaID, target.ItemID)
	}
	return err
}
