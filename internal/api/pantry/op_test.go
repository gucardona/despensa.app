package pantry_test

import (
	"database/sql"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"despensa/internal/api/apitest"
	"despensa/internal/api/pantry"
)

// opNow is the frozen clock of the op tests: 2026-12-10 12:00 in São Paulo.
var opNow = time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

// opApp starts an app with the clock at opNow and Ana signed in.
func opApp(t *testing.T) (*apitest.App, *apitest.Client) {
	t.Helper()
	app := apitest.New(t)
	app.SetNow(func() time.Time { return opNow })
	return app, app.Register("Ana", "ana@example.com")
}

// opID returns a valid op id built from n.
func opID(n int) string { return fmt.Sprintf("op-test-%04d", n) }

// doOp sends a quick op request, expects want and returns the OpResult.
func doOp(t *testing.T, c *apitest.Client, method, path string, body map[string]any, want int) pantry.OpResult {
	t.Helper()
	var res pantry.OpResult
	c.Do(method, path, body, want, &res)
	return res
}

// purchase buys quantity units of the item on day and returns the result.
func purchase(t *testing.T, c *apitest.Client, itemID int64, id, day string, quantity int) pantry.OpResult {
	t.Helper()
	return doOp(t, c, "POST", c.CPath("/items/%d/purchase", itemID),
		map[string]any{"opId": id, "occurredOn": day, "quantity": quantity}, 200)
}

// finish marks one unit of the item as finished on day and returns the result.
func finish(t *testing.T, c *apitest.Client, itemID int64, id, day string) pantry.OpResult {
	t.Helper()
	return doOp(t, c, "POST", c.CPath("/items/%d/finish", itemID), map[string]any{"opId": id, "occurredOn": day}, 200)
}

// stock sets the item's units at home on day and returns the result.
func stock(t *testing.T, c *apitest.Client, itemID int64, id, day string, units int, reason string) pantry.OpResult {
	t.Helper()
	body := map[string]any{"opId": id, "occurredOn": day, "units": units}
	if reason != "" {
		body["reason"] = reason
	}
	return doOp(t, c, "PUT", c.CPath("/items/%d/stock", itemID), body, 200)
}

// undo undoes target with the undo op id and returns the result.
func undo(t *testing.T, c *apitest.Client, target, id string) pantry.OpResult {
	t.Helper()
	return doOp(t, c, "POST", c.CPath("/ops/%s/undo", target), map[string]any{"opId": id}, 200)
}

// unitRow is a unit as stored.
type unitRow struct {
	ID         int64
	Origin     string
	Content    int64
	PurchaseID sql.NullInt64
	CreatedOp  string
	AcquiredOn string
	FinishedOn sql.NullString
	FinishSeq  sql.NullInt64
	FinishedOp sql.NullString
	EndReason  sql.NullString
}

