import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { appCtx, renderApp, casa } from "../test/fixtures";
import { TabBar } from "./TabBar";

const nav = () => screen.getByRole("navigation", { name: "Navegação" });
const labels = () => within(nav()).getAllByRole("link").map((a) => a.textContent);

describe("TabBar", () => {
  it("links the destinations in order", () => {
    renderApp(<TabBar onAdd={vi.fn()} />);
    expect(labels()).toEqual(["Lista", "Em casa", "Dieta"]);
    expect(within(nav()).getByRole("link", { name: "Dieta" }).getAttribute("href")).toBe("/dieta");
  });

  it("the + button is Comprei", async () => {
    const onAdd = vi.fn();
    renderApp(<TabBar onAdd={onAdd} />);
    await userEvent.click(screen.getByRole("button", { name: "Comprei" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("a reader has no + button", () => {
    renderApp(<TabBar onAdd={vi.fn()} />, appCtx({ canEdit: false, casa: { ...casa, role: "reader" } }));
    expect(screen.queryByRole("button", { name: "Comprei" })).toBeNull();
  });

  it("marks only the current destination", () => {
    renderApp(<TabBar onAdd={vi.fn()} />, appCtx(), "/dieta");
    const current = within(nav()).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("href"))).toEqual(["/dieta"]);
  });
});
