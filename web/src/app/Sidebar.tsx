import { Link, NavLink } from "react-router";
import { useApp } from "./context";
import { Icon } from "../ui/Icon";
import { navItems } from "./nav";
import { CasaSwitcher } from "./CasaSwitcher";

/** Desktop navigation: casa on top, destinations, the "Comprei" button and the profile, which leads to Ajustes. */
export function Sidebar({ onAdd }: { onAdd: () => void }) {
  const { user, canEdit } = useApp();
  return (
    <aside className="sidebar" aria-label="Barra lateral">
      <CasaSwitcher />
      <nav aria-label="Navegação">
        {navItems().map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}>
            <Icon name={item.icon} />
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="grow" />
      {canEdit && (
        <button type="button" className="btn add" onClick={onAdd}>
          <Icon name="plus" />
          Comprei
        </button>
      )}
      <Link className="profile" to="/ajustes" aria-label="Ajustes">
        <span className="avatar">{user.name[0]?.toUpperCase()}</span>
        <span>{user.name}<small>Ajustes</small></span>
      </Link>
    </aside>
  );
}
