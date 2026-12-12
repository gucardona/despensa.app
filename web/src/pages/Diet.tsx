import { useState } from "react";
import { useItems, useMeals } from "../api/queries";
import type { DietEntryDTO, ItemPick, MealDTO } from "../api/types";
import { useApp } from "../app/context";
import { PageBar } from "../app/PageBar";
import { daysText } from "../features/diet/days";
import { DietEntrySheet } from "../features/diet/DietEntrySheet";
import { MealSheet } from "../features/diet/MealSheet";
import { ItemSearch } from "../features/items/ItemSearch";
import { usePurchase } from "../features/items/usePurchase";
import { formatAmount } from "../lib/measure";
import { ListGroup } from "../ui/ListGroup";

/** The "Dieta" destination: what the household eats at each meal, and what that comes to per day. */
export function Diet() {
  const { casa, canEdit } = useApp();
  const { data, isPending, isError } = useMeals(casa.id);
  const { data: items } = useItems(casa.id);
  const ops = usePurchase();
  const [adding, setAdding] = useState<{ meal: MealDTO; entry?: DietEntryDTO } | null>(null);
  const [meal, setMeal] = useState<MealDTO | "new" | null>(null);

  const meals = data?.meals ?? [];
  const perItem = data?.perItem ?? [];
  const empty = data !== undefined && meals.every((m) => m.entries.length === 0);
  const cooked = new Set((items ?? []).filter((i) => i.yieldBp !== null).map((i) => i.id));

  return (
    <>
      <PageBar />
      <h1 className="page-title">Dieta</h1>
      {isPending && <p className="meta" role="status">Carregando…</p>}
      {isError && !data && <p className="error" role="alert">Sem conexão. Tente de novo.</p>}
      {empty && <div className="empty"><p>O que vocês comem em cada refeição, para calcular quanto comprar.</p></div>}
      {meals.map((m) => (
        <section className="sec" key={m.id}>
          <h2>{m.name}</h2>
          {canEdit && <button type="button" className="chip" aria-label={`Editar ${m.name}`} onClick={() => setMeal(m)}>Editar</button>}
          {m.entries.length > 0 && (
            <ListGroup>
              {m.entries.map((e) =>
                canEdit ? (
                  <button type="button" className="row" key={e.id} onClick={() => setAdding({ meal: m, entry: e })}><EntryText entry={e} /></button>
                ) : (
                  <div className="row" key={e.id}><EntryText entry={e} /></div>
                ),
              )}
            </ListGroup>
          )}
          {canEdit && <button type="button" className="btn ghost full" aria-label={`Adicionar à dieta: ${m.name}`} onClick={() => setAdding({ meal: m })}>Adicionar à dieta</button>}
        </section>
      ))}
      {perItem.length > 0 && (
        <section className="sec">
          <h2>Por dia</h2>
          <ListGroup>
            {perItem.map((p) => (
              <div className="row" key={p.itemId}>
                <span className="pantry-text"><span className="desc">{`${p.name} · ${formatAmount(p.measure, p.dailyRaw)} por dia${cooked.has(p.itemId) ? ", sem cozinhar" : ""}`}</span></span>
              </div>
            ))}
          </ListGroup>
        </section>
      )}
      {canEdit && data && <button type="button" className="btn ghost full" onClick={() => setMeal("new")}>Nova refeição</button>}
      {canEdit && (
        <>
          <DietEntrySheet
            target={adding} onClose={() => setAdding(null)}
            Search={({ onPick }) => <ItemSearch casaId={casa.id} onPick={onPick} />}
            ensureItem={async (pick: ItemPick) => ("item" in pick ? pick.item : await ops.create(pick))}
          />
          <MealSheet meal={meal} onClose={() => setMeal(null)} />
        </>
      )}
    </>
  );
}

/** Item, amount as eaten and how often. */
function EntryText({ entry }: { entry: DietEntryDTO }) {
  return (
    <span className="pantry-text">
      <span className="desc">{entry.name}</span>
      <span className="meta">{formatAmount(entry.measure, entry.amount)}</span>
      <span className="meta muted">{daysText(entry.daysPerWeek)}</span>
    </span>
  );
}
