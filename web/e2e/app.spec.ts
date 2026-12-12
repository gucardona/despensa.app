import { expect, test, type Browser, type Page } from "@playwright/test";

// Each test creates new users: unique emails avoid depending on execution order.
const unique = (name: string) => `${name.toLowerCase()}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`;
const password = "senha-de-teste-123";
// Sign-up is rate limited per IP (10 per 15 minutes) and every test here signs up, so each browser context
// gets its own address; the server trusts X-Forwarded-For from loopback.
const fakeIP = () => ({ "X-Forwarded-For": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` });
test.beforeEach(async ({ context }) => context.setExtraHTTPHeaders(fakeIP()));

const inviteCode = "e2e-invite-code"; // same value as DESPENSA_INVITE_CODE in playwright.config.ts

async function signUp(page: Page, name: string, email = unique(name), code = inviteCode) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/); // without a session, it lands on the login
  // the toggle only shows once the server has said how sign-up works, so the field decision below is stable
  await page.getByRole("button", { name: "Criar uma conta" }).click();
  await page.getByLabel("Como você gostaria de ser chamado?").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByLabel("Repita a senha").fill(password);
  // the very first account of a fresh database needs no code; every later one does
  const codeField = page.getByLabel("Código de convite");
  if (await codeField.count()) await codeField.fill(code);
  await page.getByRole("button", { name: "Criar conta" }).click();
  return email;
}

/** The title of the first destination, which the app opens on. */
const lista = (page: Page) => page.getByRole("heading", { level: 1, name: "Lista" });

/** signUp, then waits for the Lista page. */
async function signUpAndEnter(page: Page, name: string) {
  const email = await signUp(page, name);
  await expect(lista(page)).toBeVisible();
  return email;
}

test("sign up and see the three destinations", async ({ page }) => {
  await signUpAndEnter(page, "Ana");
  const nav = page.getByRole("navigation", { name: "Navegação" });
  await expect(nav.getByRole("link")).toHaveText([/Lista/, /Em casa/, /Dieta/]);
  await nav.getByRole("link", { name: "Em casa" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Em casa" })).toBeVisible();
  await nav.getByRole("link", { name: "Dieta" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dieta" })).toBeVisible();
});

test("session: sign out and back in, with a wrong password rejected", async ({ page }) => {
  const email = await signUpAndEnter(page, "Caio");
  await page.getByRole("link", { name: "Ajustes" }).first().click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill("errada-errada");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByText("E-mail ou senha incorretos")).toBeVisible();

  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(lista(page)).toBeVisible();
});

// browser.newContext() does not inherit the project's device settings, so pass them along (otherwise the mobile project would run these on a desktop viewport)
async function newPage(browser: Browser) {
  const context = await browser.newContext({ ...test.info().project.use, extraHTTPHeaders: fakeIP() });
  return context.newPage();
}

// Two people, each in their own browser, in Ana's casa (Bia is an editor).
async function pairUp(browser: Browser) {
  const ana = await newPage(browser);
  const bia = await newPage(browser);
  await signUpAndEnter(ana, "Ana");
  const biaEmail = await signUpAndEnter(bia, "Bia");

  // Ana invites Bia as an editor, through her own session's API
  const me = await (await ana.request.get("/api/me")).json();
  const casaId = me.casas[0].id;
  const invite = await ana.request.post(`/api/casas/${casaId}/members`, { data: { email: biaEmail, role: "editor" } });
  expect(invite.status()).toBe(201);

  // Bia reloads, sees Ana's casa in the selector and starts using it
  await bia.reload();
  const biaCasas = await (await bia.request.get("/api/me")).json();
  const shared = biaCasas.casas.find((c: { ownerName: string }) => c.ownerName.startsWith("Ana"));
  await bia.locator("button[aria-label^=Casa]:visible").click(); // the other layout's switcher is in the DOM but hidden
  await bia.getByRole("dialog").getByRole("button", { name: new RegExp(`, de ${shared.ownerName.split(" ")[0]}`) }).click();
  await ana.reload();
  await expect(ana.locator("small:visible", { hasText: /com Bia/ })).toHaveCount(1); // the casa label also exists, hidden, in the other layout
  return { ana, bia, casaId };
}

test("real time: a casa renamed by one person shows up for the other without reloading", async ({ browser }) => {
  const { ana, bia, casaId } = await pairUp(browser);
  const renamed = await ana.request.patch(`/api/casas/${casaId}`, { data: { name: "Casa da praia" } });
  expect(renamed.status()).toBe(200);
  // Bia does not reload: SSE updates the screen
  await expect(bia.locator(".casa-name:visible")).toHaveText(/Casa da praia/, { timeout: 10_000 });
});

test("real time: two tabs of the same person stay in sync without reloading", async ({ page }) => {
  await signUpAndEnter(page, "Olga");
  const other = await page.context().newPage(); // same session, a second tab
  await other.goto("/");
  await expect(lista(other)).toBeVisible();
  const switcher = other.locator("button[aria-label^=Casa]:visible"); // only a button with more than one casa; the other layout's copy is hidden

  // a casa created in one tab shows up in the other's switcher
  await page.goto("/ajustes/casa");
  await page.getByRole("button", { name: "Nova casa" }).click();
  await page.getByLabel("Nome da nova casa").fill("Viagem");
  await page.getByRole("button", { name: "Criar casa" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(switcher).toHaveCount(1);

  // deleting the casa the other tab is looking at moves that tab to another one
  await switcher.click();
  await other.getByRole("dialog").getByRole("button", { name: "Viagem" }).click();
  await page.getByRole("button", { name: "Excluir esta casa" }).click();
  await page.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(switcher).toHaveCount(0); // back to a single casa: nothing to switch to
  await expect(other.locator(".casa-name:visible")).toHaveText("Pessoal");
  await expect(other.getByText(/Não foi possível carregar/)).toHaveCount(0);
});

test("sign-in works from the keyboard alone", async ({ page }) => {
  const email = await signUpAndEnter(page, "Kleber");
  await page.getByRole("link", { name: "Ajustes" }).first().click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.keyboard.press("Enter");
  await expect(lista(page)).toBeVisible();
});

test("layout follows the viewport: bottom nav on a phone, sidebar on a desktop", async ({ page, isMobile }) => {
  await signUpAndEnter(page, "Lia");
  const bottomNav = page.locator("nav.tabbar");
  const sidebar = page.locator("aside.sidebar");
  if (isMobile) {
    await expect(bottomNav).toBeVisible();
    await expect(sidebar).toBeHidden();
  } else {
    await expect(sidebar).toBeVisible();
    await expect(bottomNav).toBeHidden();
  }
});

test("invite code: a wrong code is refused, the right one creates the account", async ({ page }) => {
  await signUpAndEnter(page, "Dona"); // makes sure an account exists, so the next sign-ups need the code
  await page.getByRole("link", { name: "Ajustes" }).first().click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await signUp(page, "Intruso", unique("Intruso"), "not-the-right-code");
  await expect(page.getByText("O cadastro está fechado. Peça um convite.")).toBeVisible();
  await expect(lista(page)).toBeHidden();

  // same form, now with the right code
  await page.getByLabel("Código de convite").fill(inviteCode);
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(lista(page)).toBeVisible();
});

test("navigation: three destinations, one way to Ajustes, and the Comprei button", async ({ page }) => {
  await signUpAndEnter(page, "Nina");
  const nav = page.getByRole("navigation", { name: "Navegação" });
  await expect(nav.getByRole("link")).toHaveText([/Lista/, /Em casa/, /Dieta/]);
  await expect(page.locator(".casa-name:visible")).toHaveCount(1); // one casa switcher per layout, the other is hidden
  await expect(page.getByRole("link", { name: "Ajustes" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Comprei" })).toBeVisible();

  await page.getByRole("link", { name: "Ajustes" }).click();
  await expect(page).toHaveURL(/\/ajustes/);
});

test("a 360px phone: three tabs, labels do not overlap, nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signUpAndEnter(page, "Rui");
  const tabs = page.locator("nav.tabbar .tab-label");
  await expect(tabs).toHaveCount(3);
  const boxes = await tabs.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right })));
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].left, `tab ${i} starts after tab ${i - 1} ends`).toBeGreaterThanOrEqual(boxes[i - 1].right);
  for (const path of ["/", "/em-casa", "/dieta"]) {
    await page.goto(path);
    await expect(page.locator("nav.tabbar")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});

test("unknown and old addresses land on Lista, and inviting someone who has no account says so", async ({ page }) => {
  await signUpAndEnter(page, "Iara");
  await page.goto("/lancamentos");
  await expect(lista(page)).toBeVisible();

  await page.goto("/ajustes?s=membros");
  await expect(page).toHaveURL(/\/ajustes\/pessoas$/);
  await page.getByRole("button", { name: "Convidar alguém" }).click();
  await page.getByLabel("E-mail do convidado").fill("ninguem@example.com");
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
});

test("no Ajustes screen scrolls sideways, even with a long casa name", async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 900, height: 800 });
  await signUpAndEnter(page, "Jair");
  const long = "UmNomeMuitoLongoSemEspacosParaTestarOTransbordoDaLista".repeat(1);
  await page.evaluate(async (name) => {
    const j = async (u: string, m = "GET", b?: unknown) => (await fetch(u, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json();
    const c = (await j("/api/me")).casas[0].id;
    await j(`/api/casas/${c}`, "PATCH", { name });
  }, long);
  for (const section of ["perfil", "casa", "pessoas", "aparencia"]) {
    await page.goto(`/ajustes/${section}`);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), section).toBeLessThanOrEqual(0);
  }
});

test("a real double click on Excluir does not confirm the deletion", async ({ page }) => {
  await signUpAndEnter(page, "Eva");
  await page.goto("/ajustes/casa");
  await page.getByRole("button", { name: "Excluir esta casa" }).dblclick();
  await expect(page.getByRole("button", { name: "Confirmar exclusão" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Casa" })).toBeVisible();
});

test("you can change your own name, and it shows everywhere", async ({ page }) => {
  await signUpAndEnter(page, "Lia");
  await page.goto("/ajustes/perfil");
  await page.getByLabel("Seu nome").fill("Lia Maria");
  await page.getByLabel("Seu nome").focus();
  const row = await page.locator("form.list-row").boundingBox();
  const group = await page.locator(".settings-detail .list-group").boundingBox();
  // the focus ring sits 4px outside the row and is 2px wide: it must keep clear of the edge of the white block (6px, and as much air as on the sides)
  expect(row!.y - group!.y).toBeGreaterThanOrEqual(16);
  await page.getByRole("button", { name: "Salvar nome" }).click();
  await expect(page.getByRole("button", { name: "Salvar nome" })).toBeHidden();
  await page.reload();
  await expect(page.getByLabel("Seu nome")).toHaveValue("Lia Maria");
});

test("a person changes the provisional password and signs in with the new one", async ({ page }) => {
  const email = await signUpAndEnter(page, "Nina");
  await page.goto("/ajustes/perfil");
  await page.getByRole("button", { name: /Alterar senha/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Senha atual", { exact: true }).fill("errada-errada");
  await sheet.getByLabel("Nova senha", { exact: true }).fill("minha-senha-nova");
  await sheet.getByLabel("Repetir a nova senha").fill("minha-senha-nova");
  await sheet.getByRole("button", { name: "Alterar senha" }).click();
  await expect(sheet.getByRole("alert")).toBeVisible(); // wrong current password: the sheet stays open

  await sheet.getByLabel("Senha atual", { exact: true }).fill(password);
  await sheet.getByRole("button", { name: "Alterar senha" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Senha alterada" })).toBeVisible();

  await page.getByRole("link", { name: "Ajustes" }).first().click();
  await page.getByRole("button", { name: "Sair" }).click();
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByText("E-mail ou senha incorretos")).toBeVisible(); // the old password is gone

  await page.getByLabel("Senha", { exact: true }).fill("minha-senha-nova");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(lista(page)).toBeVisible();
});

/** Today in the server's time zone (DESPENSA_TZ defaults to America/Sao_Paulo), as the API reads dates. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/** Opens the "Comprei" sheet from the "+" (the other layout's button is in the DOM but hidden). */
const openComprei = (page: Page) => page.getByRole("button", { name: "Comprei" }).locator("visible=true").first().click();

test("pantry flow", async ({ page }) => {
  await signUpAndEnter(page, "Marta");

  // + → "arr" → Arroz → Comprei 2
  await openComprei(page);
  const sheet = page.getByRole("dialog", { name: "Comprei" });
  await sheet.getByRole("combobox", { name: "Buscar item" }).fill("arr");
  await sheet.getByRole("option", { name: /^Arroz\b/ }).first().click();
  await sheet.getByRole("button", { name: "Mais um" }).click();
  await sheet.getByRole("button", { name: "Comprei", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Arroz · 2 pacotes na compra de hoje" })).toBeVisible();

  // Em casa shows what is at home
  const nav = page.getByRole("navigation", { name: "Navegação" });
  await nav.getByRole("link", { name: "Em casa" }).click();
  const arroz = page.locator(".pantry-row", { hasText: "Arroz" });
  await expect(arroz).toContainText("2 pacotes · 10 kg");

  // Acabou um → 1 pacote
  await arroz.getByRole("button", { name: "Acabou um: Arroz" }).click();
  await expect(arroz).toContainText("1 pacote");
  await expect(arroz).not.toContainText("2 pacotes");

  // Dieta → Almoço → Arroz 200 g
  await nav.getByRole("link", { name: "Dieta" }).click();
  await page.getByRole("button", { name: "Adicionar à dieta: Almoço" }).click();
  const diet = page.getByRole("dialog", { name: "Adicionar à dieta" });
  await diet.getByRole("combobox", { name: "Buscar item" }).fill("arr");
  await diet.getByRole("option", { name: /^Arroz\b/ }).first().click();
  await diet.getByLabel("Quantidade (g)").fill("200");
  await diet.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("button", { name: /Arroz/ }).filter({ hasText: "200 g" })).toBeVisible();

  // the last pacote runs out: with 200 g a day in the diet, Arroz is now on the list
  await nav.getByRole("link", { name: "Em casa" }).click();
  await arroz.getByRole("button", { name: "Acabou um: Arroz" }).click();
  await nav.getByRole("link", { name: "Lista" }).click();
  await expect(page.getByText(/^Para 7 dias/)).toBeVisible();
  const row = page.locator(".pantry-row", { hasText: "Arroz" });
  await expect(row).toBeVisible();

  // tick Arroz → toast, and Desfazer brings it back to the list
  await row.getByRole("button", { name: "Marcar Arroz como comprado" }).click();
  const toast = page.getByRole("status").filter({ hasText: "na compra de hoje" });
  await expect(toast).toBeVisible();
  await expect(row).toHaveCount(0);
  await toast.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.locator(".pantry-row", { hasText: "Arroz" })).toBeVisible();
});

test("offline ticks are sent once", async ({ page, context }) => {
  await signUpAndEnter(page, "Otavio");

  // two items on the list through the API (manual entries), then the list screen online
  const me = await (await page.request.get("/api/me")).json();
  const base = `/api/casas/${me.casas[0].id}`;
  for (const name of ["Feijão", "Café"]) {
    const made = await page.request.post(`${base}/items`, { data: { name, category: "Mercearia", measure: "count", unitName: "un", unitContent: 1 } });
    expect(made.ok()).toBeTruthy();
    const { id } = await made.json();
    const added = await page.request.post(`${base}/list`, { data: { opId: `e2e-${name === "Café" ? "cafe" : "feijao"}-${Date.now()}`, itemId: id, occurredOn: today(), quantity: 1 } });
    expect(added.ok()).toBeTruthy();
  }
  await page.reload();
  await expect(lista(page)).toBeVisible();
  const tickButton = (name: string) => page.getByRole("button", { name: `Marcar ${name} como comprado` });
  await expect(tickButton("Feijão")).toBeVisible();
  await expect(tickButton("Café")).toBeVisible();

  // the worker must be controlling the page before the network goes away, or the reload below has nothing to open from
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await expect(tickButton("Feijão")).toBeVisible();

  await context.setOffline(true);
  await tickButton("Feijão").click();
  await tickButton("Café").click();
  await expect(page.getByText("2 alterações para enviar")).toBeVisible();

  // reload with no network: the page opens from the worker and the queue is still there
  await page.reload();
  await expect(lista(page)).toBeVisible();
  await expect(page.getByText("2 alterações para enviar")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("2 alterações para enviar")).toBeHidden({ timeout: 45_000 });

  // each tick reached the server exactly once
  await expect.poll(async () => (await (await page.request.get(`${base}/list`)).json()).boughtToday.length).toBe(2);
  await page.reload();
  await expect(lista(page)).toBeVisible();
  const list = await (await page.request.get(`${base}/list`)).json();
  expect(list.boughtToday).toHaveLength(2);
  // one unit each at home: a purchase applied twice would show 2
  const items: { name: string; unitsAtHome: number }[] = await (await page.request.get(`${base}/items`)).json();
  expect(Object.fromEntries(items.map((i) => [i.name, i.unitsAtHome]))).toEqual({ Feijão: 1, Café: 1 });
});

test("offline: a new page opens the app from the service worker", async ({ page, context }) => {
  await signUpAndEnter(page, "Nina");
  // the worker installs on the first visit; the page that signed up was never served by it
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  const fresh = await context.newPage();
  await fresh.goto("/");
  await expect(fresh.getByRole("heading", { level: 1, name: "Lista" })).toBeVisible();
  await expect(fresh.getByText(/Sem conexão/)).toBeVisible();
  await context.setOffline(false);
});

test("offline: Acabou um, the item sheet's stock and the + search of a cached item", async ({ page, context }) => {
  await signUpAndEnter(page, "Paula");
  const me = await (await page.request.get("/api/me")).json();
  const base = `/api/casas/${me.casas[0].id}`;
  const made = await page.request.post(`${base}/items`, { data: { name: "Farinha", category: "Mercearia", measure: "count", unitName: "un", unitContent: 1 } });
  const { id } = await made.json();
  const bought = await page.request.post(`${base}/items/${id}/purchase`, { data: { opId: `e2e-farinha-${Date.now()}`, occurredOn: today(), quantity: 2 } });
  expect(bought.ok()).toBeTruthy();

  // Em casa online once (its answer is kept), under the worker's control
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  const nav = page.getByRole("navigation", { name: "Navegação" });
  await nav.getByRole("link", { name: "Em casa" }).click();
  const row = page.locator(".pantry-row", { hasText: "Farinha" });
  await expect(row).toContainText("2 un");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Em casa" })).toBeVisible();

  // Acabou um: 2 → 1
  await row.getByRole("button", { name: "Acabou um: Farinha" }).click();
  await expect(page.getByText("1 alteração para enviar")).toBeVisible();

  // the item sheet opens from the cache; stock 1 → 3
  await row.getByRole("button", { name: /^Farinha/ }).click();
  const sheet = page.getByRole("dialog", { name: "Item" });
  await expect(sheet.getByRole("heading", { name: "Farinha" })).toBeVisible();
  await expect(sheet.getByText("Item não encontrado")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Ajustar estoque" }).click();
  await sheet.getByRole("button", { name: "Uma unidade a mais" }).click();
  await sheet.getByRole("button", { name: "Uma unidade a mais" }).click();
  await sheet.getByRole("button", { name: "Salvar estoque" }).click();
  await sheet.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByText("2 alterações para enviar")).toBeVisible();

  // + finds the cached item without the server, and buys one more: 3 → 4
  await openComprei(page);
  const comprei = page.getByRole("dialog", { name: "Comprei" });
  await comprei.getByRole("combobox", { name: "Buscar item" }).fill("fari");
  await expect(comprei.getByText(/Sem conexão/)).toBeVisible();
  await comprei.getByRole("option", { name: /^Farinha/ }).click();
  await comprei.getByRole("button", { name: "Comprei", exact: true }).click();
  await expect(page.getByText("3 alterações para enviar")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText(/alterações? para enviar/)).toBeHidden({ timeout: 45_000 });
  await expect.poll(async () => {
    const items: { name: string; unitsAtHome: number }[] = await (await page.request.get(`${base}/items`)).json();
    return items.find((i) => i.name === "Farinha")?.unitsAtHome;
  }).toBe(4);
});
