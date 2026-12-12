import { useId, useState } from "react";
import { useCatalogSearch } from "../../api/queries";
import type { ItemPick } from "../../api/types";
import { fold } from "../../lib/fold";
import { itemLine } from "../../lib/measure";

/** One search box over the casa's items, the built-in catalog and "Criar “texto”"; the parent decides what a pick does. */
export function ItemSearch({ casaId, onPick, placeholder = "Buscar item", autoFocus = true }: { casaId: number; onPick: (pick: ItemPick) => void; placeholder?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const text = q.trim();
  const { data, current, offline } = useCatalogSearch(casaId, q);
  const found = current ? data : undefined; // rows only for the text as typed now: never a previous query's, never "Criar" before the answer

  const rows: { key: string; label: string; meta?: string; pick: ItemPick }[] = [];
  for (const item of found?.items ?? []) rows.push({ key: `i${item.id}`, label: item.name, meta: item.archived ? "Arquivado" : itemLine(item), pick: { item } });
  for (const entry of found?.catalog ?? []) rows.push({ key: `c${entry.key}`, label: entry.name, meta: entry.category, pick: { entry } });
  const exists = (found?.items ?? []).some((i) => fold(i.name) === fold(text));
  if (current && !exists && !offline) rows.push({ key: "create", label: `Criar “${text}”`, pick: { create: text } });
  const at = Math.min(active, rows.length - 1);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (rows.length === 0) return;
      e.preventDefault();
      setActive((at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === "Enter" && rows[at]) {
      e.preventDefault();
      onPick(rows[at].pick);
    }
  }

  return (
    <div className="item-search">
      <input
        className="search"
        role="combobox"
        aria-label="Buscar item"
        aria-expanded={rows.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={rows[at] ? `${id}-${rows[at].key}` : undefined}
        aria-autocomplete="list"
        placeholder={placeholder}
        autoComplete="off"
        // biome-ignore lint/a11y/noAutofocus: the box is what the sheet opens for
        autoFocus={autoFocus}
        data-autofocus={autoFocus || undefined}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="meta" role="status">{offline ? "Sem conexão: só os itens que já estão na casa." : text !== "" && !current ? "Buscando…" : ""}</div>
      <div id={`${id}-list`} role="listbox" aria-label="Resultados" className="list-group">
        {rows.map((r, i) => (
          <button key={r.key} id={`${id}-${r.key}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} className="row search-row" onClick={() => onPick(r.pick)}>
            <span className="desc">{r.label}</span>
            {r.meta && <span className="meta">{r.meta}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
