import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { appCtx, bodyOf, mockFetch, renderApp, casa } from "../../test/fixtures";
import { CasaSection } from "./CasaSection";

const writes = (f: ReturnType<typeof mockFetch>) => f.mock.calls.filter((c) => c[1]?.method && c[1].method !== "GET");
const bodyAt = (f: ReturnType<typeof mockFetch>, n = 0) => bodyOf(f, f.mock.calls.indexOf(writes(f)[n]));
const ok = () => mockFetch((u, init) => (init.method && init.method !== "GET" ? { body: {} } : u.endsWith("/settings") ? { body: { periodDays: 7, forecastSource: "auto" } } : { body: [] }));
const editor = () => appCtx({ casa: { ...casa, role: "editor" } });

describe("Casa screen", () => {
  it("renames the casa, only once the name changed", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    expect(screen.queryByRole("button", { name: "Salvar nome" })).toBeNull();
    await user.clear(screen.getByLabelText("Nome da casa"));
    await user.type(screen.getByLabelText("Nome da casa"), "Casa nova");
    await user.click(screen.getByRole("button", { name: "Salvar nome" }));
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/casas/1");
    expect(bodyAt(fetch)).toEqual({ name: "Casa nova" });
  });

  it("creates a new casa from a sheet and starts using it", async () => {
    const created = { ...casa, id: 9, name: "Viagem" };
    const ctx = appCtx();
    const fetch = mockFetch((_u, init) => (init.method === "POST" ? { status: 201, body: created } : { body: [] }));
    const user = userEvent.setup();
    renderApp(<CasaSection />, ctx);
    await user.click(screen.getByRole("button", { name: "Nova casa" }));
    await user.type(screen.getByLabelText("Nome da nova casa"), "Viagem");
    await user.click(screen.getByRole("button", { name: "Criar casa" }));
    await waitFor(() => expect(ctx.setCasaId).toHaveBeenCalledWith(9));
    expect(writes(fetch)[0][0]).toBe("/api/casas");
    expect(bodyAt(fetch)).toEqual({ name: "Viagem" });
  });

  it("shows the error of the API when creating, and keeps the sheet open", async () => {
    mockFetch((_u, init) => (init.method === "POST" ? { status: 400, body: { error: { code: "validation", message: "Dados inválidos", fields: { name: "obrigatório" } } } } : { body: [] }));
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(screen.getByRole("button", { name: "Nova casa" }));
    await user.type(screen.getByLabelText("Nome da nova casa"), "x");
    await user.click(screen.getByRole("button", { name: "Criar casa" }));
    expect(await screen.findByText("obrigatório")).toBeTruthy();
  });

  it("deletes the casa only after confirming", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(screen.getByRole("button", { name: "Excluir esta casa" }));
    expect(writes(fetch)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/casas/1");
    expect(writes(fetch)[0][1]!.method).toBe("DELETE");
  });

  it("warns when it is the only casa", () => {
    renderApp(<CasaSection />);
    expect(screen.getByText(/É a sua única casa/)).toBeTruthy();
  });

  it("someone who is not the owner cannot rename or delete", () => {
    renderApp(<CasaSection />, editor());
    expect((screen.getByLabelText("Nome da casa") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Excluir esta casa" })).toBeNull();
  });
});

describe("Casa screen: a double click is not a confirmation", () => {
  it("clicking Excluir esta casa twice fast does not delete anything", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.dblClick(screen.getByRole("button", { name: "Excluir esta casa" }));
    expect(writes(fetch)).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Confirmar exclusão" })).toBeTruthy();
  });
});

describe("Casa screen: forecast settings", () => {
  it("shows the period and the default source, with the hint", async () => {
    ok();
    renderApp(<CasaSection />);
    expect((await screen.findByRole("button", { name: "7" })).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Automático" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Automático usa o consumo medido quando houver, senão a dieta.")).toBeTruthy();
    expect(screen.queryByText("Só o dono da casa altera.")).toBeNull();
  });

  it("the owner picks a preset period", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(await screen.findByRole("button", { name: "15" }));
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(writes(fetch)[0][0]).toBe("/api/casas/1/settings");
    expect(writes(fetch)[0][1]!.method).toBe("PATCH");
    expect(bodyAt(fetch)).toEqual({ periodDays: 15 });
  });

  it("Outro takes a number from 1 to 90 and blocks anything else", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(await screen.findByRole("button", { name: "Outro" }));
    for (const bad of ["", "0", "91", "x", "1,5"]) {
      const input = screen.getByLabelText("Dias do período");
      await user.clear(input);
      if (bad) await user.type(input, bad);
      await user.click(screen.getByRole("button", { name: "Salvar período" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/de 1 a 90/);
    }
    expect(writes(fetch)).toHaveLength(0);
    await user.clear(screen.getByLabelText("Dias do período"));
    await user.type(screen.getByLabelText("Dias do período"), "10");
    await user.click(screen.getByRole("button", { name: "Salvar período" }));
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(bodyAt(fetch)).toEqual({ periodDays: 10 });
  });

  it("a period that is not a preset opens as Outro", async () => {
    mockFetch((u) => ({ body: u.endsWith("/settings") ? { periodDays: 10, forecastSource: "diet" } : [] }));
    renderApp(<CasaSection />);
    expect((await screen.findByRole("button", { name: "Outro" })).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Dias do período") as HTMLInputElement).value).toBe("10");
  });

  it("changing the default source posts it", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(await screen.findByRole("button", { name: "Dieta" }));
    await waitFor(() => expect(writes(fetch)).toHaveLength(1));
    expect(bodyAt(fetch)).toEqual({ forecastSource: "diet" });
  });

  it("shows a failed change in an alert", async () => {
    mockFetch((u, init) => (init.method === "PATCH" ? { status: 500, body: { error: { code: "x", message: "falhou" } } } : { body: u.endsWith("/settings") ? { periodDays: 7, forecastSource: "auto" } : [] }));
    const user = userEvent.setup();
    renderApp(<CasaSection />);
    await user.click(await screen.findByRole("button", { name: "30" }));
    expect((await screen.findByRole("alert")).textContent).toBe("falhou");
  });

  it("only the owner can change settings", async () => {
    const fetch = ok();
    const user = userEvent.setup();
    renderApp(<CasaSection />, editor());
    const thirty = (await screen.findByRole("button", { name: "30" })) as HTMLButtonElement;
    expect(thirty.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Consumo" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Outro" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText("Só o dono da casa altera.").length).toBeGreaterThan(0);
    await user.click(thirty);
    expect(writes(fetch)).toHaveLength(0);
  });
});
