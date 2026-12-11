import { useState } from "react";
import { useList } from "../api/queries";
import type { BoughtDTO, ListEntryDTO } from "../api/types";
import { useApp } from "../app/context";
import { PageBar } from "../app/PageBar";
import { BuySheet } from "../features/items/BuySheet";
import { quantityText, usePurchase } from "../features/items/usePurchase";
import { daysLeftLabel, formatAmount } from "../lib/measure";
import { ListGroup } from "../ui/ListGroup";
import { Sheet } from "../ui/Sheet";

const MAX_QUANTITY = 99;
const measured = ["g", "kg", "ml", "l"];

/** What a purchase of today holds, as a person reads it ("2 pacotes", "1,5 kg"). */
const boughtText = (b: BoughtDTO) => (measured.includes(b.unitName.toLowerCase()) ? formatAmount(b.measure, b.content * b.quantity) : quantityText({ ...b, weighed: false }, b.quantity));

/** The "Lista" destination: what to buy for the casa's period, ticked off at the market, and what was bought today. */
export function Lista() {
  const { casa, canEdit, openAdd } = useApp();
  const { data, isPending, isError } = useList(casa.id);
  const ops = usePurchase();
  const [buying, setBuying] = useState<{ entry: ListEntryDTO } | null>(null);
  const [showBought, setShowBought] = useState(false);
  const [working, setWorking] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  /** Runs one write of a row at a time and tells a failure above the list. */
  async function run(key: string, write: () => Promise<string | null>) {
    if (working.has(key)) return;
    setWorking((w) => new Set(w).add(key));
    setError("");
    const failure = await write();
    if (failure) setError(failure);
    setWorking((w) => {
      const next = new Set(w);
      next.delete(key);
      return next;
    });
  }

  const tick = (e: ListEntryDTO) =>
    run(`i${e.itemId}`, () => ops.buy({ ...e, id: e.itemId }, e.weighed ? { quantity: 1, content: e.quantity } : { quantity: Math.min(e.quantity, MAX_QUANTITY) }));

  const groups = data?.groups ?? [];
  const count = groups.reduce((n, g) => n + g.entries.length, 0);
  const bought = data?.boughtToday ?? [];

  return (
    <>
      <PageBar />
      <h1 className="page-title">Lista</h1>
      {data && <p className="meta">{`Para ${data.periodDays} ${data.periodDays === 1 ? "dia" : "dias"} · ${count} ${count === 1 ? "item" : "itens"}`}</p>}
      {isPending && <p className="meta" role="status">Carregando…</p>}
      {isError && <p className="error" role="alert">Sem conexão. Tente de novo.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {data && count === 0 && (
        <div className="empty">
          <p>{data.periodDays === 1 ? "Nada para comprar no próximo dia." : `Nada para comprar nos próximos ${data.periodDays} dias.`}</p>
          {canEdit && <button type="button" className="btn" onClick={openAdd}>Adicionar item</button>}
        </div>
      )}
      {groups.map((g) => (
        <section className="sec" key={g.category}>
          <h2>{`${g.emoji} ${g.category}`}</h2>
          <ListGroup>
            {g.entries.map((e) => (
              <div className="pantry-row" key={e.itemId}>
                {canEdit ? (
                  <button type="button" className="row" onClick={() => setBuying({ entry: e })}>
                    <EntryText entry={e} />
                  </button>
                ) : (
                  <div className="row"><EntryText entry={e} /></div>
                )}
                {canEdit && (
                  <button type="button" className="chip finish-btn" aria-label={`Marcar ${e.name} como comprado`} disabled={working.has(`i${e.itemId}`)} onClick={() => void tick(e)}>
                    <span aria-hidden="true">○</span>
                  </button>
                )}
              </div>
            ))}
          </ListGroup>
        </section>
      ))}
      {bought.length > 0 && (
        <section className="sec">
          <button type="button" className="chip" aria-expanded={showBought} onClick={() => setShowBought(!showBought)}>{`Comprados hoje (${bought.length})`}</button>
          {showBought && (
            <ListGroup>
              {bought.map((b) => (
                <div className="pantry-row" key={b.opId}>
                  <div className="row">
                    <span className="pantry-text">
                      <span className="desc">{b.name}</span>
                      <span className="meta">{boughtText(b)}</span>
                    </span>
                  </div>
                  {canEdit && (
                    <button type="button" className="chip finish-btn" aria-label={`Desfazer ${b.name}`} disabled={working.has(b.opId)} onClick={() => void run(b.opId, () => ops.undo(b.opId))}>
                      Desfazer
                    </button>
                  )}
                </div>
              ))}
            </ListGroup>
          )}
        </section>
      )}
      <Sheet open={buying !== null} onClose={() => setBuying(null)} label="Comprei">
        {buying && <BuySheet prefill={{ item: { ...buying.entry, id: buying.entry.itemId }, quantity: buying.entry.quantity }} onClose={() => setBuying(null)} />}
      </Sheet>
    </>
  );
}

/** "3 pacotes · 15 kg" for packaged goods, the amount for a weighed item, only the units for a count item. */
function entryText(e: ListEntryDTO): string {
  if (e.weighed || e.measure === "count") return quantityText(e, e.quantity);
  return `${quantityText(e, e.quantity)} · ${formatAmount(e.measure, e.quantity * e.unitContent)}`;
}

/** Name, quantity and the forecast (or who added it) of a list row. */
function EntryText({ entry }: { entry: ListEntryDTO }) {
  const note = entry.manual && entry.addedBy ? `adicionado por ${entry.addedBy}` : daysLeftLabel(entry.daysLeft, 1);
  return (
    <span className="pantry-text">
      <span className="desc">{entry.name}</span>
      <span className="meta">{entryText(entry)}</span>
      {note && <span className="meta">{note}</span>}
    </span>
  );
}
