import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../api/client";
import { useItem } from "../../api/queries";
import type { ForecastDTO, ItemDTO, ItemView, UnitDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { useAction } from "../../hooks/useAction";
import { formatDay } from "../../lib/dates";
import { formatAmount, itemLine } from "../../lib/measure";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Segmented } from "../../ui/Segmented";
import { StockSheet } from "./StockSheet";
import { useItemOps } from "./useItemOps";

type Source = "default" | "auto" | "consumption" | "diet";

/** The content of the item sheet: forecasts, stock, history and the item's own settings. */
export function ItemSheet({ itemId, onClose }: { itemId: number; onClose: () => void }) {
  const { data: item, isError, error, isFetching } = useItem(useApp().casa.id, itemId);
  const [view, setView] = useState<"detail" | "stock">("detail");

  // offline the cached copy is enough; a 404 means the item is gone even if a list still had it
  if (isError && (!item || (error instanceof ApiError && error.status === 404)))
    return (
      <div>
        <p className="error" role="alert">Item não encontrado</p>
        <div className="actions"><button type="button" className="btn ghost full" onClick={onClose}>Fechar</button></div>
      </div>
    );
  if (!item) return <p className="meta" role="status">Carregando…</p>;
  if (view === "stock") return <StockSheet item={item} onBack={() => setView("detail")} onDone={() => setView("detail")} />;
  return <Detail item={item} loading={isFetching} onClose={onClose} onStock={() => setView("stock")} />;
}

const rate = (item: ItemDTO, r: number | null, none: string, lead: string) => (r === null ? none : `${lead} ${formatAmount(item.measure, r)} por dia`);

function Detail({ item, loading, onClose, onStock }: { item: ItemView; loading: boolean; onClose: () => void; onStock: () => void }) {
  const { casa, canEdit } = useApp();
  const ops = useItemOps();
  const save = useAction();
  const path = `/casas/${casa.id}/items/${item.id}`;
  const f: ForecastDTO = item.forecast;
  const source: Source = item.forecastSource ?? "default";
  const hasStock = item.unitsAtHome > 0;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <div>
      <div className="sheet-head">
        <h2 className="sheet-title" ref={heading} tabIndex={-1} data-autofocus>{item.name}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      <p className="meta">{itemLine(item)}</p>

      <p className="sheet-sub">Previsão</p>
      <div className="field-row stacked"><span className="lr-label">{rate(item, f.dietRate, "Sem dieta para este item", "Pela dieta")}</span></div>
      <div className="field-row stacked"><span className="lr-label">{rate(item, f.measuredRate, "Ainda medindo", "Pelo consumo")}</span></div>
      {f.used && <p className="meta">Usando {f.used === "diet" ? "a dieta" : "o consumo"}.</p>}
      {canEdit && (
        <>
          <p className="sheet-sub">Previsão deste item</p>
          <Segmented<Source>
            label="Previsão deste item"
            value={source}
            onChange={(v) => void save.run(() => api.patch(path, { forecastSource: v === "default" ? null : v }))}
            options={[
              { value: "default", label: "Padrão da casa" },
              { value: "auto", label: "Automático" },
              { value: "consumption", label: "Consumo" },
              { value: "diet", label: "Dieta" },
            ]}
          />
        </>
      )}

      {canEdit && (
        <div className="actions">
          <button type="button" className="btn ghost full" onClick={onStock}>Ajustar estoque</button>
          {hasStock && <button type="button" className="btn ghost full" onClick={() => void ops.finish(item, true)}>Acabou ontem</button>}
          <button type="button" className="btn ghost full" onClick={() => void ops.addToList(item)}>Adicionar à lista</button>
        </div>
      )}

      <p className="sheet-sub">Histórico</p>
      {item.history === null ? (
        <p className="meta">{loading ? "Carregando…" : "Histórico indisponível sem conexão."}</p>
      ) : item.history.length === 0 ? (
        <p className="meta">Nenhuma unidade ainda.</p>
      ) : (
        <ul className="history">{item.history.map((u) => <li key={u.id}>{unitText(item, u)}</li>)}</ul>
      )}

      {canEdit && <Settings item={item} />}

      {canEdit && (
        <div className="actions">
          <button type="button" className="btn ghost full" onClick={() => void save.run(() => api.patch(path, { archived: !item.archived })).then((ok) => ok && onClose())}>
            {item.archived ? "Restaurar" : "Arquivar"}
          </button>
          {item.history?.length === 0 && (
            <ConfirmButton
              label="Excluir item"
              confirmLabel="Confirmar exclusão"
              className="btn danger full"
              onConfirm={() => void save.run(() => api.del(path)).then((ok) => ok && onClose())}
            />
          )}
        </div>
      )}
      {save.error && <p className="error" role="alert">{save.error}</p>}
    </div>
  );
}

