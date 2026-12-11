# despensa v1: pantry, consumption forecast and a self-filling shopping list

Issue: https://github.com/gucardona/despensa.app/issues/1
Status: approved by Gustavo on 2026-12-11.

## Intent

Gustavo and Rafa want to stop guessing what to buy. Today the shopping list is written by hand and things run out
between trips. despensa keeps track of what is at home, learns how fast each thing is used, and writes the shopping
list for the next trip by itself ("a lista de compras vai se retroalimentando").

Two sources tell the app how fast something is used:

1. **The diet.** "Almoço 200 g de arroz, janta 200 g de arroz" says how much rice a day the household eats.
2. **What actually happens.** Every unit bought is recorded; when one runs out, someone taps "Acabou um". The time
   between those taps is the measured consumption.

Both are shown side by side. A setting picks which one drives the list when they disagree.

despensa is a sibling of gastos.app and ofertas.app and follows the `app-standard` skill (github.com/gucardona/skills)
in everything this document does not say: stack, layout, components, copy rules, auth, tests, CI/CD, deploy. Where this
document is silent, copy gastos.

## Goals

- Know what is at home, per item, in units and in measure (g/kg, ml/L).
- See, per item, how long what is at home lasts, from the diet and from measured consumption.
- Get a shopping list for a configurable period (a week, a month…) that subtracts what is at home.
- Record a purchase by ticking the list at the market, with as few taps as possible.
- Add any household item in a couple of taps from a catalog that already exists.
- Keep working at the market without signal: ticks, "Comprei", "Acabou um" and stock changes are saved on the phone
  and sent when the connection comes back.

## Non-goals (v1)

- **Receipt photo → gastos + despensa.** A separate, later project (the "framework" over the apps). v1 only keeps a
  place for it to plug into (purchases, see the data model).
- **Brands.** Items are generic ("Arroz", not "Arroz Tio João"); a free-text note per item holds a brand if wanted.
- **Prices and money.** Spending lives in gastos.
- **Nutrition** (calories, macros). Food catalog entries may be linked to the TACO table later; nothing in v1 depends
  on it.
- **Full offline.** Creating items, editing the diet, settings and members need a connection (see Offline).
- **Barcode scanning, push notifications, per-person diets.** "What will run out" is shown in the app (days left and
  the list); nobody is notified outside it.

## Anti-goals (it fails even if it works)

- Adding an item, ticking a purchase or tapping "Acabou um" takes more than a few taps or any typing beyond a search.
- The list keeps suggesting things nobody uses, or forgets staples, and has to be fixed by hand every week.
- Production data is ever reset (app-standard rule).

## Constraints

- app-standard: Go + `net/http` + SQLite (`modernc.org/sqlite`), React 19 + Vite + TS, one binary, Geist and the
  gastos tokens/components copied as they are, pt-BR UI, English everywhere else.
- Port **8002** on 127.0.0.1, subdomain `despensa.<domain>`, systemd `despensa@production`, env prefix `DESPENSA_`.
  Add the row to the "Apps in the family" table of the skill.
- Shared container, as gastos' wallet: here a **casa** (`casas`, `casa_members` with role owner/editor/reader,
  `/api/casas/{casaID}/…`, invite a member by e-mail). Auth copied from gastos (own users and cookie; no SSO).
- License **AGPL-3.0**: `LICENSE` at the root from the first commit, one line in both READMEs.
- Full CI/CD pipeline from the first PR (app-standard).

## Approaches considered (item catalog)

| | What | Trade-off |
|---|---|---|
| **1. Own curated list (chosen)** | ~350 generic items in pt-BR, written for this app, with category, purchase unit and content, embedded in the binary | Names as people say them, covers cleaning/hygiene/pet, no external dependency. Costs writing and reviewing the list once |
| 2. Import TACO (Unicamp) | ~600 foods with nutrition | Technical names ("Arroz, tipo 1, cru"), a third are cooked variants, no purchase units, no non-food items, redistribution license unclear. Ends up as option 1 plus extra work |
| 3. Open Food Facts | Product base by barcode | Brand-level (what they do not want), huge, uneven Brazilian data |

Gustavo picked 1: it is the least work for what the design needs, and TACO can still be linked later for nutrition.

