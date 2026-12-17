import { Link } from "react-router";
import { useApp } from "./context";
import { CasaSwitcher } from "./CasaSwitcher";

/** Top of the screens: active casa and avatar. */
export function PageBar() {
  const { user } = useApp();
  return (
    <div className="bar">
      <CasaSwitcher />
      <Link className="avatar" to="/ajustes" aria-label="Ajustes">{user.name[0]?.toUpperCase()}</Link>
    </div>
  );
}
