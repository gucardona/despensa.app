import { useEffect, useRef, useState } from "react";
import type { ItemDTO } from "../../api/types";
import { Segmented } from "../../ui/Segmented";
import { useItemOps } from "./useItemOps";

const MAX = 99;

/** Sets how many units are at home: a stepper, and "Usamos / Jogamos fora" when it goes down. */
export function StockSheet({ item, onBack, onDone }: { item: ItemDTO; onBack: () => void; onDone: () => void }) {
  const ops = useItemOps();
  const [units, setUnits] = useState(item.unitsAtHome);
  const [reason, setReason] = useState<"used" | "discarded">("used");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const lowering = units < item.unitsAtHome;
  const noun = item.weighed ? "Lotes em casa" : "Unidades em casa";
  const one = item.weighed ? "Um lote" : "Uma unidade";

  async function save() {
    setBusy(true);
    const ok = await ops.setStock(item, units, lowering ? reason : undefined);
    setBusy(false);
    if (ok) onDone();
  }

  return (
    <div>
      <div className="sheet-head">
        <button type="button" className="chip" onClick={onBack}>Voltar</button>
        <h2 className="sheet-title" ref={heading} tabIndex={-1}>Ajustar estoque</h2>
      </div>
      <p className="meta">{item.name}</p>
      <div className="field-row">
        <span className="lr-label" id="stock-label">{noun}</span>
        <button type="button" className="icon-btn" aria-label={`${one} a menos`} disabled={units <= 0} onClick={() => setUnits(units - 1)}>−</button>
        <output className="stock-count" aria-labelledby="stock-label">{units}</output>
        <button type="button" className="icon-btn" aria-label={`${one} a mais`} disabled={units >= MAX} onClick={() => setUnits(units + 1)}>+</button>
      </div>
      {lowering && (
        <>
          <p className="sheet-sub">O que aconteceu com elas?</p>
          <Segmented
            label="Motivo"
            value={reason}
            onChange={setReason}
            options={[{ value: "used", label: "Usamos" }, { value: "discarded", label: "Jogamos fora" }]}
          />
        </>
      )}
      <div className="actions">
        <button type="button" className="btn full" disabled={busy || units === item.unitsAtHome} onClick={() => void save()}>Salvar estoque</button>
      </div>
    </div>
  );
}
