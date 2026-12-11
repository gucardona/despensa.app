import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../api/client";
import { ListGroup, ListRow } from "../ui/ListGroup";
import { PasswordSheet } from "../features/account/PasswordSheet";
import { PageBar } from "../app/PageBar";
import { Segmented } from "../ui/Segmented";
import { useApp } from "../app/context";
import { useAction } from "../hooks/useAction";
import { setTheme, storedTheme, type Theme } from "../lib/theme";
import { browserStorage, forgetUser } from "../lib/cache";
import { MembersSection } from "./settings/MembersSection";
import { CasaSection } from "./settings/CasaSection";

/** Subjects of Ajustes, in the order of the index. `group` 0 has no title. */
export const SETTINGS_SECTIONS = [
  { id: "perfil", label: "Perfil", group: 0 },
  { id: "casa", label: "Casa", group: 1 },
  { id: "pessoas", label: "Pessoas", group: 1 },
  { id: "aparencia", label: "Aparência", group: 2 },
] as const;

const GROUP_TITLES = ["", "Casa", "App"];
/** Ids used by the old ?s= addresses that were renamed. */
const OLD_IDS: Record<string, string> = { conta: "perfil", membros: "pessoas" };

export function Settings() {
  const { user, casa } = useApp();
  const { section } = useParams();
  const [params] = useSearchParams();
  const old = params.get("s");
  if (old) return <Navigate to={`/ajustes/${OLD_IDS[old] ?? old}`} replace />;
  const current = SETTINGS_SECTIONS.find((s) => s.id === section);
  if (section && !current) return <Navigate to="/ajustes" replace />;

  return (
    <>
      <PageBar />
      <div className={`settings-layout ${current ? "has-section" : ""}`}>
        <nav className="settings-index" aria-label="Ajustes">
          {current ? <h2 className="page-title">Ajustes</h2> : <h1 className="page-title">Ajustes</h1>}
          {GROUP_TITLES.map((title, group) => (
            <section key={title || "perfil"}>
              {title && <h2 className="group-title">{title}</h2>}
              <ListGroup>
                {SETTINGS_SECTIONS.filter((s) => s.group === group).map((s) => (
                  <LinkRow key={s.id} to={`/ajustes/${s.id}`} label={s.label} value={s.id === "perfil" ? user.name : undefined} current={s.id === current?.id} />
                ))}
              </ListGroup>
            </section>
          ))}
          <SignOut />
        </nav>
        {!current && (
          // on a wide screen the right side shows the profile until a subject is chosen; on a phone it stays hidden
          <div className="settings-detail default">
            <h2 className="page-title">Perfil</h2>
            <Profile />
          </div>
        )}
        {current && (
          // a key resets the forms when the casa changes
          <div className="settings-detail" key={`${casa.id}-${current.id}`}>
            <Link className="back" to="/ajustes" aria-label="Voltar para Ajustes"><span aria-hidden="true">‹</span> Ajustes</Link>
            <h1 className="page-title">{current.label}</h1>
            <Screen id={current.id} />
          </div>
        )}
      </div>
    </>
  );
}

function LinkRow({ to, label, value, current }: { to: string; label: string; value?: ReactNode; current: boolean }) {
  return (
    <Link to={to} className="list-row" aria-current={current ? "page" : undefined}>
      <span className="lr-label">{label}</span>
      {value !== undefined && <>{" "}<span className="lr-value">{value}</span></>}
      <span className="lr-chevron" aria-hidden="true">›</span>
    </Link>
  );
}

function Screen({ id }: { id: (typeof SETTINGS_SECTIONS)[number]["id"] }) {
  switch (id) {
    case "perfil": return <Profile />;
    case "casa": return <CasaSection />;
    case "pessoas": return <MembersSection />;
    case "aparencia": return <Appearance />;
  }
}

const ROLE_TEXT = { owner: "você administra", editor: "você pode editar", reader: "só leitura" } as const;

function Profile() {
  const { user, casa } = useApp();
  const rename = useAction();
  const [name, setName] = useState(user.name);
  const [changing, setChanging] = useState(false);
  return (
    <div className="screen">
      <ListGroup>
        <form className="list-row" onSubmit={(e) => { e.preventDefault(); void rename.run(() => api.patch("/me", { name }), "Nome salvo"); }}>
          <label htmlFor="pname" className="lr-label">Seu nome</label>
          <input id="pname" className="desc-input" maxLength={60} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          {name.trim() !== user.name && <button type="submit" className="chip" disabled={rename.busy}>Salvar nome</button>}
        </form>
        <div className="list-row"><span className="lr-label">E-mail</span> <span className="lr-value">{user.email}</span></div>
        <ListRow id="row-password" label="Alterar senha" onClick={() => setChanging(true)} chevron />
        <div className="list-row"><span className="lr-label">Casa ativa</span> <span className="lr-value">{casa.name}, {ROLE_TEXT[casa.role]}</span></div>
      </ListGroup>
      {rename.error && <p className="error" role="alert">{rename.error}</p>}
      <PasswordSheet open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}

function Appearance() {
  const [theme, setThemeState] = useState<Theme>(storedTheme);
  return (
    <Segmented<Theme> label="Tema" value={theme} onChange={(t) => { setThemeState(t); setTheme(t); }}
      options={[{ value: "system", label: "Automático" }, { value: "light", label: "Claro" }, { value: "dark", label: "Escuro" }]} />
  );
}

function SignOut() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useApp();
  async function logout() {
    await api.post("/auth/logout").catch(() => undefined);
    forgetUser(browserStorage(), user.id);
    qc.clear();
    navigate("/login", { replace: true });
  }
  return (
    <ListGroup className="sign-out">
      <button type="button" className="list-row danger-row" onClick={() => void logout()}>Sair</button>
    </ListGroup>
  );
}