## What Gustavo decided

- Name: **despensa**. License: **AGPL-3.0**.
- Diet and measured consumption are both shown; a setting picks which is "more realistic" when they disagree.
- **Always per unit.** A box of 6 milk cartons is 6 units of 1 L. Everything is also shown in g/kg/ml/L.
- At the market, ticking an item on the list records the purchase; things bought outside the list go through "+".
  "We adjust as we use it."
- A built-in catalog of generic items (food, produce, cleaning…), no brands, a free note per item. Adding and using
  must be straightforward.
- Catalog from option 1 above.
- Offline at the market is in v1.

## Design

### Words

| pt-BR (UI) | Code | Meaning |
|---|---|---|
| Casa | `casa` | the shared container (gastos' wallet) |
| Item | `item` | a thing the casa keeps: "Arroz · pacote 5 kg" |
| Unidade | `unit` | one physical unit of an item (one pack, one carton, one weighed bag of tomatoes) |
| Compra | `purchase` | one shopping trip of a casa on one date; units bought point to it |
| Acabou um | `finish` | marks one unit of an item as used up |
| Dieta / refeição | `diet` / `meal` | what the household eats per meal |
| Período da compra | `periodDays` | days the list must cover (7, 15, 30 or custom) |

### Measures and units

Each item has a **measure**: `mass` (stored in g), `volume` (stored in ml) or `count` (stored in "un", for things
like eggs, sponges, toilet paper rolls). All quantities are stored as integers in the base unit.

Each item has a **purchase unit**: a name (`pacote`, `caixinha`, `frasco`, `lata`, `rolo`, `dúzia`, `unidade`…) and a
**content** in the base unit (rice: `pacote`, 5000 g; milk: `caixinha`, 1000 ml; eggs: `dúzia`, 12 un).

- **Display:** units first, measure second ("4 un · 4 L", "2 pacotes · 10 kg"). g below 1000 as "800 g", above as
  "1,2 kg"; same for ml/L. Count items show only units.
- **Weighed items** (produce bought loose, meat at the counter) have `weighed = true`. Buying one records **one unit
  whose content is the weight bought** ("Tomate · 1,2 kg"). "Acabou um" on a weighed item finishes that whole lot.
  This keeps "always per unit" for loose produce. *(Builder's call recorded here: a lot is the unit for weighed
  items.)*
- **Content can differ per unit.** The item's content is the default; a purchase may override it (bought a 1 kg pack
  this time). Each unit stores its own content, so measured consumption stays right when pack sizes change.
- **Yield (cooked/raw), optional:** `yieldBp` in basis points (rice 25000 = ×2.5). Diet amounts are entered as eaten;
  the raw amount per day is `eaten / yield`. Only set in the catalog for staples cooked in water (rice, beans, pasta,
  lentils, chickpeas, oats); editable per item.

### Catalog

- A file embedded in the binary (`internal/catalog/catalog.json`), not database rows: fixing or adding a catalog
  entry is a code change in a PR, never a migration. Each entry: stable `key` (`arroz-branco`), `name`, `category`,
  `measure`, `unitName`, `unitContent`, `weighed`, optional `yieldBp`, optional `aliases` (for search: "sabão em pó"
  ↔ "lava-roupas").
- Categories, in this order: Mercearia, Hortifruti, Carnes e ovos, Laticínios e frios, Padaria, Bebidas, Congelados,
  Limpeza, Higiene, Casa (paper, bags, batteries…), Pet. Each has an emoji for the row icon.
- ~350 entries. The implementer writes the list in the plan's catalog task; Gustavo reviews it in the PR.
- **Adding to a casa copies the entry** into the casa's `items` (keeping `catalog_key`). From then on the item belongs
  to the casa and is edited freely. Items not in the catalog are created with the same form.
- **Search** (one box, accent- and case-insensitive, matches name and aliases) returns the casa's items first, then
  catalog entries the casa does not have yet, then "Criar “<texto>”".

### Data model (baseline `schema.sql`, user_version 1)

Copied from gastos and renamed: `users`, `sessions`, `invite_codes`, `casas`, `casa_members`, `casa_invites` (whatever
gastos has for inviting a member by e-mail).

