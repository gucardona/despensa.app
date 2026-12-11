import { useState } from "react";
import { api } from "../../api/client";
import type { MealDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { useAction } from "../../hooks/useAction";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Sheet } from "../../ui/Sheet";

const NAME_MAX = 40;

/** Renames or deletes a meal, or creates one (`"new"`). Closed while `meal` is null. */
export function MealSheet({ meal, onClose }: { meal: MealDTO | "new" | null; onClose: () => void }) {
  return (
    <Sheet open={meal !== null} onClose={onClose} label={meal === "new" ? "Nova refeição" : "Refeição"}>
      {meal && <MealForm key={meal === "new" ? "new" : meal.id} meal={meal} onClose={onClose} />}
    </Sheet>
  );
}

function MealForm({ meal, onClose }: { meal: MealDTO | "new"; onClose: () => void }) {
  const { casa } = useApp();
  const { run, busy, error } = useAction();
  const existing = meal === "new" ? null : meal;
  const [name, setName] = useState(existing?.name ?? "");
  const [invalid, setInvalid] = useState("");
  const base = `/casas/${casa.id}/meals`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const text = name.trim();
    if (text === "" || [...text].length > NAME_MAX) return setInvalid(`Informe o nome da refeição, até ${NAME_MAX} caracteres.`);
    setInvalid("");
    const ok = await run(() => (existing ? api.patch(`${base}/${existing.id}`, { name: text }) : api.post(base, { name: text })), existing ? "Refeição renomeada" : "Refeição criada");
    if (ok) onClose();
  }

  return (
    <form onSubmit={(e) => void save(e)}>
      <div className="sheet-head">
        <h2 className="sheet-title">{existing ? existing.name : "Nova refeição"}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      <label className="field-row">
        <span className="lr-label">Nome da refeição</span>
        <input className="desc-input" maxLength={NAME_MAX} autoComplete="off" data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {(invalid || error) && <p className="error" role="alert">{invalid || error}</p>}
      <div className="actions">
        <button type="submit" className="btn full" disabled={busy}>Salvar</button>
        {existing && (
          <>
            {existing.entries.length > 0 && <p className="meta">Os itens dessa refeição também saem da dieta.</p>}
            <ConfirmButton
              label="Excluir refeição" confirmLabel="Confirmar exclusão" className="btn ghost full" confirmClassName="btn danger full" disabled={busy}
              onConfirm={() => void run(() => api.del(`${base}/${existing.id}`), "Refeição excluída").then((ok) => ok && onClose())}
            />
          </>
        )}
      </div>
    </form>
  );
}
