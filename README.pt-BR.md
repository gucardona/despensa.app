[English](README.md) · **Português**

# despensa.app

Uma despensa de casa. Registra o que há em casa por unidade, prevê quando cada item acaba a partir da dieta e do ritmo real de uso das unidades, e monta a lista de compras da próxima ida ao mercado. Um único binário Go serve a API e o app web, e os dados ficam num arquivo SQLite.

O desenho está em `docs/superpowers/specs/`.

## O que faz

- Em casa: cada item por unidade de compra ("2 pacotes · 10 kg"), com quantos dias dura
- Dieta: o que a casa come em cada refeição, que dá o consumo diário de cada item
- Lista: a lista de compras dos próximos 7 dias (configurável), calculada pela dieta, pelo ritmo real de uso das unidades e pelo que há em casa. Marcar um item no mercado registra a compra
- "Comprei", "Acabou um" e marcar a lista também funcionam sem sinal: ficam guardados no celular e são enviados quando a conexão volta, uma vez cada
- Um catálogo embutido de itens genéricos em português, então adicionar um item é uma busca e um toque
- Casas com membros e papéis (owner, editor, reader)
- Cadastro por código de convite e sessões por cookie httpOnly
- Atualização em tempo real entre abas, aparelhos e membros, sem recarregar (SSE em `/api/events`)
- App web pensado para o celular, instalável como PWA, com um service worker que abre o app sem sinal

## Stack

- Go (1.26 ou mais novo), `net/http` com o roteador do Go 1.22+, `log/slog`
- SQLite via `modernc.org/sqlite` (Go puro, sem CGO)
- Sessões por cookie httpOnly, senhas com bcrypt
- App web: React, Vite e TypeScript, em `web/`

## Estrutura

```text
cmd/despensa/         main: config, banco, servidor e tarefas em segundo plano
internal/api/         rotas e middleware HTTP, com um pacote por área: casa, auth, pantry (itens, lista, ações rápidas), diet, e httpx para o que é comum
internal/catalog/     o catálogo embutido (catalog.json) e a busca sem diferenciar acentos
internal/config/      variáveis de ambiente
internal/db/          schema.sql, migrações, abertura e backup do banco
internal/events/      barramento de eventos por trás do SSE
internal/forecast/    dias restantes e quantidade a comprar, pela dieta e pelo consumo medido
web/                  app web (web/dist vai embutido no binário)
docs/                 design docs, planos e operação
```

## Rodando

```bash
DESPENSA_COOKIE_SECURE=false go run ./cmd/despensa
```

No PowerShell:

```powershell
$env:DESPENSA_COOKIE_SECURE = 'false'; go run ./cmd/despensa
```

O servidor sobe em `:8002`. Teste com `curl localhost:8002/healthz`.

## Configuração

| Variável | Padrão | |
|---|---|---|
| `DESPENSA_ADDR` | `:8002` | endereço de escuta |
| `DESPENSA_DB_PATH` | `./data/despensa.db` | arquivo SQLite |
| `DESPENSA_BACKUP_DIR` | `./data/backups` | backups diários |
| `DESPENSA_BACKUP_KEEP` | `14` | quantos backups guardar |
| `DESPENSA_TZ` | `America/Sao_Paulo` | fuso que decide o "hoje" |
| `DESPENSA_COOKIE_SECURE` | `true` | `false` só no desenvolvimento local em http |
| `DESPENSA_DEV` | `false` | libera CORS de `localhost:5173` |
| `DESPENSA_INVITE_CODE` | vazio | um código de cadastro fixo, aceito depois da primeira conta (mínimo de 8 caracteres). Opcional: o jeito usual são códigos de uso único de `despensa invite [duração]` (no servidor, `sudo despensa-invite`, depois de instalar o script como root: veja `docs/ops/vdi-setup.md`). Sem nenhum dos dois, o cadastro fecha depois do primeiro usuário |

## Catálogo

O catálogo é o `internal/catalog/catalog.json`, embutido no binário: uma entrada por item genérico (`key`, `name`, `category`, `measure`, `unitName`, `unitContent`, e opcionais `yieldBp` e `aliases`). Uma nova entrada de catálogo é uma PR no `internal/catalog/catalog.json`; o `go test ./internal/catalog` confere o formato.

## Testes

```bash
# backend
go vet ./...
go test -race ./...
golangci-lint run   # confere só o que a branch adiciona

# app web (dentro de web/)
npm run lint        # Biome
npm run typecheck
npm test            # unidade e componentes
npm run build && npm run e2e   # navegador contra o binário Go real, em desktop e celular (precisa de `npx playwright install chromium` uma vez)
```

O CI roda tudo isso, além de `gofmt`, `golangci-lint`, `govulncheck`, `npm audit`, zizmor e CodeQL.

## Deploy

Fazer merge na `master` faz o deploy: o CI compila o binário, copia para o servidor por SSH e o `scripts/remote-deploy.sh` troca a versão, voltando sozinho para a anterior se o `/healthz` não responder. A preparação única do servidor (usuário, diretórios, unit do systemd, Caddy, a chave e os segredos do CI) está em [docs/ops/vdi-setup.md](docs/ops/vdi-setup.md).

## Banco de dados

O `internal/db/schema.sql` é a base, na versão 1 (`PRAGMA user_version`). Toda mudança depois dela é uma migração, listada em `internal/db/db.go`. Ao subir, o servidor cria um banco novo (versão 0) com o `schema.sql` e todas as migrações. Um banco entre a versão 1 e a mais recente recebe só as migrações que faltam, no lugar e sem perder dados, cada uma na sua transação. Antes da primeira migração pendente de um banco com dados, o servidor guarda uma cópia ao lado dele (`despensa.db.pre-v<N>.bak`, em que N é a versão de antes). Uma versão mais nova do que o binário conhece faz o app recusar subir, sem alterar o banco.

## API

Todas as rotas ficam sob `/api`. O usuário e a casa ativa vêm do cookie de sessão e do path (`/api/casas/{casaID}/...`). `GET /api/me` devolve `{user, casas}`.

## Contribuindo

Toda mudança começa numa issue e termina numa pull request que aponta para ela (`Closes #N`). Ao abrir uma issue aparecem formulários para bug, feature e tarefa. Veja o [AGENTS.md](AGENTS.md) para as convenções e o [docs/security.md](docs/security.md) para o modelo de ameaças.

## Licença

Licenciado sob AGPL-3.0. Veja o [LICENSE](LICENSE).
