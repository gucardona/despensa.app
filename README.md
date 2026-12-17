**English** · [Português](README.pt-BR.md)

# despensa.app

A household pantry. It tracks what is in the house by unit, forecasts when each item runs out from the diet and from how fast units are really used, and writes the shopping list for the next trip. One Go binary serves the API and the web app, and the data lives in a single SQLite file.

The design is in `docs/superpowers/specs/`.

## What it does

- Em casa: every item by purchase unit ("2 pacotes · 10 kg"), with how many days it lasts
- Dieta: what the household eats at each meal, which gives a daily rate per item
- Lista: the shopping list for the next 7 days (configurable), computed from the diet, from how fast units were really used, and from what is at home. Tick an item at the market to record the purchase
- "Comprei", "Acabou um" and ticking the list also work without signal: they wait on the phone and are sent when the connection is back, once each
- A built-in catalog of generic pantry items in Portuguese, so adding one takes a search and a tap
- Casas with members and roles (owner, editor, reader)
- Sign-up by invite code and sessions in an httpOnly cookie
- Live updates across tabs, devices and members, without reloading (SSE on `/api/events`)
- A phone-first web app, installable as a PWA, with a service worker that opens it offline

## Stack

- Go (1.26 or later), `net/http` with the Go 1.22+ router, `log/slog`
- SQLite through `modernc.org/sqlite` (pure Go, no CGO)
- Sessions in an httpOnly cookie, passwords hashed with bcrypt
- Web app: React, Vite and TypeScript, in `web/`

## Layout

```text
cmd/despensa/         main: config, database, server and background jobs
internal/api/         HTTP wiring and middleware, with one package per area: casa, auth, pantry (items, list, quick ops), diet, and httpx for the shared plumbing
internal/catalog/     the built-in catalog (catalog.json) and accent-insensitive search
internal/config/      environment variables
internal/db/          schema.sql, migrations, opening and backing up the database
internal/events/      event bus behind SSE
internal/forecast/    days left and quantity to buy, from the diet and from measured consumption
web/                  web app (web/dist is embedded in the binary)
docs/                 design docs, plans and operations
```

## Running

```bash
DESPENSA_COOKIE_SECURE=false go run ./cmd/despensa
```

In PowerShell:

```powershell
$env:DESPENSA_COOKIE_SECURE = 'false'; go run ./cmd/despensa
```

The server listens on `:8002`. Check it with `curl localhost:8002/healthz`.

## Configuration

| Variable | Default | |
|---|---|---|
| `DESPENSA_ADDR` | `:8002` | listen address |
| `DESPENSA_DB_PATH` | `./data/despensa.db` | SQLite file |
| `DESPENSA_BACKUP_DIR` | `./data/backups` | daily backups |
| `DESPENSA_BACKUP_KEEP` | `14` | how many backups to keep |
| `DESPENSA_TZ` | `America/Sao_Paulo` | time zone that decides "today" |
| `DESPENSA_COOKIE_SECURE` | `true` | `false` only for local development over http |
| `DESPENSA_DEV` | `false` | allows CORS from `localhost:5173` |
| `DESPENSA_INVITE_CODE` | empty | a fixed sign-up code accepted after the first account (at least 8 characters). Optional: the usual way is single-use codes from `despensa invite [duration]` (on the server, `sudo despensa-invite`, after installing the script as root: see `docs/ops/vdi-setup.md`). With neither, sign-up closes after the first user |

## Catalog

The catalog is `internal/catalog/catalog.json`, embedded in the binary: one entry per generic item (`key`, `name`, `category`, `measure`, `unitName`, `unitContent`, optional `yieldBp` and `aliases`). A new catalog entry is a PR to `internal/catalog/catalog.json`; `go test ./internal/catalog` checks the format.

## Tests

```bash
# backend
go vet ./...
go test -race ./...
golangci-lint run   # checks only what the branch adds

# web app (inside web/)
npm run lint        # Biome
npm run typecheck
npm test            # unit and component tests
npm run build && npm run e2e   # browser against the real Go binary, desktop and phone (needs `npx playwright install chromium` once)
```

CI runs all of this, plus `gofmt`, `golangci-lint`, `govulncheck`, `npm audit`, zizmor and CodeQL.

## Deploy

Merging into `master` deploys: CI builds the binary, copies it to the server over SSH and `scripts/remote-deploy.sh` switches the release, rolling back on its own if `/healthz` does not answer. The one-time server setup (user, directories, systemd unit, Caddy, the CI key and secrets) is in [docs/ops/vdi-setup.md](docs/ops/vdi-setup.md).

## Database

`internal/db/schema.sql` is the baseline, at version 1 (`PRAGMA user_version`). Every change after it is a migration, listed in `internal/db/db.go`. On start, the server builds a new database (version 0) from `schema.sql` plus every migration. A database between version 1 and the latest gets only the missing migrations, in place and without losing data, each in its own transaction. Before the first pending migration on a database with data, the server saves a copy next to it (`despensa.db.pre-v<N>.bak`, where N is the version before). A version newer than the binary knows makes the app refuse to start without touching the database.

## API

Every route is under `/api`. The user and the active casa come from the session cookie and the path (`/api/casas/{casaID}/...`). `GET /api/me` returns `{user, casas}`.

## Contributing

Every change starts from an issue and ends in a pull request that links it (`Closes #N`). Opening an issue shows forms for bugs, features and tasks. See [AGENTS.md](AGENTS.md) for the conventions and [docs/security.md](docs/security.md) for the threat model.

## License

Licensed under AGPL-3.0. See [LICENSE](LICENSE).
