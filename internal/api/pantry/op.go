package pantry

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"

	"despensa/internal/api/httpx"
)

// Op is one quick write: a purchase, a finish, a stock adjustment, a list entry or the undo of one of them.
// The phone makes the OpID, so the same op sent twice is applied once.
type Op struct {
	OpID       string `json:"opId"`       // 8–64 chars [A-Za-z0-9-]
	Kind       string `json:"kind"`       // purchase | finish | stock | list | undo
	ItemID     int64  `json:"itemId"`     // all but undo
	OccurredOn string `json:"occurredOn"` // YYYY-MM-DD; today−30 ≤ d ≤ today
	Quantity   int    `json:"quantity"`   // purchase (1..99; weighed: 1), list (1..99)
	Content    *int64 `json:"content"`    // purchase; required for weighed
	Units      *int   `json:"units"`      // stock: target count 0..99
	Reason     string `json:"reason"`     // stock when lowering: used | discarded
	TargetOpID string `json:"targetOpId"` // undo
}

// OpResult is the answer to one op, stored with it and replayed unchanged for a repeated op id.
type OpResult struct {
	OpID    string  `json:"opId"`
	Status  string  `json:"status"`            // applied | skipped | rejected
	Message string  `json:"message,omitempty"` // pt-BR, for skipped/rejected
	UnitIDs []int64 `json:"unitIds,omitempty"`
}

// The statuses of an OpResult.
const (
	// statusApplied means the op changed what it asked to (or there was nothing left to change).
	statusApplied = "applied"
	// statusSkipped means the op is stored but found nothing to do, such as a finish with no stock.
	statusSkipped = "skipped"
	// statusRejected means the op is invalid; it is not stored, so it can be fixed and resent with its id.
	statusRejected = "rejected"
)

// The op kinds.
const (
	// kindPurchase buys units of an item in the day's trip.
	kindPurchase = "purchase"
	// kindFinish finishes the oldest unit of an item.
	kindFinish = "finish"
	// kindStock sets the number of units of an item at home.
	kindStock = "stock"
	// kindList puts an item on the shopping list by hand.
	kindList = "list"
	// kindUndo undoes another op.
	kindUndo = "undo"
)

// opKinds lists the valid op kinds.
var opKinds = []string{kindPurchase, kindFinish, kindStock, kindList, kindUndo}

// maxBatch is how many ops one POST /ops may carry.
const maxBatch = 100

// maxCount is the largest quantity or unit count an op accepts.
const maxCount = 99

// maxContent is the largest content of a unit, in base units (1000 kg or 1000 l).
const maxContent = 1_000_000

// maxBackDays is how many days before today an op may have happened.
const maxBackDays = 30

// opIDPattern matches a valid op id.
var opIDPattern = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)

// storedResult is what ops.result holds: the answer, plus what an undo needs to put back. Replaying it
// decodes only the OpResult fields.
type storedResult struct {
	OpResult
	ItemID       int64 `json:"itemId,omitempty"`       // the item the op touched
	ListQuantity int   `json:"listQuantity,omitempty"` // the manual list entry before the op, 0 for none
}

// opTx is the op being applied, with who sent it and where.
type opTx struct {
	tx     *sql.Tx
	casaID int64
	userID int64
	op     Op
}

// errItemNotFound is the 404 for an item that is not the casa's.
var errItemNotFound = httpx.ErrNotFoundMsg("Item não encontrado.")

// validateOp checks the fields of op that need no database, filling an empty occurredOn with today for
// the kinds that do not ask for it (list, undo).
func validateOp(op *Op, today string) error {
	fe := httpx.FieldErrors{}
	if !slices.Contains(opKinds, op.Kind) {
		fe.Add("kind", "deve ser purchase, finish, stock, list ou undo")
		return fe.Err()
	}
	if op.OccurredOn == "" && (op.Kind == kindList || op.Kind == kindUndo) {
		op.OccurredOn = today
	}
	validateOccurredOn(fe, op.OccurredOn, today)
	switch op.Kind {
	case kindPurchase:
		if op.Content != nil && (*op.Content <= 0 || *op.Content > maxContent) {
			fe.Add("content", "de 1 a 1.000.000")
		}
	case kindStock:
		switch {
		case op.Units == nil:
			fe.Add("units", "informe quantas unidades há em casa")
		case *op.Units < 0 || *op.Units > maxCount:
			fe.Add("units", "de 0 a 99")
		}
		if op.Reason != "" && op.Reason != "used" && op.Reason != "discarded" {
			fe.Add("reason", "deve ser used ou discarded")
		}
	case kindList:
		if op.Quantity < 1 || op.Quantity > maxCount {
			fe.Add("quantity", "de 1 a 99")
		}
	case kindUndo:
		if op.TargetOpID == "" || op.TargetOpID == op.OpID {
			fe.Add("targetOpId", "informe a ação a desfazer")
		}
	}
	return fe.Err()
}

