import { useState } from "react";
import { firstName, useApp } from "./context";
import { OptionList } from "../ui/pickers";
import { Sheet } from "../ui/Sheet";

/** The active casa and who shares it; with more than one casa, tapping it opens the list to switch. */
export function CasaSwitcher() {
  const { user, casa, casas, setCasaId, members } = useApp();
  const [open, setOpen] = useState(false);
  const others = members.filter((m) => m.userId !== user.id).map((m) => firstName(m.name));
  const shared = others.length > 0 && <small>com {others.join(", ")}</small>;

  if (casas.length < 2) {
    return <div className="casa"><strong className="casa-name">{casa.name}</strong>{shared}</div>;
  }
  return (
    <div className="casa">
      <button type="button" className="casa-btn" aria-label={`Casa: ${casa.name}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="casa-name">{casa.name}</span>
        <span className="casa-caret" aria-hidden="true">▾</span>
      </button>
      {shared}
      <Sheet open={open} onClose={() => setOpen(false)} label="Trocar de casa">
        <div className="sheet-head">
          <h2 className="sheet-title">Casas</h2>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Fechar">✕</button>
        </div>
        <OptionList options={casas.map((w) => ({ value: w.id, label: w.role === "owner" ? w.name : `${w.name}, de ${firstName(w.ownerName)}` }))} value={casa.id} onPick={(id) => { setCasaId(id); setOpen(false); }} />
      </Sheet>
    </div>
  );
}