// units returns the item's stored units by id.
func units(t *testing.T, app *apitest.App, itemID int64) []unitRow {
	t.Helper()
	rows, err := app.Server().DB.Query(`SELECT id, origin, content, purchase_id, created_op, acquired_on, finished_on,
		finish_seq, finished_op, end_reason FROM units WHERE item_id = ? ORDER BY id`, itemID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close() //nolint:errcheck // test rows
	var out []unitRow
	for rows.Next() {
		var u unitRow
		if err := rows.Scan(&u.ID, &u.Origin, &u.Content, &u.PurchaseID, &u.CreatedOp, &u.AcquiredOn, &u.FinishedOn,
			&u.FinishSeq, &u.FinishedOp, &u.EndReason); err != nil {
			t.Fatal(err)
		}
		out = append(out, u)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// unfinished counts the units of the list that have not finished.
func unfinished(us []unitRow) int {
	n := 0
	for _, u := range us {
		if !u.FinishedOn.Valid {
			n++
		}
	}
	return n
}

// count runs a COUNT query with arguments.
func count(t *testing.T, app *apitest.App, query string, args ...any) int {
	t.Helper()
	var n int
	if err := app.Server().DB.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestPurchaseCreatesUnitsInTodaysTrip(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 2}, 200)

	res := purchase(t, ana, arroz.ID, opID(2), "2026-12-10", 3)
	if res.Status != "applied" || res.OpID != opID(2) || len(res.UnitIDs) != 3 {
		t.Fatalf("result: %+v", res)
	}
	us := units(t, app, arroz.ID)
	if len(us) != 3 {
		t.Fatalf("%d units, want 3", len(us))
	}
	for i, u := range us {
		if u.ID != res.UnitIDs[i] || u.Origin != "purchase" || u.Content != 5000 || !u.PurchaseID.Valid ||
			u.PurchaseID != us[0].PurchaseID || u.AcquiredOn != "2026-12-10" || u.CreatedOp != opID(2) || u.FinishedOn.Valid {
			t.Fatalf("unit %d: %+v", i, u)
		}
	}
	if n := count(t, app, `SELECT COUNT(*) FROM list_entries WHERE item_id = ?`, arroz.ID); n != 0 {
		t.Fatalf("the manual list entry is still there (%d)", n)
	}

	// a second purchase on the same day goes to the same trip, with the content given
	doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", feijao.ID),
		map[string]any{"opId": opID(3), "occurredOn": "2026-12-10", "quantity": 1, "content": 500}, 200)
	fu := units(t, app, feijao.ID)
	if len(fu) != 1 || fu[0].PurchaseID != us[0].PurchaseID || fu[0].Content != 500 {
		t.Fatalf("second purchase: %+v, trip %v", fu, us[0].PurchaseID)
	}
	var date string
	var by int64
	if err := app.Server().DB.QueryRow(`SELECT date, created_by FROM purchases WHERE id = ?`, us[0].PurchaseID).Scan(&date, &by); err != nil {
		t.Fatal(err)
	}
	if date != "2026-12-10" || by != ana.User.ID {
		t.Fatalf("trip date %s by %d", date, by)
	}

	// another day is another trip
	purchase(t, ana, feijao.ID, opID(4), "2026-12-09", 1)
	if n := count(t, app, `SELECT COUNT(*) FROM purchases WHERE casa_id = ?`, ana.CasaID); n != 2 {
		t.Fatalf("%d purchases, want 2", n)
	}
	if fu = units(t, app, feijao.ID); fu[1].PurchaseID == fu[0].PurchaseID || fu[1].AcquiredOn != "2026-12-09" {
		t.Fatalf("yesterday's purchase: %+v", fu[1])
	}
}

func TestPurchaseWeighedNeedsContent(t *testing.T) {
	app, ana := opApp(t)
	tomate := apitest.NewItem(t, ana, "tomate")
	var e errBody
	ana.Do("POST", ana.CPath("/items/%d/purchase", tomate.ID),
		map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "quantity": 1}, 400, &e)
	if e.Error.Fields["content"] != "informe o peso comprado" {
		t.Fatalf("error: %+v", e.Error)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM units`) + count(t, app, `SELECT COUNT(*) FROM ops`) +
		count(t, app, `SELECT COUNT(*) FROM purchases`); n != 0 {
		t.Fatalf("a rejected op left %d rows", n)
	}
	// with the weight it applies, as one unit whatever the quantity
	res := doOp(t, ana, "POST", ana.CPath("/items/%d/purchase", tomate.ID),
		map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "quantity": 3, "content": 1200}, 200)
	us := units(t, app, tomate.ID)
	if res.Status != "applied" || len(us) != 1 || us[0].Content != 1200 {
		t.Fatalf("result %+v, units %+v", res, us)
	}
}

func TestSameOpTwiceAppliesOnce(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	first := purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 3)
	again := purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 3)
	if !reflect.DeepEqual(first, again) {
		t.Fatalf("replay answered %+v, first %+v", again, first)
	}
	// a replay with another payload still gets the first answer and changes nothing
	other := purchase(t, ana, arroz.ID, opID(1), "2026-12-09", 5)
	if !reflect.DeepEqual(first, other) {
		t.Fatalf("replay with another payload answered %+v", other)
	}
	// and so does a replay through the outbox batch
	var batch struct {
		Results []pantry.OpResult `json:"results"`
	}
	ana.Do("POST", ana.CPath("/ops"), map[string]any{"ops": []map[string]any{
		{"opId": opID(1), "kind": "purchase", "itemId": arroz.ID, "occurredOn": "2026-12-10", "quantity": 3},
	}}, 200, &batch)
	if len(batch.Results) != 1 || !reflect.DeepEqual(batch.Results[0], first) {
		t.Fatalf("batch replay: %+v", batch.Results)
	}
	us := units(t, app, arroz.ID)
	if len(us) != 3 || count(t, app, `SELECT COUNT(*) FROM purchases`) != 1 || count(t, app, `SELECT COUNT(*) FROM ops`) != 1 {
		t.Fatalf("%d units, want 3 not 6", len(us))
	}

	// a finish sent twice finishes one unit
	f1 := finish(t, ana, arroz.ID, opID(2), "2026-12-10")
	f2 := finish(t, ana, arroz.ID, opID(2), "2026-12-10")
	if !reflect.DeepEqual(f1, f2) || unfinished(units(t, app, arroz.ID)) != 2 {
		t.Fatalf("finish replay: %+v %+v, %d unfinished", f1, f2, unfinished(units(t, app, arroz.ID)))
	}
}

func TestSameOpAtOnceAppliesOnce(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	const n = 8
	results := make([]pantry.OpResult, n)
	statuses := make([]int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			statuses[i] = ana.DoRaw("POST", ana.CPath("/items/%d/purchase", arroz.ID),
				map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "quantity": 3}, &results[i])
		})
	}
	wg.Wait()
	for i := range n {
		if statuses[i] != 200 || !reflect.DeepEqual(results[i], results[0]) {
			t.Fatalf("request %d: status %d, %+v; first %+v", i, statuses[i], results[i], results[0])
		}
	}
	if us := units(t, app, arroz.ID); len(us) != 3 {
		t.Fatalf("%d units, want 3", len(us))
	}
}

func TestFinishOldestFirst(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	purchase(t, ana, arroz.ID, opID(1), "2026-12-05", 1)
	stock(t, ana, arroz.ID, opID(2), "2026-11-30", 2, "") // one initial unit dated before the purchase, created after it
	us := units(t, app, arroz.ID)
	if len(us) != 2 || us[1].Origin != "initial" || us[1].AcquiredOn != "2026-11-30" {
		t.Fatalf("setup: %+v", us)
	}
	initialID, boughtID := us[1].ID, us[0].ID

	res := finish(t, ana, arroz.ID, opID(3), "2026-12-10")
	if res.Status != "applied" || len(res.UnitIDs) != 1 || res.UnitIDs[0] != initialID {
		t.Fatalf("finished %+v, want the initial unit %d", res, initialID)
	}
	us = units(t, app, arroz.ID)
	u := us[1]
	if u.FinishedOn.String != "2026-12-10" || u.FinishSeq.Int64 != 1 || u.EndReason.String != "used" || u.FinishedOp.String != opID(3) {
		t.Fatalf("finished unit: %+v", u)
	}
	if us[0].FinishedOn.Valid {
		t.Fatalf("the newer unit finished too: %+v", us[0])
	}
	res = finish(t, ana, arroz.ID, opID(4), "2026-12-10")
	us = units(t, app, arroz.ID)
	if res.UnitIDs[0] != boughtID || us[0].FinishSeq.Int64 != 2 {
		t.Fatalf("second finish: %+v, unit %+v", res, us[0])
	}

	// a late finish dated before the unit was bought finishes on the day it was bought
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	purchase(t, ana, feijao.ID, opID(5), "2026-12-08", 1)
	finish(t, ana, feijao.ID, opID(6), "2026-12-06")
	if fu := units(t, app, feijao.ID); fu[0].FinishedOn.String != "2026-12-08" {
		t.Fatalf("finished_on %v, want the acquired date", fu[0].FinishedOn)
	}
}

func TestFinishWithoutStockIsSkipped(t *testing.T) {
	app, ana := opApp(t)
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	arroz := apitest.NewItem(t, ana, "arroz-branco")

	res := finish(t, ana, arroz.ID, opID(1), "2026-12-10")
	if res.Status != "skipped" || res.Message != "Arroz já tinha acabado" || len(res.UnitIDs) != 0 {
		t.Fatalf("result: %+v", res)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE op_id = ?`, opID(1)); n != 1 {
		t.Fatalf("the skip was not stored (%d rows)", n)
	}

	// two phones finish the last unit: the second is skipped, never an error
	purchase(t, ana, arroz.ID, opID(2), "2026-12-10", 1)
	a := finish(t, ana, arroz.ID, opID(3), "2026-12-10")
	b := finish(t, bia, arroz.ID, opID(4), "2026-12-10")
	if a.Status != "applied" || b.Status != "skipped" || b.Message != "Arroz já tinha acabado" {
		t.Fatalf("ana %+v, bia %+v", a, b)
	}
	us := units(t, app, arroz.ID)
	if len(us) != 1 || us[0].FinishedOp.String != opID(3) {
		t.Fatalf("units: %+v", us)
	}
	// Bia's replay of the skip is still the skip, even with stock back at home
	purchase(t, ana, arroz.ID, opID(5), "2026-12-10", 1)
	if again := finish(t, bia, arroz.ID, opID(4), "2026-12-10"); !reflect.DeepEqual(again, b) {
		t.Fatalf("replayed skip: %+v", again)
	}
	if unfinished(units(t, app, arroz.ID)) != 1 {
		t.Fatal("the replayed skip finished a unit")
	}
}

