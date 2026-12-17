import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { appCtx, renderApp, casa } from "../test/fixtures";
import { PageBar } from "./PageBar";

describe("PageBar", () => {
  it("shows the active casa, who it is shared with, and the user's initial", () => {
    renderApp(<PageBar />);
    expect(screen.getByText("Casa")).toBeTruthy();
    expect(screen.getByText("com Bia")).toBeTruthy();
    const avatar = screen.getByRole("link", { name: "Ajustes" });
    expect(avatar.textContent).toBe("A");
    expect(avatar.getAttribute("href")).toBe("/ajustes");
  });

  it("a casa that is only yours shows no 'com ...' label", () => {
    renderApp(<PageBar />, appCtx({ members: [appCtx().members[0]] }));
    expect(screen.queryByText(/^com /)).toBeNull();
  });

  it("switches casa through the list that the casa name opens", async () => {
    const ctx = appCtx({ casas: [casa, { ...casa, id: 7, name: "Viagem" }] });
    renderApp(<PageBar />, ctx);
    await userEvent.click(screen.getByRole("button", { name: /Casa/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Viagem/ }));
    expect(ctx.setCasaId).toHaveBeenCalledWith(7);
  });
});
