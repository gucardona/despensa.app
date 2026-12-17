package pantry

import (
	"context"
	"database/sql"
	"errors"

	"despensa/internal/api/httpx"
)

// opItem is what the ops read of an item.
type opItem struct {
	ID          int64
	Name        string
	UnitContent int64
	Weighed     bool
}

// openUnit is a unit at home (not finished).
type openUnit struct {
	ID         int64
	AcquiredOn string
}

// loadOpItem reads the casa's item for an op, or returns errItemNotFound.
func loadOpItem(ctx context.Context, t opTx) (opItem, error) {
	it := opItem{ID: t.op.ItemID}
	err := t.tx.QueryRowContext(ctx, `SELECT name, unit_content, weighed FROM items WHERE casa_id = ? AND id = ?`,
		t.casaID, t.op.ItemID).Scan(&it.Name, &it.UnitContent, &it.Weighed)
	if errors.Is(err, sql.ErrNoRows) {
		return it, errItemNotFound
	}
	return it, err
}

// openUnits returns the item's units at home, oldest first by (acquired_on, id).
func openUnits(ctx context.Context, t opTx, itemID int64) ([]openUnit, error) {
	rows, err := t.tx.QueryContext(ctx, `SELECT id, acquired_on FROM units
		WHERE casa_id = ? AND item_id = ? AND finished_on IS NULL ORDER BY acquired_on, id`, t.casaID, itemID)
	if err != nil {
		return nil, err
	}
	defer rows.Close() //nolint:errcheck,gosec // read-only rows
	var out []openUnit
	for rows.Next() {
		var u openUnit
		if err := rows.Scan(&u.ID, &u.AcquiredOn); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// insertUnits creates n units of the item with the given content, origin and trip (0 for none), acquired on
// the op's day, and returns their ids.
func insertUnits(ctx context.Context, t opTx, n int, content int64, origin string, purchaseID int64) ([]int64, error) {
	var trip any
	if purchaseID != 0 {
		trip = purchaseID
	}
	ids := make([]int64, 0, n)
	for range n {
		var id int64
		err := t.tx.QueryRowContext(ctx, `INSERT INTO units (casa_id, item_id, content, origin, purchase_id, created_op,
			acquired_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
			t.casaID, t.op.ItemID, content, origin, trip, t.op.OpID, t.op.OccurredOn, t.userID).Scan(&id)
		if err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, nil
}

// finishUnits finishes the units in order with the end reason, on the op's day or on the day each was
// acquired if that is later, with the next finish_seq numbers of the item. It returns their ids.
func finishUnits(ctx context.Context, t opTx, units []openUnit, reason string) ([]int64, error) {
	var seq int64
	if err := t.tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(finish_seq), 0) FROM units WHERE item_id = ?`,
		t.op.ItemID).Scan(&seq); err != nil {
		return nil, err
	}
	ids := make([]int64, 0, len(units))
	for _, u := range units {
		seq++
		day := max(t.op.OccurredOn, u.AcquiredOn)
		if _, err := t.tx.ExecContext(ctx, `UPDATE units SET finished_on = ?, finish_seq = ?, end_reason = ?, finished_op = ?
			WHERE id = ?`, day, seq, reason, t.op.OpID, u.ID); err != nil {
			return nil, err
		}
		ids = append(ids, u.ID)
	}
	return ids, nil
}

// purchaseOp buys the op's quantity of units in the casa's latest trip of that day (a new trip if there is
// none) and takes the item off the manual list.
func (s *Handler) purchaseOp(ctx context.Context, t opTx) (storedResult, error) {
	it, err := loadOpItem(ctx, t)
	if err != nil {
		return storedResult{}, err
	}
	qty, content := t.op.Quantity, it.UnitContent
	switch {
	case it.Weighed:
		qty = 1
		if t.op.Content == nil {
			return storedResult{}, httpx.ValidationError(map[string]string{"content": "informe o peso comprado"})
		}
	case qty < 1 || qty > maxCount:
		return storedResult{}, httpx.ValidationError(map[string]string{"quantity": "de 1 a 99"})
	}
	if t.op.Content != nil {
		content = *t.op.Content
	}

	var trip int64
	err = t.tx.QueryRowContext(ctx, `SELECT id FROM purchases WHERE casa_id = ? AND date = ? ORDER BY id DESC LIMIT 1`,
		t.casaID, t.op.OccurredOn).Scan(&trip)
	if errors.Is(err, sql.ErrNoRows) {
		err = t.tx.QueryRowContext(ctx, `INSERT INTO purchases (casa_id, date, created_by, created_at) VALUES (?, ?, ?, ?) RETURNING id`,
			t.casaID, t.op.OccurredOn, t.userID, s.Now().UTC().Format(httpx.TSLayout)).Scan(&trip)
	}
	if err != nil {
		return storedResult{}, err
	}
	ids, err := insertUnits(ctx, t, qty, content, "purchase", trip)
	if err != nil {
		return storedResult{}, err
	}

	res := storedResult{OpResult: OpResult{Status: statusApplied, UnitIDs: ids}, ItemID: it.ID}
	err = t.tx.QueryRowContext(ctx, `DELETE FROM list_entries WHERE casa_id = ? AND item_id = ? RETURNING quantity`,
		t.casaID, it.ID).Scan(&res.ListQuantity)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return storedResult{}, err
	}
	return res, nil
}

// finishOp finishes the item's oldest unit at home as used. With none at home the op is skipped.
func (s *Handler) finishOp(ctx context.Context, t opTx) (storedResult, error) {
	it, err := loadOpItem(ctx, t)
	if err != nil {
		return storedResult{}, err
	}
	open, err := openUnits(ctx, t, it.ID)
	if err != nil {
		return storedResult{}, err
	}
	if len(open) == 0 {
		return storedResult{OpResult: OpResult{Status: statusSkipped, Message: it.Name + " já tinha acabado"}, ItemID: it.ID}, nil
	}
	ids, err := finishUnits(ctx, t, open[:1], "used")
	if err != nil {
		return storedResult{}, err
	}
	return storedResult{OpResult: OpResult{Status: statusApplied, UnitIDs: ids}, ItemID: it.ID}, nil
}

// stockOp sets the item's units at home to the op's count: more creates initial units of the item's
// content; fewer finishes the oldest as adjusted (reason used) or discarded.
func (s *Handler) stockOp(ctx context.Context, t opTx) (storedResult, error) {
	it, err := loadOpItem(ctx, t)
	if err != nil {
		return storedResult{}, err
	}
	open, err := openUnits(ctx, t, it.ID)
	if err != nil {
		return storedResult{}, err
	}
	want := *t.op.Units
	var ids []int64
	switch {
	case want > len(open):
		ids, err = insertUnits(ctx, t, want-len(open), it.UnitContent, "initial", 0)
	case want < len(open):
		reason := "adjusted"
		if t.op.Reason == "discarded" {
			reason = "discarded"
		}
		ids, err = finishUnits(ctx, t, open[:len(open)-want], reason)
	}
	if err != nil {
		return storedResult{}, err
	}
	return storedResult{OpResult: OpResult{Status: statusApplied, UnitIDs: ids}, ItemID: it.ID}, nil
}

// listOp puts the item on the manual list with the op's quantity, replacing the quantity it had.
func (s *Handler) listOp(ctx context.Context, t opTx) (storedResult, error) {
	it, err := loadOpItem(ctx, t)
	if err != nil {
		return storedResult{}, err
	}
	res := storedResult{OpResult: OpResult{Status: statusApplied}, ItemID: it.ID}
	err = t.tx.QueryRowContext(ctx, `SELECT quantity FROM list_entries WHERE casa_id = ? AND item_id = ?`,
		t.casaID, it.ID).Scan(&res.ListQuantity)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return storedResult{}, err
	}
	_, err = t.tx.ExecContext(ctx, `INSERT INTO list_entries (casa_id, item_id, quantity, created_by, created_at)
		VALUES (?, ?, ?, ?, ?) ON CONFLICT (casa_id, item_id) DO UPDATE SET quantity = excluded.quantity`,
		t.casaID, it.ID, t.op.Quantity, t.userID, s.Now().UTC().Format(httpx.TSLayout))
	if err != nil {
		return storedResult{}, err
	}
	return res, nil
}
