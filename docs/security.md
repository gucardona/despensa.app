# Security

A short threat model for despensa.app: what it protects, from whom, how, and what is still open.

To report a vulnerability, use GitHub's private reporting (Security > Report a vulnerability). Do not open a public issue.

## What it protects

- Each household's pantry data: items, units, diet and shopping list.
- Accounts: passwords (bcrypt) and session tokens (only the SHA-256 is stored).
- The production server and the deploy path into it.

## From whom

- Someone on the internet with no account.
- A signed-in user trying to reach a casa they are not a member of, or to act above their role.
- A malicious or hijacked dependency, GitHub Action or npm package.
- A coding agent with too much access to secrets on the developer's machine.

## Controls in place

**HTTP** (`internal/api/server.go`, `internal/api/middleware.go`, `internal/api/auth/`, `internal/api/httpx/`)

- Security headers on every response: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, and HSTS when cookies are secure.
- CSRF: the session cookie is `SameSite=Lax` and `HttpOnly`, writes accept only JSON, and unsafe requests from another site are rejected by `Sec-Fetch-Site`.
- Login is rate-limited by IP and by e-mail (10 per 15 minutes). An unknown e-mail takes as long as a wrong password.
- JSON bodies are capped at 1 MB and reject unknown fields.
- `ReadHeaderTimeout` against slow clients.

**Authorization**

- Every casa route goes through `RequireCasa` (`internal/api/casa/access.go`), which checks membership and a minimum role (reader, editor, owner) before the handler runs.
- Sign-up closes after the first user unless there is an invite code. Codes are single-use and stored hashed.

**Quick operations** (`internal/api/pantry/op.go`)

- "Comprei", "Acabou um", stock changes and list entries are ops: each carries a client-made `opId` (8 to 64 letters, digits or hyphens) and goes through `POST /api/casas/{casaID}/ops` or its single-op routes. The server keeps the result of every op by `(casa_id, op_id)`, so a retry returns the stored answer and changes nothing. That is what makes it safe for the app to resend after a lost connection.
- The date of an op is the day it happened, not the day it arrived. It must lie between today minus 30 days and today in the server's time zone, so a phone that was offline for a week still works and a forged date far in the past or future is rejected.
- Ops need the editor role. A reader's requests are refused before the handler runs, and an op never names a casa in its body: the casa comes from the path and is checked against the session.
- Quantities and contents are bounded (1 to 99 units, a content up to 1,000,000 base units) and checked on the server, whatever the client sent.

**Outbox and cache on the phone** (`web/src/lib/outbox.ts`, `web/src/lib/cache.ts`)

- Ops that could not be sent wait in `localStorage` under `despensa:outbox:<userId>`, and cached answers under `despensa:cache:v1:<userId>:...`. Both are keyed by user, so a second person on the same phone never sends the first one's queue or sees their data.
- Signing out wipes the user's cached answers and forgets them as the last user. Their outbox stays, so a tick made at the market is not lost, and is sent only when that same user signs in again. If the session has expired, the flush stops and keeps the queue.
- localStorage is readable by any script on the origin. The CSP blocks inline and third-party scripts, but an XSS bug would expose the cache and the queue. The cache holds item names, quantities, the list and the diet, and also the signed-in user (`me`) and the casa's members, with their names and e-mails. It holds no password or token; the session cookie is `HttpOnly` and out of reach.
- A queued op is only a request. The server still validates it, applies the role check and ignores a duplicate `opId`, so editing the queue by hand gives no more than the same person could do through the API.

**Service worker** (`web/public/sw.js`)

- Scope is `/`. It handles only same-origin `GET` requests, and it never touches `/api/`: API answers are never cached by the worker, so one user's data cannot be served to another from the Cache Storage.
- It caches the app shell at `/` only (never a redirected or non-HTML response), the hashed files under `/assets/` that the shell names, and, when they exist, `/icon.svg` and the manifest, in a cache named after the build. Page loads go network first, so a deploy reaches the user on the next load; the cached shell is used when there is no connection or when the network takes more than 4 s to answer. `/api/*` and non-`GET` requests are never handled by the worker, so no authenticated data enters its caches. Old caches are deleted when a new worker activates.
- The cached shell contains no user data. What the app shows offline comes from the per-user cache in localStorage above.

**Tenancy**

- A casa is the unit of isolation. Every pantry, diet and list route sits under `/api/casas/{casaID}/...` and goes through `RequireCasa`, with the minimum role: reader to read, editor to change items, the diet and the list, owner for settings and members. Items, units, purchases, ops and diet entries all carry `casa_id`, and queries filter by it.
- The live-update stream (`/api/events`) is per user and carries no data, only a "changed" notice; the app then refetches through the normal, role-checked routes.

**Data**

- SQLite on the server, with daily local backups (see [ops/vdi-setup.md](ops/vdi-setup.md)).
- Schema changes are in-place migrations, with a copy of the database saved before the first one runs.

**Supply chain** (OWASP Top 10 2025, A03)

- Every GitHub Action is pinned to a commit SHA. Workflows default to `contents: read`. Checkouts do not keep the token.
- zizmor audits the workflows, CodeQL scans Go and TypeScript, golangci-lint runs gosec, `govulncheck` and `npm audit` run on every push.
- npm install scripts are off, and no dependency version younger than 7 days is taken (`web/.npmrc`, Dependabot cooldown). Dependabot security updates are on.
- The release binary is built without a dependency cache.
- Deploys need the `production` environment, and only master deploys.
- GitHub secret scanning and push protection are on.

**Development machine**

- `.claude/settings.json` denies coding agents read access to `.env` files, keys, `data/` and database copies, and denies `sudo`.

## Known gaps

- Go 1.25 added `http.CrossOriginProtection`. It does what the hand-written `Sec-Fetch-Site` check does, and could replace it.
- Reported by gosec but likely false positives: G124 in `internal/api/auth/session.go` (cookie attributes are set).

## When to update this file

When a change adds a new kind of data, a new external service, a new way in (route, upload, webhook), or a new secret.
