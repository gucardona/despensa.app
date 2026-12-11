import type { IconName } from "../ui/Icon";

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

/** The destinations of the app. Ajustes is reached through the avatar. */
export function navItems(): NavItem[] {
  return [
    { to: "/", label: "Lista", icon: "list", end: true },
    { to: "/em-casa", label: "Em casa", icon: "home" },
    { to: "/dieta", label: "Dieta", icon: "bowl" },
  ];
}
