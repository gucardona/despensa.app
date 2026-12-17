import { type ComponentType, useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import type { DietEntryDTO, ItemPick, Measure, MealDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { errorMessage, useAction } from "../../hooks/useAction";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Segmented } from "../../ui/Segmented";
import { Sheet } from "../../ui/Sheet";
import { daysText } from "./days";

const AMOUNT_MAX = 1_000_000;
const baseUnit = { mass: "g", volume: "ml", count: "un" } as const;

/** What the sheet needs of an item once it exists in the casa. */
export type DietItem = { id: number; name: string; measure: Measure };

/** What the page gives the sheet: the item search box, and a way to turn a pick into an item of the casa (a catalog entry is created). */
export interface DietEntryTools {
  Search: ComponentType<{ onPick: (pick: ItemPick) => void }>;
  ensureItem: (pick: ItemPick) => Promise<DietItem>;
}

/** Adds an item to `meal`, or edits/removes `entry`. Closed while `target` is null. */
export function DietEntrySheet({ target, onClose, ...tools }: { target: { meal: MealDTO; entry?: DietEntryDTO } | null; onClose: () => void } & DietEntryTools) {
  return (
    <Sheet open={target !== null} onClose={onClose} label={target?.entry ? "Item da dieta" : "Adicionar à dieta"}>
      {target && <EntryForm key={target.entry?.id ?? "new"} meal={target.meal} entry={target.entry} onClose={onClose} {...tools} />}
    </Sheet>
  );
}

const measureOf = (p: ItemPick): Measure => ("item" in p ? p.item.measure : "entry" in p ? p.entry.measure : "count");
const nameOf = (p: ItemPick) => ("item" in p ? p.item.name : "entry" in p ? p.entry.name : p.create);

function EntryForm({ meal, entry, onClose, Search, ensureItem }: { meal: MealDTO; entry?: DietEntryDTO; onClose: () => void } & DietEntryTools) {
  const { casa } = useApp();
  const { run, busy, error } = useAction();
  const [picked, setPicked] = useState<ItemPick | null>(null);
  const [amount, setAmount] = useState(entry ? String(entry.amount) : "");
  const [days, setDays] = useState(entry?.daysPerWeek ?? 7);
  const [made, setMade] = useState<DietItem | null>(null); // the item once created, so a retry after a failed save does not create it again
  const [invalid, setInvalid] = useState("");
  const [saveError, setSaveError] = useState("");
  const saving = useRef(false);
  const [working, setWorking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const showing = entry !== undefined || picked !== null;
  useEffect(() => { if (showing) heading.current?.focus(); }, [showing]);

  const measure = entry?.measure ?? (picked ? measureOf(picked) : "count");
  const name = entry?.name ?? (picked ? nameOf(picked) : "");
  const base = `/casas/${casa.id}/diet`;

  function validAmount(): number | null {
    const n = Number(amount);
    if (/^\d+$/.test(amount.trim()) && n >= 1 && n <= AMOUNT_MAX) return n;
    setInvalid(`Informe a quantidade em ${baseUnit[measure]}, de 1 a 1.000.000.`);
    return null;
  }

  async function save() {
    if (saving.current) return; // a double tap must not create the item or the entry twice
    saving.current = true;
    try {
      await saveOnce();
    } finally {
      saving.current = false;
      setWorking(false);
    }
  }

  async function saveOnce() {
    setWorking(true);
    const n = validAmount();
    if (n === null) return;
    setInvalid("");
    if (entry) {
      if (await run(() => api.patch(`${base}/${entry.id}`, { amount: n, daysPerWeek: days }), "Dieta atualizada")) onClose();
      return;
    }
    if (!picked) return;
    setSaveError("");
    try {
      const item = made ?? (await ensureItem(picked));
      setMade(item);
      if (await run(() => api.post(base, { mealId: meal.id, itemId: item.id, amount: n, daysPerWeek: days }), `${item.name} · adicionado à dieta`)) onClose();
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  }

  return (
    <div>
      <div className="sheet-head">
        {picked && !entry && <button type="button" className="chip" onClick={() => { setPicked(null); setMade(null); }}>Voltar</button>}
        <h2 className="sheet-title" ref={heading} tabIndex={-1}>{entry ? entry.name : "Adicionar à dieta"}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      {!showing ? (
        <Search onPick={setPicked} />
      ) : (
        <>
          <p className="meta">{entry ? meal.name : `${name} · ${meal.name}`}</p>
          <label className="field-row">
            <span className="lr-label">{`Quantidade (${baseUnit[measure]})`}</span>
            <input className="desc-input" inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <Segmented<string>
            label="Dias por semana" value={String(days)} onChange={(v) => setDays(Number(v))}
            options={[7, 6, 5].map((d) => ({ value: String(d), label: `${d} dias` }))}
          />
          <div className="field-row">
            <button type="button" className="icon-btn" aria-label="Menos um dia" disabled={days <= 1} onClick={() => setDays(days - 1)}>−</button>
            <output className="stock-count">{daysText(days)}</output>
            <button type="button" className="icon-btn" aria-label="Mais um dia" disabled={days >= 7} onClick={() => setDays(days + 1)}>+</button>
          </div>
          {(invalid || saveError || error) && <p className="error" role="alert">{invalid || saveError || error}</p>}
          <div className="actions">
            <button type="button" className="btn full" disabled={busy || working} onClick={() => void save()}>Salvar</button>
            {entry && (
              <ConfirmButton
                label="Remover da dieta" confirmLabel="Confirmar remoção" className="btn ghost full" confirmClassName="btn danger full" disabled={busy}
                onConfirm={() => void run(() => api.del(`${base}/${entry.id}`), "Removido da dieta").then((ok) => ok && onClose())}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