// validateOccurredOn records an error unless day is a date from maxBackDays before today up to today.
func validateOccurredOn(fe httpx.FieldErrors, day, today string) {
	d, err := parseDate(day)
	if err != nil {
		fe.Add("occurredOn", "data inválida")
		return
	}
	t, _ := parseDate(today)
	switch {
	case d.After(t):
		fe.Add("occurredOn", "a data não pode ser no futuro")
	case d.Before(t.AddDate(0, 0, -maxBackDays)):
		fe.Add("occurredOn", "a data não pode ter mais de 30 dias")
	}
}

// applyOp applies op in one transaction and stores its result in ops. A stored op id returns its stored
// result and changes nothing. An invalid op returns a rejected result together with the *httpx.APIError
// that explains it, and stores nothing. Any other error is internal.
func (s *Handler) applyOp(ctx context.Context, casaID, userID int64, op Op) (OpResult, error) {
	if !opIDPattern.MatchString(op.OpID) {
		ae := httpx.ValidationError(map[string]string{"opId": "deve ter de 8 a 64 letras, números ou hífens"})
		return rejected(op.OpID, ae), ae
	}
	var res storedResult
	replay := false
	err := s.InTx(ctx, func(tx *sql.Tx) error {
		var stored string
		err := tx.QueryRowContext(ctx, `SELECT result FROM ops WHERE casa_id = ? AND op_id = ?`, casaID, op.OpID).Scan(&stored)
		if err == nil {
			replay = true
			return json.Unmarshal([]byte(stored), &res.OpResult)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err := validateOp(&op, s.today().Format(httpx.DateLayout)); err != nil {
			return err
		}
		t := opTx{tx: tx, casaID: casaID, userID: userID, op: op}
		switch op.Kind {
		case kindPurchase:
			res, err = s.purchaseOp(ctx, t)
		case kindFinish:
			res, err = s.finishOp(ctx, t)
		case kindStock:
			res, err = s.stockOp(ctx, t)
		case kindList:
			res, err = s.listOp(ctx, t)
		case kindUndo:
			res, err = s.undoOp(ctx, t)
		}
		if err != nil {
			return err
		}
		res.OpID = op.OpID
		b, err := json.Marshal(res)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO ops (casa_id, op_id, user_id, kind, occurred_on, result, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, casaID, op.OpID, userID, op.Kind, op.OccurredOn, string(b),
			s.Now().UTC().Format(httpx.TSLayout))
		return err
	})
	if err != nil {
		var ae *httpx.APIError
		if errors.As(err, &ae) {
			return rejected(op.OpID, ae), ae
		}
		return OpResult{}, err
	}
	if !replay {
		s.NotifyCasa(ctx, casaID)
	}
	return res.OpResult, nil
}

// rejected returns the result of an op refused with ae, its message ready to show.
func rejected(opID string, ae *httpx.APIError) OpResult {
	msg := ae.Message
	if len(ae.Fields) > 0 {
		keys := make([]string, 0, len(ae.Fields))
		for k := range ae.Fields {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		msgs := make([]string, len(keys))
		for i, k := range keys {
			msgs[i] = ae.Fields[k]
		}
		msg = strings.Join(msgs, "; ")
	}
	return OpResult{OpID: opID, Status: statusRejected, Message: msg}
}

// serveOp applies one op built from a request and answers its result, or the error that rejected it.
func (s *Handler) serveOp(w http.ResponseWriter, r *http.Request, op Op) error {
	ctx := r.Context()
	res, err := s.applyOp(ctx, httpx.CasaIDFrom(ctx), httpx.UserIDFrom(ctx), op)
	if err != nil {
		return err
	}
	httpx.WriteJSON(w, http.StatusOK, res)
	return nil
}

// purchaseItem handles POST /items/{id}/purchase: units in that day's trip.
func (s *Handler) purchaseItem(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		OpID       string `json:"opId"`
		OccurredOn string `json:"occurredOn"`
		Quantity   int    `json:"quantity"`
		Content    *int64 `json:"content"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	return s.serveOp(w, r, Op{OpID: in.OpID, Kind: kindPurchase, ItemID: id, OccurredOn: in.OccurredOn,
		Quantity: in.Quantity, Content: in.Content})
}

// finishItem handles POST /items/{id}/finish: the oldest unit at home is used up.
func (s *Handler) finishItem(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		OpID       string `json:"opId"`
		OccurredOn string `json:"occurredOn"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	return s.serveOp(w, r, Op{OpID: in.OpID, Kind: kindFinish, ItemID: id, OccurredOn: in.OccurredOn})
}

// setStock handles PUT /items/{id}/stock: sets the number of units at home.
func (s *Handler) setStock(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		OpID       string `json:"opId"`
		OccurredOn string `json:"occurredOn"`
		Units      *int   `json:"units"`
		Reason     string `json:"reason"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	return s.serveOp(w, r, Op{OpID: in.OpID, Kind: kindStock, ItemID: id, OccurredOn: in.OccurredOn,
		Units: in.Units, Reason: in.Reason})
}

// addToList handles POST /list: a manual entry on the shopping list.
func (s *Handler) addToList(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		OpID       string `json:"opId"`
		ItemID     int64  `json:"itemId"`
		OccurredOn string `json:"occurredOn"`
		Quantity   int    `json:"quantity"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	return s.serveOp(w, r, Op{OpID: in.OpID, Kind: kindList, ItemID: in.ItemID, OccurredOn: in.OccurredOn,
		Quantity: in.Quantity})
}

// undoPrefix starts the op id of an undo sent without one: the same undo sent twice is then one op.
const undoPrefix = "undo-"

// undoOpRoute handles POST /ops/{opId}/undo. The body may carry the undo's own {opId}; without a body the
// undo's id is undoPrefix + the target's.
func (s *Handler) undoOpRoute(w http.ResponseWriter, r *http.Request) error {
	target := r.PathValue("opId")
	in := struct {
		OpID string `json:"opId"`
	}{OpID: undoPrefix + target}
	if r.ContentLength != 0 {
		if err := httpx.Decode(w, r, &in); err != nil {
			return err
		}
	}
	return s.serveOp(w, r, Op{OpID: in.OpID, Kind: kindUndo, TargetOpID: target})
}

// applyOps handles POST /ops {ops}: applies them in order, each in its own transaction, and answers one
// result per op. One bad op is a rejected result in its slot; the others still apply.
func (s *Handler) applyOps(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Ops []json.RawMessage `json:"ops"`
	}
	if err := httpx.Decode(w, r, &in); err != nil {
		return err
	}
	if len(in.Ops) > maxBatch {
		return httpx.ErrBadRequest("Até 100 alterações por vez.")
	}
	ctx := r.Context()
	casaID, userID := httpx.CasaIDFrom(ctx), httpx.UserIDFrom(ctx)
	results := make([]OpResult, 0, len(in.Ops))
	for _, raw := range in.Ops {
		op, ok := decodeOp(raw)
		if !ok {
			results = append(results, OpResult{OpID: op.OpID, Status: statusRejected, Message: "JSON inválido"})
			continue
		}
		res, err := s.applyOp(ctx, casaID, userID, op)
		var ae *httpx.APIError
		if err != nil && !errors.As(err, &ae) {
			return err
		}
		results = append(results, res)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"results": results})
	return nil
}

// decodeOp decodes one op of a batch strictly (no unknown fields, right types). When that fails it reports
// false with the op id alone, if the element has a readable one.
func decodeOp(raw json.RawMessage) (Op, bool) {
	var op Op
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&op); err != nil {
		var id struct {
			OpID string `json:"opId"`
		}
		_ = json.Unmarshal(raw, &id)
		return Op{OpID: id.OpID}, false
	}
	return op, true
}
