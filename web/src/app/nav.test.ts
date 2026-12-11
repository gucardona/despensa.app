import { describe, expect, it } from "vitest";
import { navItems } from "./nav";

describe("navItems", () => {
  it("lists Lista, Em casa and Dieta, in that order, with their paths and icons", () => {
    expect(navItems()).toEqual([
      { to: "/", label: "Lista", icon: "list", end: true },
      { to: "/em-casa", label: "Em casa", icon: "home" },
      { to: "/dieta", label: "Dieta", icon: "bowl" },
    ]);
  });

  it("never links to Ajustes: it is reached through the avatar", () => {
    expect(navItems().map((i) => i.to)).not.toContain("/ajustes");
  });
});
