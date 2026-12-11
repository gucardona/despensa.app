import { useState } from "react";
import { useItems } from "../api/queries";
import type { ItemDTO } from "../api/types";
import { useApp } from "../app/context";
import { PageBar } from "../app/PageBar";
import { ItemRow } from "../features/items/ItemRow";
import { ItemSheet } from "../features/items/ItemSheet";
import { categoryOrder } from "../lib/categories";
import { ListGroup } from "../ui/ListGroup";
import { Sheet } from "../ui/Sheet";

/** The "Em casa" destination: what is at home and how long it lasts; what ran out comes first. */
export function Pantry() {
  const { casa, canEdit, openAdd } = useApp();
  const { data, isPending, isError } = useItems(casa.id, true);
  const [showArchived, setShowArchived] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);

  const archived = (data ?? []).filter((i) => i.archived);
  const shown = (data ?? []).filter((i) => (i.archived ? showArchived : i.unitsAtHome > 0 || i.forecast.used !== ""));
  const out = shown.filter((i) => i.unitsAtHome <= 0);
  const categories = [...new Set(shown.filter((i) => i.unitsAtHome > 0).map((i) => i.category))].sort(categoryOrder);

  const section = (title: string, items: ItemDTO[]) => (
    <section className="sec" key={title}>
      <h2>{title}</h2>
      <ListGroup>{items.map((i) => <ItemRow key={i.id} item={i} onOpen={() => setOpenId(i.id)} />)}</ListGroup>
    </section>
  );

  return (
    <>
      <PageBar />
      <h1 className="page-title">Em casa</h1>
      {isPending && <p className="meta" role="status">Carregando…</p>}
      {isError && !data && <p className="error" role="alert">Sem conexão. Tente de novo.</p>}
      {data && shown.length === 0 && (
        <div className="empty">
          <p>O que vocês têm em casa e quanto dura.</p>
          {canEdit && <button type="button" className="btn" onClick={openAdd}>Adicionar item</button>}
        </div>
      )}
      {out.length > 0 && section("Acabou", out)}
      {categories.map((c) => section(c, shown.filter((i) => i.unitsAtHome > 0 && i.category === c)))}
      {archived.length > 0 && (
        <button type="button" className="chip" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Ocultar arquivados" : `Mostrar arquivados (${archived.length})`}
        </button>
      )}
      <Sheet open={openId !== null} onClose={() => setOpenId(null)} label="Item">
        {openId !== null && <ItemSheet itemId={openId} onClose={() => setOpenId(null)} />}
      </Sheet>
    </>
  );
}
