import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { appCtx, renderApp, casa } from "../test/fixtures";
import { Sidebar } from "./Sidebar";

const nav = () => screen.getByRole("navigation", { name: "Navegação" });
const labels = () => within(nav()).getAllByRole("link").map((a) => a.textContent);

describe("Sidebar", () => {
  it("links the destinations in order", () => {
    renderApp(<Sidebar onAdd={vi.fn()} />);
    expect(labels()).toEqual(["Lista", "Em casa", "Dieta"]);
    expect(within(nav()).getByRole("link", { name: "Em casa" }).getAttribute("href")).toBe("/em-casa");
  });

  it("has no Ajustes among the destinations", () => {
    renderApp(<Sidebar onAdd={vi.fn()} />);
    expect(within(nav()).queryByRole("link", { name: /Ajustes/ })).toBeNull();
  });

  it("marks only the current destination", () => {
    renderApp(<Sidebar onAdd={vi.fn()} />, appCtx(), "/em-casa");
    const current = within(nav()).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("href"))).toEqual(["/em-casa"]);
  });

  it("Comprei calls onAdd, and a reader does not get it", async () => {
    const onAdd = vi.fn();
    const { unmount } = renderApp(<Sidebar onAdd={onAdd} />);
    await userEvent.click(screen.getByRole("button", { name: "Comprei" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    unmount();
    renderApp(<Sidebar onAdd={onAdd} />, appCtx({ canEdit: false, casa: { ...casa, role: "reader" } }));
    expect(screen.queryByRole("button", { name: "Comprei" })).toBeNull();
  });

  it("the profile is the one way to Ajustes", () => {
    renderApp(<Sidebar onAdd={vi.fn()} />);
    const profile = screen.getByRole("link", { name: "Ajustes" });
    expect(profile.getAttribute("href")).toBe("/ajustes");
    expect(profile.textContent).toContain("Ana Souza");
  });

  it("shows the active casa and who it is shared with, and switches casa", async () => {
    const ctx = appCtx({ casas: [casa, { ...casa, id: 7, name: "Viagem" }] });
    renderApp(<Sidebar onAdd={vi.fn()} />, ctx);
    expect(screen.getByRole("button", { name: /Casa/ }).textContent).toContain("Casa");
    expect(screen.getByText("com Bia")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Casa/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Viagem/ }));
    expect(ctx.setCasaId).toHaveBeenCalledWith(7);
  });
});