func TestStockUpAndDown(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	res := stock(t, ana, arroz.ID, opID(1), "2026-12-08", 3, "")
	us := units(t, app, arroz.ID)
	if res.Status != "applied" || len(res.UnitIDs) != 3 || len(us) != 3 {
		t.Fatalf("result %+v, units %+v", res, us)
	}
	for _, u := range us {
		if u.Origin != "initial" || u.Content != 5000 || u.PurchaseID.Valid || u.AcquiredOn != "2026-12-08" || u.CreatedOp != opID(1) {
			t.Fatalf("initial unit: %+v", u)
		}
	}

	stock(t, ana, arroz.ID, opID(2), "2026-12-10", 1, "used")
	us = units(t, app, arroz.ID)
	if us[0].EndReason.String != "adjusted" || us[1].EndReason.String != "adjusted" || us[2].FinishedOn.Valid ||
		us[0].FinishedOn.String != "2026-12-10" || us[0].FinishedOp.String != opID(2) ||
		us[0].FinishSeq.Int64 != 1 || us[1].FinishSeq.Int64 != 2 {
		t.Fatalf("lowered to 1: %+v", us)
	}

	stock(t, ana, arroz.ID, opID(3), "2026-12-10", 0, "discarded")
	us = units(t, app, arroz.ID)
	if us[2].EndReason.String != "discarded" || us[2].FinishSeq.Int64 != 3 || unfinished(us) != 0 {
		t.Fatalf("lowered to 0: %+v", us)
	}

	// the same count again changes nothing
	if res := stock(t, ana, arroz.ID, opID(4), "2026-12-10", 0, ""); res.Status != "applied" || len(units(t, app, arroz.ID)) != 3 {
		t.Fatalf("same count: %+v", res)
	}

	var e errBody
	ana.Do("PUT", ana.CPath("/items/%d/stock", arroz.ID), map[string]any{"opId": opID(5), "occurredOn": "2026-12-10", "units": 100}, 400, &e)
	if e.Error.Fields["units"] == "" {
		t.Fatalf("units 100: %+v", e.Error)
	}
	stock(t, ana, arroz.ID, opID(6), "2026-12-10", 1, "")
	ana.Do("PUT", ana.CPath("/items/%d/stock", arroz.ID), map[string]any{"opId": opID(7), "occurredOn": "2026-12-10", "units": 0, "reason": "lost"}, 400, &e)
	if e.Error.Fields["reason"] == "" {
		t.Fatalf("reason lost: %+v", e.Error)
	}
	ana.Do("PUT", ana.CPath("/items/%d/stock", arroz.ID), map[string]any{"opId": opID(8), "occurredOn": "2026-12-10"}, 400, &e)
	if e.Error.Fields["units"] == "" {
		t.Fatalf("no units: %+v", e.Error)
	}
}