const origins: Record<string, string> = { purchase: "Compra", initial: "Estoque inicial" };
const endings: Record<string, string> = { used: "usado", discarded: "jogado fora", adjusted: "ajustado" };

function unitText(item: ItemDTO, u: UnitDTO): string {
  const start = `${origins[u.origin] ?? u.origin} em ${formatDay(u.acquiredOn)} · ${formatAmount(item.measure, u.content)}`;
  if (!u.finishedOn) return `${start} · em casa`;
  return `${start} · acabou em ${formatDay(u.finishedOn)}${u.endReason ? ` (${endings[u.endReason] ?? u.endReason})` : ""}`;
}

/** The note, unit name, content and yield of the item; sends only what changed. */
function Settings({ item }: { item: ItemDTO }) {
  const { casa } = useApp();
  const { run, busy, error } = useAction();
  const [invalid, setInvalid] = useState("");
  const [note, setNote] = useState(item.note);
  const [unitName, setUnitName] = useState(item.unitName);
  const [content, setContent] = useState(String(item.unitContent));
  const [yieldPct, setYieldPct] = useState(item.yieldBp === null ? "" : String(item.yieldBp / 100));

  const patch: Record<string, unknown> = {};
  let problem = "";
  if (note !== item.note) patch.note = note;
  if (unitName.trim() !== item.unitName) {
    if (unitName.trim() === "") problem = "Informe o nome da unidade.";
    patch.unitName = unitName.trim();
  }
  if (content !== String(item.unitContent)) {
    const n = Number(content);
    if (!Number.isInteger(n) || n <= 0) problem ||= "O conteúdo da unidade deve ser um número maior que zero.";
    patch.unitContent = n;
  }
  const pct = Number(yieldPct.trim().replace(",", "."));
  const bp = yieldPct.trim() === "" ? null : Math.round(pct * 100);
  if (bp !== item.yieldBp) {
    if (bp !== null && !Number.isFinite(pct)) problem ||= "O rendimento deve ser um número.";
    else if (bp !== null && bp < 10000) problem ||= "O rendimento deve ser de pelo menos 100%.";
    patch.yieldBp = bp;
  }
  const dirty = Object.keys(patch).length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    setInvalid(problem);
    if (problem) return;
    void run(() => api.patch(`/casas/${casa.id}/items/${item.id}`, patch), "Item salvo");
  }

  return (
    <form onSubmit={submit}>
      <p className="sheet-sub">Detalhes</p>
      <div className="field-row">
        <label htmlFor="it-note" className="lr-label">Observação</label>
        <input id="it-note" className="desc-input" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="field-row">
        <label htmlFor="it-unit" className="lr-label">Unidade de compra</label>
        <input id="it-unit" className="desc-input" value={unitName} onChange={(e) => setUnitName(e.target.value)} />
      </div>
      {item.measure !== "count" && (
        <div className="field-row">
          <label htmlFor="it-content" className="lr-label">{`Conteúdo da unidade (${item.measure === "mass" ? "g" : "ml"})`}</label>
          <input id="it-content" className="desc-input" inputMode="numeric" value={content} onChange={(e) => setContent(e.target.value.replace(/\D/g, ""))} />
        </div>
      )}
      <div className="field-row">
        <label htmlFor="it-yield" className="lr-label">Rendimento (%)</label>
        <input id="it-yield" className="desc-input" inputMode="decimal" placeholder="sem rendimento" value={yieldPct} onChange={(e) => setYieldPct(e.target.value)} />
      </div>
      {(invalid || error) && <p className="error" role="alert">{invalid || error}</p>}
      {dirty && <div className="actions"><button type="submit" className="btn full" disabled={busy}>Salvar</button></div>}
    </form>
  );
}