New tables (types as SQLite; all ids INTEGER PK; timestamps TEXT UTC; dates TEXT `YYYY-MM-DD`):

```sql
casa_settings  (casa_id PK → casas, period_days INT NOT NULL DEFAULT 7,
                forecast_source TEXT NOT NULL DEFAULT 'auto')                 -- auto | consumption | diet

items          (id, casa_id → casas, catalog_key TEXT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
                measure TEXT NOT NULL CHECK (IN ('mass','volume','count')),
                unit_name TEXT NOT NULL, unit_content INT NOT NULL CHECK (> 0), weighed INT NOT NULL DEFAULT 0,
                yield_bp INT NULL CHECK (> 0), forecast_source TEXT NULL,      -- NULL = casa default | auto | consumption | diet
                note TEXT NOT NULL DEFAULT '', archived_at TEXT NULL, created_at, updated_at)
               UNIQUE INDEX items_active_name ON items (casa_id, name) WHERE archived_at IS NULL

purchases      (id, casa_id → casas, date TEXT NOT NULL, created_by → users, created_at)
               INDEX (casa_id, date)

units          (id, casa_id → casas, item_id → items, content INT NOT NULL CHECK (> 0),
                origin TEXT NOT NULL,                       -- purchase | initial
                purchase_id NULL → purchases, created_op TEXT NOT NULL,  -- op_id of the action that created it
                acquired_on TEXT NOT NULL, finished_on TEXT NULL, finish_seq INT NULL,
                finished_op TEXT NULL,                      -- op_id of the action that finished it
                end_reason TEXT NULL,                       -- used | adjusted | discarded
                created_by → users, created_at)
               INDEX (item_id, finished_on, acquired_on)

list_entries   (id, casa_id → casas, item_id → items, quantity INT NOT NULL CHECK (> 0),
                created_by → users, created_at, UNIQUE (casa_id, item_id))

ops            (id, casa_id → casas, op_id TEXT NOT NULL, user_id → users, kind TEXT NOT NULL,
                occurred_on TEXT NOT NULL, result TEXT NOT NULL,   -- JSON answer replayed for a repeated op_id
                undone_at TEXT NULL, created_at)
               UNIQUE INDEX ops_op ON ops (casa_id, op_id)

meals          (id, casa_id → casas, name TEXT NOT NULL, position INT NOT NULL)
diet_entries   (id, casa_id → casas, meal_id → meals, item_id → items, amount INT NOT NULL CHECK (> 0),
                days_per_week INT NOT NULL DEFAULT 7 CHECK (BETWEEN 1 AND 7), UNIQUE (meal_id, item_id))
```

