import { useState } from "react";
import { api } from "../../api/client";
import type { Member } from "../../api/types";
import { useApp } from "../../app/context";
import { useAction } from "../../hooks/useAction";
import { Segmented } from "../../ui/Segmented";
import { Sheet } from "../../ui/Sheet";

/** What the person can do with one member: the owner sets permissions and removes; anyone can leave. Closed while `member` is null. */
export function MemberSheet({ member, onClose }: { member: Member | null; onClose: () => void }) {
  return (
    <Sheet open={member !== null} onClose={onClose} label="Pessoa da casa">
      {member && <MemberForm key={member.userId} member={member} onClose={onClose} />}
    </Sheet>
  );
}

function MemberForm({ member, onClose }: { member: Member; onClose: () => void }) {
  const { user, casa } = useApp();
  const { run, busy, error } = useAction();
  const [role, setRole] = useState(member.role);
  const [confirm, setConfirm] = useState(false);
  const owner = casa.role === "owner";
  const isMe = member.userId === user.id;
  const canRemove = member.role !== "owner" && (owner || isMe);
  const path = `/casas/${casa.id}/members/${member.userId}`;

  return (
    <div>
      <div className="sheet-head">
        <h2 className="sheet-title">{member.name}{isMe && " (você)"}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>
      </div>
      <p className="meta">{member.email}</p>
      {owner && member.role !== "owner" && (
        <Segmented<"editor" | "reader">
          label="Permissão"
          value={role as "editor" | "reader"}
          onChange={async (r) => { if (await run(() => api.patch(path, { role: r }), "Permissão alterada")) setRole(r); }}
          options={[{ value: "editor", label: "Pode editar" }, { value: "reader", label: "Só leitura" }]}
        />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {canRemove && (
        <div className="actions">
          {confirm
            ? <button key="confirm" type="button" className="btn danger full" disabled={busy} onClick={(e) => e.detail < 2 && void run(() => api.del(path), isMe ? "Você saiu da casa" : "Pessoa removida").then((ok) => ok && onClose())}>{isMe ? "Confirmar saída" : "Confirmar remoção"}</button>
            : <button key="ask" type="button" className="btn ghost full" onClick={() => setConfirm(true)}>{isMe ? "Sair da casa" : "Remover"}</button>}
        </div>
      )}
    </div>
  );
}
