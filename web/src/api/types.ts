// Mirrors the API contract (docs/superpowers/specs/2026-12-11-despensa-v1-design.md).

export type Role = "owner" | "editor" | "reader";

export interface User {
  id: number;
  name: string;
  email: string;
}

export interface Casa {
  id: number;
  name: string;
  role: Role;
  ownerName: string;
}

export interface Me {
  user: User;
  casas: Casa[];
}

export interface Member {
  userId: number;
  name: string;
  email: string;
  role: Role;
}
