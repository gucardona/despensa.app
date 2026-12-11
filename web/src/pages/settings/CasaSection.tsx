import { useState } from "react";
import { api } from "../../api/client";
import type { Casa } from "../../api/types";
import { ListGroup } from "../../ui/ListGroup";
import { Sheet } from "../../ui/Sheet";
import { useApp } from "../../app/context";
import { useAction } from "../../hooks/useAction";

export function CasaSection() {
  const { casa, casas } = useApp();
  const owner = casa.role === "owner";
  const rename = useAction();
  const remove = useAction();
  const [name, setName] = useState(casa.name);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div className="screen">
      <ListGroup>
        <form className="list-row" onSubmit={(e) => { e.preventDefault(); void rename.run(() => api.patch(`/casas/${casa.id}`, { name }), "Nome da casa salvo"); }}>
          <label htmlFor="wname" className="lr-label">Nome da casa</label>
          <input id="wname" className="desc-input" value={name} disabled={!owner} onChange={(e) => setName(e.target.value)} />
          {owner && name.trim() !== casa.name && <button type="submit" className="chip" disabled={rename.busy}>Salvar nome</button>}
        </form>
      </ListGroup>
      {rename.error && <p className="error" role="alert">{rename.error}</p>}

      <button type="button" className="btn ghost full" onClick={() => setCreating(true)}>Nova casa</button>
      <Sheet open={creating} onClose={() => setCreating(false)} label="Nova casa">
        {creating && <NewCasa onClose={() => setCreating(false)} />}
      </Sheet>

      {owner && (
        <>
          <ListGroup className="sign-out">
            {confirmDelete
              ? <button key="confirm" type="button" className="list-row danger-row" disabled={remove.busy} onClick={(e) => e.detail < 2 && void remove.run(() => api.del(`/casas/${casa.id}`))}>Confirmar exclusão</button>
              : <button key="ask" type="button" className="list-row danger-row" onClick={() => setConfirmDelete(true)}>Excluir esta casa</button>}
          </ListGroup>
          <p className="muted lead">Apaga a despensa, a dieta e a lista para todos os membros. Não dá para desfazer.{casas.length === 1 && " É a sua única casa."}</p>
          {remove.error && <p className="error" role="alert">{remove.error}</p>}
        </>
      )}
    </div>
  );
}

function NewCasa({ onClose }: { onClose: () => void }) {
  const { setCasaId } = useApp();
  const { run, busy, error } = useAction();
  const [name, setName] = useState("");

  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      let created: Casa | undefined;
      const ok = await run(async () => { created = await api.post<Casa>("/casas", { name }); }, "Casa criada");
      if (ok && created) { setCasaId(created.id); onClose(); }
    }}>
      <div className="sheet-head">
        <h2 className="sheet-title">Nova casa</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      <div className="field-row">
        <label htmlFor="nw-name" className="lr-label">Nome</label>
        <input id="nw-name" className="desc-input" aria-label="Nome da nova casa" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="submit" className="btn full" disabled={busy || !name.trim()}>Criar casa</button></div>
    </form>
  );
}