func TestUndoEachKind(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")

	// purchase: its units and the empty trip go, the manual list entry comes back
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(1), "itemId": arroz.ID, "quantity": 2}, 200)
	purchase(t, ana, arroz.ID, opID(2), "2026-12-10", 3)
	res := undo(t, ana, opID(2), opID(3))
	if res.Status != "applied" || len(res.UnitIDs) != 3 {
		t.Fatalf("undo purchase: %+v", res)
	}
	if n := len(units(t, app, arroz.ID)); n != 0 {
		t.Fatalf("%d units left", n)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM purchases`); n != 0 {
		t.Fatalf("%d purchases left", n)
	}
	if n := count(t, app, `SELECT quantity FROM list_entries WHERE item_id = ?`, arroz.ID); n != 2 {
		t.Fatalf("list entry quantity %d, want 2 back", n)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE op_id = ? AND undone_at IS NOT NULL`, opID(2)); n != 1 {
		t.Fatal("undone_at not set")
	}

	// a trip that keeps other units stays
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	purchase(t, ana, feijao.ID, opID(4), "2026-12-10", 1)
	purchase(t, ana, arroz.ID, opID(5), "2026-12-10", 1)
	undo(t, ana, opID(5), opID(6))
	if n := count(t, app, `SELECT COUNT(*) FROM purchases`); n != 1 || len(units(t, app, feijao.ID)) != 1 {
		t.Fatalf("%d purchases, want the trip with the beans", n)
	}

	// finish: the unit is at home again
	finish(t, ana, feijao.ID, opID(7), "2026-12-10")
	undo(t, ana, opID(7), opID(8))
	fu := units(t, app, feijao.ID)
	if fu[0].FinishedOn.Valid || fu[0].FinishSeq.Valid || fu[0].EndReason.Valid || fu[0].FinishedOp.Valid {
		t.Fatalf("unit after undoing the finish: %+v", fu[0])
	}

	// stock up: the initial units go; stock down: the units are back
	stock(t, ana, arroz.ID, opID(9), "2026-12-10", 2, "")
	undo(t, ana, opID(9), opID(10))
	if n := len(units(t, app, arroz.ID)); n != 0 {
		t.Fatalf("%d units after undoing stock up", n)
	}
	stock(t, ana, feijao.ID, opID(11), "2026-12-10", 0, "discarded")
	undo(t, ana, opID(11), opID(12))
	if fu = units(t, app, feijao.ID); unfinished(fu) != 1 || fu[0].EndReason.Valid {
		t.Fatalf("units after undoing stock down: %+v", fu)
	}

	// list: the entry goes
	doOp(t, ana, "POST", ana.CPath("/list"), map[string]any{"opId": opID(13), "itemId": feijao.ID, "quantity": 4}, 200)
	if n := count(t, app, `SELECT quantity FROM list_entries WHERE item_id = ?`, feijao.ID); n != 4 {
		t.Fatalf("list quantity %d", n)
	}
	undo(t, ana, opID(13), opID(14))
	if n := count(t, app, `SELECT COUNT(*) FROM list_entries WHERE item_id = ?`, feijao.ID); n != 0 {
		t.Fatal("list entry still there")
	}

	// undoing an undone op is applied with no change; a replayed undo answers the same
	before := len(units(t, app, feijao.ID))
	if res := undo(t, ana, opID(7), opID(15)); res.Status != "applied" || len(units(t, app, feijao.ID)) != before {
		t.Fatalf("second undo: %+v", res)
	}
	purchase(t, ana, arroz.ID, opID(16), "2026-12-10", 2)
	first := undo(t, ana, opID(16), opID(19))
	if first.Status != "applied" || len(first.UnitIDs) != 2 || len(units(t, app, arroz.ID)) != 0 {
		t.Fatalf("undo of a fresh purchase: %+v", first)
	}
	purchase(t, ana, arroz.ID, opID(20), "2026-12-10", 1) // a unit the replay must not touch
	if again := undo(t, ana, opID(16), opID(19)); !reflect.DeepEqual(first, again) {
		t.Fatalf("replayed undo %+v, first %+v", again, first)
	}
	if n := len(units(t, app, arroz.ID)); n != 1 {
		t.Fatalf("%d units after the replayed undo, want 1", n)
	}
	undo(t, ana, opID(20), opID(21))

	// an unknown target is a 404 and records nothing
	var e errBody
	ana.Do("POST", ana.CPath("/ops/%s/undo", "op-does-not-exist"), map[string]any{"opId": opID(17)}, 404, &e)
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE op_id = ?`, opID(17)); n != 0 {
		t.Fatal("a rejected undo was stored")
	}
	// without a body the undo still works, once
	purchase(t, ana, arroz.ID, opID(18), "2026-12-10", 1)
	ana.Do("POST", ana.CPath("/ops/%s/undo", opID(18)), nil, 200, &res)
	if res.Status != "applied" || len(units(t, app, arroz.ID)) != 0 {
		t.Fatalf("undo without body: %+v", res)
	}
}

func TestUndoPurchaseOfFinishedUnitConflicts(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 2)
	finish(t, ana, arroz.ID, opID(2), "2026-12-10")

	var e errBody
	ana.Do("POST", ana.CPath("/ops/%s/undo", opID(1)), map[string]any{"opId": opID(3)}, 409, &e)
	if e.Error.Message != "Uma dessas unidades já acabou." {
		t.Fatalf("error: %+v", e.Error)
	}
	us := units(t, app, arroz.ID)
	if len(us) != 2 || unfinished(us) != 1 || count(t, app, `SELECT COUNT(*) FROM purchases`) != 1 {
		t.Fatalf("a half-undo happened: %+v", us)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE op_id = ? AND undone_at IS NULL`, opID(1)); n != 1 {
		t.Fatal("the purchase was marked undone")
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE op_id = ?`, opID(3)); n != 0 {
		t.Fatal("the rejected undo was stored")
	}

	// the same for a stock raise whose unit was used
	feijao := apitest.NewItem(t, ana, "feijao-carioca")
	stock(t, ana, feijao.ID, opID(4), "2026-12-10", 1, "")
	finish(t, ana, feijao.ID, opID(5), "2026-12-10")
	ana.Do("POST", ana.CPath("/ops/%s/undo", opID(4)), map[string]any{"opId": opID(6)}, 409, &e)
	if len(units(t, app, feijao.ID)) != 1 {
		t.Fatal("stock undo deleted a finished unit")
	}

	// once the finish is undone, the same undo op id goes through
	undo(t, ana, opID(2), opID(7))
	if res := undo(t, ana, opID(1), opID(3)); res.Status != "applied" || len(units(t, app, arroz.ID)) != 0 {
		t.Fatalf("retried undo: %+v", res)
	}
}

func TestOccurredOnRange(t *testing.T) {
	app := apitest.New(t)
	// 2026-12-05 23:50 in São Paulo, already 2026-12-06 in UTC
	app.SetNow(func() time.Time { return time.Date(2026, 12, 6, 2, 50, 0, 0, time.UTC) })
	ana := app.Register("Ana", "ana@example.com")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	tests := []struct {
		give   string
		wantOK bool
	}{
		{"2026-12-05", true},
		{"2026-12-06", false},
		{"2026-11-05", true},
		{"2026-11-04", false},
		{"2026-13-01", false},
		{"", false},
	}
	for i, tt := range tests {
		t.Run(tt.give, func(t *testing.T) {
			body := map[string]any{"opId": opID(i), "occurredOn": tt.give, "quantity": 1}
			var e errBody
			status := ana.DoRaw("POST", ana.CPath("/items/%d/purchase", arroz.ID), body, &e)
			n := count(t, app, `SELECT COUNT(*) FROM units WHERE created_op = ? AND acquired_on = ?`, opID(i), tt.give)
			if tt.wantOK && (status != 200 || n != 1) {
				t.Fatalf("status %d, %d units on %s", status, n, tt.give)
			}
			if !tt.wantOK && (status != 400 || e.Error.Fields["occurredOn"] == "" || n != 0) {
				t.Fatalf("status %d, error %+v, %d units", status, e.Error, n)
			}
		})
	}
	// an op stored on its day replays even once that day is more than 30 days old
	app.SetNow(func() time.Time { return time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC) })
	ana.Do("GET", "/api/me", nil, 200, nil) // renews the session before the clock jumps past its expiry
	app.SetNow(func() time.Time { return time.Date(2027, 1, 20, 12, 0, 0, 0, time.UTC) })
	res := purchase(t, ana, arroz.ID, opID(0), "2026-12-05", 1)
	if res.Status != "applied" || count(t, app, `SELECT COUNT(*) FROM units`) != 2 {
		t.Fatalf("late replay: %+v", res)
	}
}

func TestRejectedOpCanBeRetriedWithSameID(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	var e errBody
	ana.Do("POST", ana.CPath("/items/%d/purchase", arroz.ID), map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "quantity": 0}, 400, &e)
	if e.Error.Fields["quantity"] == "" {
		t.Fatalf("error: %+v", e.Error)
	}
	if res := purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 2); res.Status != "applied" || len(units(t, app, arroz.ID)) != 2 {
		t.Fatalf("retry: %+v", res)
	}
	// a malformed op id is rejected
	ana.Do("POST", ana.CPath("/items/%d/finish", arroz.ID), map[string]any{"opId": "short", "occurredOn": "2026-12-10"}, 400, &e)
	if e.Error.Fields["opId"] == "" {
		t.Fatalf("short op id: %+v", e.Error)
	}
	ana.Do("POST", ana.CPath("/items/%d/finish", arroz.ID), map[string]any{"opId": "op id with spaces", "occurredOn": "2026-12-10"}, 400, &e)
	if e.Error.Fields["opId"] == "" {
		t.Fatalf("op id with spaces: %+v", e.Error)
	}
}

func TestBatchOpsInOrderWithPerOpResults(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	var out struct {
		Results []pantry.OpResult `json:"results"`
	}
	ana.Do("POST", ana.CPath("/ops"), map[string]any{"ops": []map[string]any{
		{"opId": opID(1), "kind": "purchase", "itemId": arroz.ID, "occurredOn": "2026-12-10", "quantity": 1},
		{"opId": opID(2), "kind": "finish", "itemId": arroz.ID, "occurredOn": "2026-12-10"},
		{"opId": opID(3), "kind": "finish", "itemId": 999999, "occurredOn": "2026-12-10"},
		{"opId": opID(4), "kind": "finish", "itemId": arroz.ID, "occurredOn": "2026-12-10"},
		{"opId": opID(5), "kind": "list", "itemId": arroz.ID, "quantity": 2},
		{"opId": opID(6), "kind": "undo", "targetOpId": opID(1)},
		{"opId": opID(7), "kind": "eat", "itemId": arroz.ID, "occurredOn": "2026-12-10"},
	}}, 200, &out)
	want := []string{"applied", "applied", "rejected", "skipped", "applied", "rejected", "rejected"}
	if len(out.Results) != len(want) {
		t.Fatalf("results: %+v", out.Results)
	}
	for i, r := range out.Results {
		if r.Status != want[i] || r.OpID != opID(i+1) {
			t.Fatalf("result %d: %+v, want %s", i, r, want[i])
		}
	}
	if out.Results[2].Message == "" || out.Results[3].Message != "Arroz já tinha acabado" ||
		out.Results[5].Message != "Uma dessas unidades já acabou." {
		t.Fatalf("messages: %+v", out.Results)
	}
	us := units(t, app, arroz.ID)
	if len(us) != 1 || us[0].FinishedOp.String != opID(2) {
		t.Fatalf("units: %+v", us)
	}
	if n := count(t, app, `SELECT quantity FROM list_entries WHERE item_id = ?`, arroz.ID); n != 2 {
		t.Fatalf("list quantity %d", n)
	}
	// stored: the applied and skipped ones; never the rejected ones
	if n := count(t, app, `SELECT COUNT(*) FROM ops`); n != 4 {
		t.Fatalf("%d ops stored, want 4", n)
	}

	var e errBody
	ana.Do("POST", ana.CPath("/ops"), map[string]any{"ops": make([]map[string]any, 101)}, 400, &e)
	ana.Do("POST", ana.CPath("/ops"), map[string]any{"ops": []map[string]any{}}, 200, &out)
	if len(out.Results) != 0 {
		t.Fatalf("empty batch: %+v", out.Results)
	}
}

func TestOpIDsAreScopedToCasa(t *testing.T) {
	app, ana := opApp(t)
	bia := app.Register("Bia", "bia@example.com")
	anaArroz := apitest.NewItem(t, ana, "arroz-branco")
	biaArroz := apitest.NewItem(t, bia, "arroz-branco")
	purchase(t, ana, anaArroz.ID, opID(1), "2026-12-10", 1)
	res := purchase(t, bia, biaArroz.ID, opID(1), "2026-12-10", 2)
	if res.Status != "applied" || len(units(t, app, anaArroz.ID)) != 1 || len(units(t, app, biaArroz.ID)) != 2 {
		t.Fatalf("bia: %+v", res)
	}
	// an item of another casa is not found
	var e errBody
	bia.Do("POST", bia.CPath("/items/%d/finish", anaArroz.ID), map[string]any{"opId": opID(2), "occurredOn": "2026-12-10"}, 404, &e)

	// Ana undoing the shared op id in her casa leaves Bia's units, made by the same op id, alone
	if res := undo(t, ana, opID(1), opID(3)); res.Status != "applied" || len(res.UnitIDs) != 1 {
		t.Fatalf("ana's undo: %+v", res)
	}
	if n := len(units(t, app, anaArroz.ID)); n != 0 {
		t.Fatalf("%d of Ana's units left", n)
	}
	if n := len(units(t, app, biaArroz.ID)); n != 2 {
		t.Fatalf("Bia has %d units, want 2: Ana's undo reached her casa", n)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM purchases WHERE casa_id = ?`, bia.CasaID); n != 1 {
		t.Fatalf("Bia's trip is gone (%d)", n)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops WHERE casa_id = ? AND undone_at IS NOT NULL`, bia.CasaID); n != 0 {
		t.Fatal("Bia's op was marked undone")
	}
}

func TestOpsNeedEditor(t *testing.T) {
	app, ana := opApp(t)
	bia := app.Register("Bia", "bia@example.com")
	cleo := app.Register("Cleo", "cleo@example.com")
	apitest.ShareCasa(ana, bia, "reader")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	body := map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "quantity": 1}
	path := ana.CPath("/items/%d/purchase", arroz.ID)
	if s := bia.Status("POST", path, body); s != 403 {
		t.Fatalf("reader: %d", s)
	}
	if s := cleo.Status("POST", path, body); s != 404 {
		t.Fatalf("outsider: %d", s)
	}
	if s := bia.Status("POST", ana.CPath("/ops"), map[string]any{"ops": []any{}}); s != 403 {
		t.Fatalf("reader batch: %d", s)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM units`); n != 0 {
		t.Fatalf("%d units", n)
	}
}

