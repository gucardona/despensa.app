import { useEffect, useId, useRef, useState } from "react";
import type { ItemDTO, ItemPick } from "../../api/types";
import { useApp } from "../../app/context";
import { errorMessage } from "../../hooks/useAction";
import { useToast } from "../../ui/Toast";
import { ItemSearch } from "./ItemSearch";
import { type Buyable, usePurchase } from "./usePurchase";

const MAX_QUANTITY = 99;
const MAX_CONTENT = 1_000_000;
const baseUnit = { mass: "g", volume: "ml", count: "un" } as const;

/** A picked item that may not exist in the casa yet: a catalog entry or typed text becomes an item only when the person acts. */
type Source = { item: Buyable } | Exclude<ItemPick, { item: ItemDTO }>;
type Chosen = Buyable & { source: Source };

const existing = (c: Chosen) => "item" in c.source;

function choose(source: Source): Chosen {
  if ("item" in source) return { ...source.item, source };
  if ("entry" in source) return { ...source.entry, id: 0, source };
  return { id: 0, name: source.create, measure: "count", unitName: "un", unitContent: 1, weighed: false, source };
}

/**
 * "Comprei": the sheet of the "+" and of a list row. Search an item (or arrive with one), say how many and what each holds,
 * and record the purchase; a catalog entry is added to the casa first. "Adicionar sem comprar" only adds the item.
 */
export function BuySheet({ prefill, onClose }: { prefill?: { item: Buyable; quantity: number }; onClose: () => void }) {
  const { casa } = useApp();
  const ops = usePurchase();
  const toast = useToast();
  const [chosen, setChosen] = useState<Chosen | null>(prefill ? choose({ item: prefill.item }) : null);
  const [quantity, setQuantity] = useState(prefill && !prefill.item.weighed ? Math.min(Math.max(prefill.quantity, 1), MAX_QUANTITY) : 1);
  const [content, setContent] = useState(prefill ? initialContent(prefill.item, prefill.quantity) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const qtyLabel = useId();
  useEffect(() => { if (chosen) heading.current?.focus(); }, [chosen]);

  function pick(p: ItemPick) {
    const c = choose(p);
    setChosen(c);
    setQuantity(1);
    setContent(initialContent(c, 0));
    setError("");
  }

  /** The item as it exists in the casa: created now when it was only a catalog entry or typed text. */
  async function ensure(c: Chosen): Promise<Buyable> {
    if ("item" in c.source) return c;
    const made = await ops.create(c.source);
    setChosen(choose({ item: made })); // a retry after a failed purchase does not create it again
    return made;
  }

  async function run(buy: boolean) {
    if (!chosen) return;
    let purchase: { quantity: number; content?: number } | null = null;
    if (buy) {
      const amount = Number(content);
      const valid = /^\d+$/.test(content.trim()) && amount >= 1 && amount <= MAX_CONTENT;
      if (chosen.weighed && !valid) return setError(`Informe o ${chosen.measure === "volume" ? "volume" : "peso"} comprado, de 1 a 1.000.000.`);
      if (!chosen.weighed && chosen.measure !== "count" && !valid) return setError("Informe o conteúdo de cada unidade, de 1 a 1.000.000.");
      purchase = chosen.weighed ? { quantity: 1, content: amount } : { quantity, ...(valid && amount !== chosen.unitContent && { content: amount }) };
    }
    setBusy(true);
    setError("");
    try {
      const made = await ensure(chosen);
      if (!purchase) {
        toast(`${made.name} · adicionado`);
        return onClose();
      }
      const failure = await ops.buy(made, purchase);
      if (failure) return setError(failure);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="sheet-head">
        {chosen && !prefill && <button type="button" className="chip" onClick={() => setChosen(null)}>Voltar</button>}
        <h2 className="sheet-title" ref={heading} tabIndex={-1}>Comprei</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      {!chosen ? (
        <ItemSearch casaId={casa.id} onPick={pick} />
      ) : (
        <>
          <p className="meta">{chosen.name}</p>
          {!chosen.weighed && (
            <div className="field-row">
              <span className="lr-label" id={qtyLabel}>Quantidade</span>
              <button type="button" className="icon-btn" aria-label="Menos um" disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>−</button>
              <output className="stock-count" aria-labelledby={qtyLabel}>{quantity}</output>
              <button type="button" className="icon-btn" aria-label="Mais um" disabled={quantity >= MAX_QUANTITY} onClick={() => setQuantity(quantity + 1)}>+</button>
            </div>
          )}
          {(chosen.weighed || chosen.measure !== "count") && (
            <label className="field-row">
              <span className="lr-label">{contentLabel(chosen)}</span>
              <input className="desc-input" inputMode="numeric" autoComplete="off" value={content} onChange={(e) => setContent(e.target.value)} />
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="btn full" disabled={busy} onClick={() => void run(true)}>Comprei</button>
            {!existing(chosen) && <button type="button" className="btn ghost full" disabled={busy} onClick={() => void run(false)}>Adicionar sem comprar</button>}
          </div>
        </>
      )}
    </div>
  );
}

const contentLabel = (c: Buyable) =>
  c.weighed ? `${c.measure === "volume" ? "Volume" : "Peso"} comprado (${baseUnit[c.measure]})` : `Conteúdo de cada ${c.unitName} (${baseUnit[c.measure]})`;

/** The content field to start with: the weight suggested for a weighed item, the item's usual content otherwise. */
const initialContent = (item: Buyable, suggested: number) => (item.weighed ? (suggested > 0 ? String(suggested) : "") : String(item.unitContent));
