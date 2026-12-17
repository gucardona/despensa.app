import { createContext, useContext } from "react";
import type { Casa, Member, User } from "../api/types";

export interface AppCtx {
  user: User;
  casa: Casa;
  casas: Casa[];
  setCasaId: (id: number) => void;
  members: Member[];
  canEdit: boolean;
  /** Opens "Comprei", the quick purchase sheet. Nothing is wired to it yet. */
  openAdd: () => void;
}

export const Ctx = createContext<AppCtx | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp used outside the Shell");
  return c;
}

export const firstName = (full: string) => full.split(" ")[0];
