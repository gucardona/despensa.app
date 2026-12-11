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
