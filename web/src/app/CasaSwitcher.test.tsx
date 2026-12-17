import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { appCtx, renderApp, casa } from "../test/fixtures";
import { CasaSwitcher } from "./CasaSwitcher";

const two = () => appCtx({ casas: [casa, { ...casa, id: 7, name: "Viagem" }] });

describe("CasaSwitcher", () => {
  it("shows the active casa and who it is shared with", () => {
    renderApp(<CasaSwitcher />, two());
    expect(screen.getByRole("button", { name: /Casa/ }).textContent).toContain("Casa");
    expect(screen.getByText("com Bia")).toBeTruthy();
  });

  it("opens a list of the casas, marks the current one and switches on tap", async () => {
    const ctx = two();
    renderApp(<CasaSwitcher />, ctx);
    await userEvent.click(screen.getByRole("button", { name: /Casa/ }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("button", { name: /Casa/ }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(within(sheet).getByRole("button", { name: /Viagem/ }));
    expect(ctx.setCasaId).toHaveBeenCalledWith(7);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("tells apart a casa that someone else owns when the names are the same", async () => {
    const ctx = appCtx({ casas: [casa, { ...casa, id: 7, role: "editor", ownerName: "Bia Lima" }] });
    renderApp(<CasaSwitcher />, ctx);
    await userEvent.click(screen.getByRole("button", { name: /Casa/ }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "Casa" })).toBeTruthy(); // yours: just the name
    expect(within(sheet).getByRole("button", { name: "Casa, de Bia" })).toBeTruthy();
  });

  it("with a single casa it is just a title, nothing to open", () => {
    renderApp(<CasaSwitcher />);
    expect(screen.queryByRole("button", { name: /Casa/ })).toBeNull();
    expect(screen.getByText("Casa")).toBeTruthy();
  });

  it("a casa that is only yours shows no 'com ...' label", () => {
    renderApp(<CasaSwitcher />, appCtx({ members: [appCtx().members[0]] }));
    expect(screen.queryByText(/^com /)).toBeNull();
  });
});
