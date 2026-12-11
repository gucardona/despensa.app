import { NavLink } from "react-router";
import { useApp } from "./context";
import { Icon } from "../ui/Icon";
import { navItems } from "./nav";

/** Phone navigation: a floating bar with the destinations and, apart from it, the + button. */
export function TabBar({ onAdd }: { onAdd: () => void }) {
  const { canEdit } = useApp();
  return (
    <nav className="tabbar" aria-label="Navegação">
      <div className="tabbar-pill">
        {navItems().map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}>
            <Icon name={item.icon} />
            <span className="tab-label">{item.label}</span>
          </NavLink>
        ))}
      </div>
      {canEdit && (
        <button type="button" className="fab" onClick={onAdd} aria-label="Comprei">
          <Icon name="plus" />
        </button>
      )}
    </nav>
  );
}