- **Enums and uniqueness that may grow** (`origin`, `end_reason`, `forecast_source`) are validated in Go, not with
  `CHECK`, and uniqueness is a `CREATE UNIQUE INDEX`: SQLite can only change a `CHECK` or a table `UNIQUE` by
  rebuilding the table, which additive-only migrations forbid. Only `measure` keeps a `CHECK`. *(Builder's call.)*
- `purchases` is one shopping trip. Ticks on the list and "Comprei" in the "+" go to the casa's open trip of today
  (the latest purchase with today's date, created on the first tick of the day). It is the hook for the receipt
  project (a receipt will attach to a purchase, and two trips on one day stay two rows). *(Builder's call.)*
- `finish_seq` orders finishes within one item when several happen on the same date.
- **Archived items** drop out of Em casa, the list, the diet totals and search results of the casa (their diet and
  manual list entries are kept but ignored). Adding the same catalog entry or creating an item with the same name
  as an archived one **restores** the archived item, with its history, instead of creating a second one.
  *(Builder's call.)*
- A new casa starts with `casa_settings` defaults and four meals: Café da manhã, Almoço, Lanche, Jantar.
- `diet_entries.amount` is the household's total for that meal, in the item's base unit, as eaten.
- `days_per_week` covers "only on weekdays" without a calendar. *(Builder's call; default 7 so it is invisible
  until needed.)*

### Forecast (`internal/forecast`, pure, table-tested)

Inputs per item: its units, its diet entries, its yield, the casa's `period_days` and source setting, and today.

**Stock** = full units + what is left of the unit in use. Unfinished units are used oldest first; the oldest one is
the unit in use, and its estimated rest is `max(0, content − rate × (today − start))`, with `start` from the rule
below. Without a rate, it counts whole. Counting the open pack whole would keep a nearly empty 5 kg pack of rice off
the list until it runs out, which is the failure this app exists to prevent. The UI still shows whole units at home
("1 pacote"), with "acaba em 3 dias" from the estimate. *(Builder's call.)*

**Diet rate** (base units/day) = Σ over entries of `amount × days_per_week / 7`, divided by `yield` when set.
No entries → no diet rate.

**Measured rate.** Units are consumed one after another, oldest first. For each finished unit with
`end_reason = 'used'` and `origin = 'purchase'`:

- `start = max(acquired_on, finished_on of the previous finished unit of the same item)` — a unit starts being used
  when it was bought or when the one before it ran out, whichever is later. This handles "bought 2 packs on day 1,
  the second was only opened on day 10", and ignores gaps when the item was missing. **Every** finished unit sets
  this boundary for the next one, whatever its origin or end reason.
- `days = finished_on − start` (0 when it ran out the day it started).
- Take the **last 5** such units within the **last 180 days**. Measured rate = Σ content / Σ days, with Σ days at
  least 1. By the start rule the units' intervals never overlap, so Σ days is the time the item was in use: gaps
  while it was missing do not count, and two units used at the same time (two shampoos in two bathrooms) add up to
  the real span instead of each getting a full period. *(Corrected while planning: "last finish − first start"
  would have counted the gaps.)*

Fewer than **2** such units → no measured rate yet. Units that do not count: `initial` (already at home when the item
was added, start unknown), `discarded` (thrown away, not used) and `adjusted` (finished by a stock correction, date
unreliable). *(Numbers are the builder's call; keep them as named constants.)*

**Source used for the list:** the item's `forecast_source` if set, else the casa's. `auto` = measured when it exists,
else diet. If the chosen source has no rate, fall back to the other; with neither, the item has no forecast (it
appears on the list only if added by hand).

**Disagreement:** when both rates exist, the measured rate has at least 3 units, and they differ by more than 25% of
the larger, the Em casa row shows a muted "dieta e consumo discordam" line. The item detail shows both and where to
switch. No separate link, no banner. *(Builder's call.)*

**Days left** = stock / rate (floor), shown as "acaba em 3 dias", "acaba hoje", or "acabou" with zero stock.

**To buy** for the list: `need = max(0, rate × period_days − stock)`.
- Packaged items: `ceil(need / unit_content)` units, always rounded up.
- Weighed items: the weight, rounded up to 100 g (or 100 ml), shown as "1,2 kg". Ticking records **one** lot of
  that weight (editable).

### Shopping list

- **Suggested entries** are computed on every read from the forecast; never stored.
- **Manual entries** (`list_entries`) are things added by hand ("Adicionar à lista"), with a quantity in units.
  If an item is both suggested and manual, the row shows one line with the larger quantity.
- Grouped by category, in catalog order. Each row: icon, name, "3 pacotes · 15 kg", and a muted line with why
  ("acaba em 2 dias" or "adicionado por Rafa").
- Header: "Para 7 dias" (the period) with the total number of items.
- **Tick ("Comprei"):** each row has one 44 px check at the right (`aria-label` "Marcar Arroz como comprado"). Tapping
  it records the purchase right away with the suggested quantity in today's trip, removes the manual entry if any,
  and shows "Arroz · 3 pacotes na compra de hoje · Desfazer". The rest of the row opens a small sheet with a stepper
  (default the suggestion) and the content, for "comprei 2 de 1 kg", with "Comprei" as the button.
- After ticking, the suggestion recomputes from the new stock, so the item leaves the list by itself.
- **"Comprados hoje"** section at the bottom of the list (collapsed, with the count) lists what was ticked in today's
  trip; each row has "Desfazer". So a mistake is fixable after its toast is gone, and several quick ticks in a row
  never lose an undo.
- Ticked state is not color only: the row moves to "Comprados hoje" and its check reads "Comprado".
- Empty list: "Nada para comprar nos próximos 7 dias." + "Adicionar item".

### Em casa (stock)

- Items of the casa with stock or a forecast, grouped by category. Each row: icon, name, the number that matters
  ("acaba em 4 dias"), muted line "2 pacotes · 10 kg". Items that ran out sit at the top in a section "Acabou".
- Each row has a trailing 44 px **"Acabou um"** button (`aria-label` "Acabou um: Arroz"; "Acabou" for weighed items);
  the rest of the row opens the item. One tap, toast "Arroz · 1 pacote a menos · Desfazer". Rows with no stock show
  no button. `finish` accepts an optional date ("Acabou ontem" in the item detail) for late taps.
- Tapping the row opens the item: both forecasts side by side, which one is used (a `Segmented`: Automático /
  Consumo / Dieta), stock with "Ajustar estoque", units history, note, unit and content, yield, "Adicionar à lista",
  "Arquivar".
- **Ajustar estoque** sets the number of units at home, with a stepper: more units than now creates `initial` units;
  fewer finishes the oldest units as `adjusted` (counted as the boundary, not as a measure). A `Segmented` "Usamos /
  Jogamos fora" appears when lowering, default "Usamos"; "Jogamos fora" records `discarded`. Used for the first count
  and for forgotten taps. Undo through the toast.
- Archived items hide behind a chip "Mostrar arquivados (N)"; delete is the two-step `ConfirmButton` ("Excluir item"
  → "Confirmar exclusão"), only for items with no units.

### Dieta

- One section per meal (Café da manhã, Almoço, Lanche, Jantar; renamable, more can be added, deletable with
  `ConfirmButton`; no reordering in v1).
- Each row: item, "200 g" (as eaten), muted "todos os dias" or "5 dias por semana". Add with the same search box as
  everywhere.
- Footer of the screen: per item, the resulting amount to buy per day ("Arroz · 160 g por dia, sem cozinhar").

### The "+" and navigation

- Destinations: **Lista**, **Em casa**, **Dieta**. Ajustes through the avatar: período da compra, previsão padrão
  (Automático / Consumo / Dieta), membros e convites, sair.
- The **"+"** (and `N` on desktop) is **"Comprei"** for anything off the list: one sheet with the search box focused;
  picking an item (a catalog entry is added to the casa first) shows the stepper (default 1) and content, and the
  button "Comprei". With 0 typed it can also just add the item ("Adicionar sem comprar"), for the first setup.
  "Acabou um" lives only on Em casa, one path to each thing.
- **First run:** Em casa empty says "O que vocês têm em casa e quanto dura." with "Adicionar item"; Dieta empty says
  "O que vocês comem em cada refeição, para calcular quanto comprar." with "Adicionar à dieta".
- **Errors:** quick actions never fail for lack of signal (they wait in the outbox, see Offline). Other writes keep
  the form as it was and show "Sem conexão. Tente de novo.". Loading uses the gastos skeletons.
- **Accessibility:** as ux.md (sheets trap focus and close with Esc, toasts in a polite status region, targets
  ≥ 44 px, reduced motion).
- The list header "Para 7 dias" is read-only; the period changes only in Ajustes. In Ajustes the source reads
  "Previsão padrão da casa" (Automático / Consumo / Dieta, with the `.sub` "Automático usa o consumo medido quando
  houver, senão a dieta."); in the item it reads "Previsão deste item" (Padrão da casa / Automático / Consumo /
  Dieta).

### API sketch (all under `/api/casas/{casaID}`, role in brackets)

```
GET    /catalog?q=                       search casa items + catalog [reader]
GET    /items            POST /items     list / create (from catalog key or free) [reader] / [editor]
GET    /items/{id}       PATCH /items/{id}   detail with both forecasts / edit, archive [reader] / [editor]
POST   /items/{id}/purchase   {opId, occurredOn, quantity, content?}   units in that day's trip [editor]
POST   /items/{id}/finish     {opId, occurredOn}   finishes the oldest unfinished unit as used [editor]
PUT    /items/{id}/stock      {opId, occurredOn, units, reason}   adjust stock [editor]
POST   /list                  {opId, itemId, quantity}             manual entry [editor]
POST   /ops/{opId}/undo                   undoes whatever that op did, in one transaction [editor]
POST   /ops                   {ops: [...]} the same writes in a batch, for the offline outbox [editor]
GET    /list                              suggested + manual, grouped [reader]
DELETE /list/{itemID}                    remove a manual entry [editor]
GET    /meals  POST/PATCH/DELETE /meals…  meals [reader]/[editor]
POST/PATCH/DELETE /diet…                  diet entries [editor]
GET    /settings   PATCH /settings        period and default source [reader]/[owner]
```

Every write notifies the casa over SSE, as gastos.

### Offline (market and pantry)

The four quick actions (tick/"Comprei", "Acabou um", "Ajustar estoque", "Adicionar à lista") work without signal.
Everything else (creating an item, diet, settings, members) shows "Sem conexão. Tente de novo." as usual.

- **Every quick write has an `opId`** (a UUID made on the phone) and an `occurredOn` (the date on the phone, in the
  casa's timezone, when it was tapped). The server records it in `ops`; a repeated `opId` returns the stored result
  and changes nothing, so a resend never doubles a purchase. `occurredOn` cannot be in the future nor more than 30
  days old.
- **Undo is by `opId`** for every quick action, online or not: units remember the op that created or finished them.
  Undoing an op that has not been sent yet just removes it from the phone.
- **Outbox on the phone:** writes go to a queue in `localStorage`, tagged with the user id, applied at once to the
  screen (optimistic), and sent in order through `POST /ops` when the browser is online, on app start, and every
  30 s while items wait. A small line under the page title says "3 alterações para enviar" while the queue is not
  empty. Only the same user's queue is sent; on 401 it waits for login.
- **Data to work offline:** the last answers for the list, Em casa and items are kept in `localStorage` and shown
  when the network fails, with "Sem conexão · atualizado às 14:32" under the title.
- **App shell offline:** a small hand-written service worker (`web/public/sw.js`) caches `index.html` and the built
  assets so the app opens without signal. No new runtime dependency (app-standard): no Workbox, no IndexedDB wrapper.
  *(Builder's call; a few kB of data fit `localStorage`.)*
- **Conflicts** are rare because quick writes add to history: a purchase always applies. A finish that finds no
  stock (the other person already marked it) is skipped and reported; a stock adjustment is "last one wins". After
  a sync, skipped ops show one toast: "1 alteração não se aplicou: Arroz já tinha acabado".
- Rafa sees the purchases when the phone that made them comes back online; until then the list on Rafa's phone is
  stale. Accepted.

### Tests

- `internal/forecast`: table tests for each rule above (two packs bought together, a gap while the item was missing,
  initial/adjusted/discarded units ignored but still a boundary, two units used at once, fewer than 2 measures, the
  rest of the open unit, yield, days per week, fallback between sources, rounding up, weighed items, disagreement
  threshold).
- `internal/catalog`: the embedded file parses, keys are unique, every category is known, every content > 0.
- API tests with real SQLite (app-standard), today frozen.
- API: the same `opId` twice applies once; `POST /ops` in order; a finish with no stock is skipped; undo by op.
- Vitest: the outbox (queue, order, retry, per user, undo of an unsent op).
- Playwright (desktop and Pixel 5): sign up, add rice from the catalog, record 2 packs, finish one, see "acaba em",
  add a diet entry, see the list for 7 days, tick an item, undo. Offline: `context.setOffline(true)`, tick two
  items, reload (the app opens from the service worker), go online, see both purchases saved once.

## Delivery

Nobody uses despensa until v1 works, but merging to master deploys. So the **first PR** carries the skeleton, the
pipeline and the **whole v1 `schema.sql`** above; later PRs (catalog, Em casa, list, diet) add code only. A change
to the data model after the first deploy is a new additive migration, as app-standard says. *(Builder's call.)*

## Left to the builder

- Exact copy beyond the strings above, icons per category, catalog contents (reviewed by Gustavo in the PR).
- The thresholds marked as builder's calls (5 units, 180 days, 2 measures, 25%), as named constants.
- How the item detail lays out both forecasts, within the gastos components.
- Endpoint details and response shapes, following app-standard.
- Order of work, following the plan.