func TestOpsNotifyTheCasaOncePerChange(t *testing.T) {
	app, ana := opApp(t)
	bia := app.Register("Bia", "bia@example.com")
	apitest.ShareCasa(ana, bia, "editor")
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	stream := apitest.OpenStream(t, bia)
	purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 1)
	expectEvent(t, stream, true)
	purchase(t, ana, arroz.ID, opID(1), "2026-12-10", 1) // replay: nothing changed
	expectEvent(t, stream, false)
	ana.Do("POST", ana.CPath("/items/%d/purchase", arroz.ID), // rejected: nothing changed
		map[string]any{"opId": opID(2), "occurredOn": "2026-12-10", "quantity": 0}, 400, nil)
	expectEvent(t, stream, false)
}

func TestBatchRejectsMalformedOpInItsSlot(t *testing.T) {
	app, ana := opApp(t)
	arroz := apitest.NewItem(t, ana, "arroz-branco")
	var out struct {
		Results []pantry.OpResult `json:"results"`
	}
	ana.Do("POST", ana.CPath("/ops"), map[string]any{"ops": []any{
		map[string]any{"opId": opID(1), "kind": "purchase", "itemId": arroz.ID, "occurredOn": "2026-12-10", "quantity": 1},
		map[string]any{"opId": opID(2), "kind": "stock", "itemId": arroz.ID, "occurredOn": "2026-12-10", "units": 3, "color": "red"},
		map[string]any{"opId": opID(3), "kind": "stock", "itemId": arroz.ID, "occurredOn": "2026-12-10", "units": "3"},
		"not an op",
		map[string]any{"opId": opID(5), "kind": "purchase", "itemId": arroz.ID, "occurredOn": "2026-12-10", "quantity": 1},
	}}, 200, &out)
	want := []pantry.OpResult{
		{OpID: opID(1), Status: "applied"},
		{OpID: opID(2), Status: "rejected", Message: "JSON inválido"},
		{OpID: opID(3), Status: "rejected", Message: "JSON inválido"},
		{OpID: "", Status: "rejected", Message: "JSON inválido"},
		{OpID: opID(5), Status: "applied"},
	}
	if len(out.Results) != len(want) {
		t.Fatalf("results: %+v", out.Results)
	}
	for i, w := range want {
		r := out.Results[i]
		if r.OpID != w.OpID || r.Status != w.Status || r.Message != w.Message {
			t.Fatalf("result %d: %+v, want %+v", i, r, w)
		}
	}
	if n := len(units(t, app, arroz.ID)); n != 2 {
		t.Fatalf("%d units, want 2 (the malformed stock ops must not apply)", n)
	}
	if n := count(t, app, `SELECT COUNT(*) FROM ops`); n != 2 {
		t.Fatalf("%d ops stored, want 2", n)
	}
	// the body itself still has to be a JSON object
	if s := ana.Status("POST", ana.CPath("/ops"), []any{}); s != 400 {
		t.Fatalf("array body: %d", s)
	}
}

func TestContentRange(t *testing.T) {
	_, ana := opApp(t)
	tomate := apitest.NewItem(t, ana, "tomate")
	for _, give := range []int64{0, 1_000_001} {
		var e errBody
		ana.Do("POST", ana.CPath("/items/%d/purchase", tomate.ID),
			map[string]any{"opId": opID(1), "occurredOn": "2026-12-10", "content": give}, 400, &e)
		if e.Error.Fields["content"] != "de 1 a 1.000.000" {
			t.Fatalf("content %d: %+v", give, e.Error)
		}
	}
}

// expectEvent waits briefly for a change notice on the stream and fails unless want matches whether one came.
func expectEvent(t *testing.T, stream <-chan string, want bool) {
	t.Helper()
	timeout := time.After(300 * time.Millisecond)
	if want {
		timeout = time.After(2 * time.Second)
	}
	for {
		select {
		case l := <-stream:
			if l == `data: {"type":"changed"}` {
				if !want {
					t.Fatal("notified for a replay")
				}
				return
			}
		case <-timeout:
			if want {
				t.Fatal("not notified")
			}
			return
		}
	}
}
