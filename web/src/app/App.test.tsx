import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { ana, members, mockFetch, casa } from "../test/fixtures";

function renderAt(route: string) {
  vi.stubGlobal("EventSource", class { onmessage = null; close() {} });
  mockFetch((url) => {
    if (url === "/api/me") return { body: { user: ana, casas: [casa] } };
    if (url.endsWith("/members")) return { body: members };
    return { body: [] };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[route]}><App /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("App routes", () => {
  it.each([
    ["/", "Lista"],
    ["/em-casa", "Em casa"],
    ["/dieta", "Dieta"],
  ])("%s shows the page titled %s", async (route, title) => {
    renderAt(route);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
  });

  it("an unknown address lands on Lista", async () => {
    renderAt("/lancamentos");
    expect(await screen.findByRole("heading", { level: 1, name: "Lista" })).toBeTruthy();
  });
});
