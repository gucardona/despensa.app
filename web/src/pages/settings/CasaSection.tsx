import { useState } from "react";
import { api } from "../../api/client";
import { useSettings } from "../../api/queries";
import type { Casa, Settings } from "../../api/types";
import { ListGroup } from "../../ui/ListGroup";
import { Segmented } from "../../ui/Segmented";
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

      <Forecast />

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

const PRESETS = [7, 15, 30];
const PERIOD_MAX = 90;
const SOURCES: { value: Settings["forecastSource"]; label: string }[] = [
  { value: "auto", label: "Automático" },
  { value: "consumption", label: "Consumo" },
  { value: "diet", label: "Dieta" },
];

/** The shopping period and the default forecast source: everyone sees them, only the owner changes them. */
function Forecast() {
  const { casa } = useApp();
  const owner = casa.role === "owner";
  const { data } = useSettings(casa.id);
  const save = useAction();
  const [other, setOther] = useState(false);
  const [text, setText] = useState<string | null>(null); // what is typed in "Outro"; null shows the saved period
  const [invalid, setInvalid] = useState("");
  const path = `/casas/${casa.id}/settings`;
  if (!data) return null;

  const custom = other || !PRESETS.includes(data.periodDays);
  const patch = (body: Partial<Settings>, done: string) => save.run(() => api.patch(path, body), done);

  async function saveOther(e: React.FormEvent) {
    e.preventDefault();
    const typed = text ?? String(data?.periodDays ?? "");
    const days = Number(typed);
    if (!/^\d+$/.test(typed.trim()) || days < 1 || days > PERIOD_MAX) return setInvalid(`Informe os dias do período, de 1 a ${PERIOD_MAX}.`);
    setInvalid("");
    await patch({ periodDays: days }, "Período salvo");
  }

  return (
    <>
      <section className="sec">
        <h2>Período da compra</h2>
        <p className="sub">Quantos dias a lista de compras cobre.</p>
        {!owner && <p className="sub">Só o dono da casa altera.</p>}
        <Segmented<string>
          label="Período da compra" disabled={!owner}
          value={custom ? "other" : String(data.periodDays)}
          onChange={(v) => {
            if (v === "other") { setOther(true); return; }
            setOther(false);
            setText(null);
            setInvalid("");
            void patch({ periodDays: Number(v) }, "Período salvo");
          }}
          options={[...PRESETS.map((d) => ({ value: String(d), label: String(d) })), { value: "other", label: "Outro" }]}
        />
        {custom && (
          <form className="field-row" onSubmit={(e) => void saveOther(e)}>
            <label htmlFor="period-days" className="lr-label">Dias do período</label>
            <input id="period-days" className="desc-input" inputMode="numeric" autoComplete="off" disabled={!owner} value={text ?? String(data.periodDays)} onChange={(e) => setText(e.target.value)} />
            {owner && <button type="submit" className="chip" disabled={save.busy}>Salvar período</button>}
          </form>
        )}
      </section>
      <section className="sec">
        <h2>Previsão padrão da casa</h2>
        <p className="sub">Automático usa o consumo medido quando houver, senão a dieta.</p>
        {!owner && <p className="sub">Só o dono da casa altera.</p>}
        <Segmented<Settings["forecastSource"]>
          label="Previsão padrão da casa" disabled={!owner} value={data.forecastSource}
          onChange={(v) => void patch({ forecastSource: v }, "Previsão padrão salva")} options={SOURCES}
        />
      </section>
      {(invalid || save.error) && <p className="error" role="alert">{invalid || save.error}</p>}
    </>
  );
}
