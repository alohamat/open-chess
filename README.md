# open-chess

Aplicação web full-stack de xadrez com interface em React 19 + TypeScript + Tailwind CSS v4, motor **Stockfish WASM** executando em Web Workers, salas privadas P2P via WebRTC (PeerJS), revisão de partidas com classificação de lances, quebra-cabeças táticos e backend REST em **Go + MongoDB** para contas, histórico de partidas e estatísticas agregadas.

## Arquitetura

- **`frontend/`**: SPA Vite + React 19 + TypeScript + Tailwind CSS v4.
  - Regras e validação de xadrez via `chess.js`.
  - Engine `stockfish` (`lite-single` WASM) em Web Workers (`/stockfish/*.js` e `/stockfish/*.wasm`).
  - Salas privadas P2P via WebRTC DataChannel (`peerjs`).
  - Container de produção multi-stage (`frontend/Dockerfile`) rodando Nginx não-root (`UID 101`) com fallback de SPA, cache imutável, compressão gzip, cabeçalhos estritos de segurança/CSP e reverse proxy `/api/` para o backend Go.
- **`backend/`**: API HTTP/REST em Go (`net/http`, `mongo-driver/v2`, `bcrypt`, `JWT` HS256) com persistência idempotente de partidas e recálculo de estatísticas via Aggregation Pipeline no MongoDB.
- **`docker-compose.yml`**: Stack local de desenvolvimento (MongoDB 7 e backend Go restritos a `127.0.0.1`).
- **`docker-compose.prod.yml`**: Stack de produção completa (MongoDB 7 autenticado + backend Go `APP_ENV=production` fail-closed + frontend Nginx reverse proxy) isolada em rede bridge interna.
- **`.github/workflows/ci.yml`**: Pipeline automatizado de CI verificando lint, type-check, testes do frontend, `go vet`, `go test -race` com MongoDB 7 real e builds das imagens Docker.

### Documentação detalhada
- [Arquitetura do Projeto](docs/architecture.md)
- [Contratos Frontend, Backend e Proxy](docs/contracts.md)
- [Guia do Backend Go + MongoDB](backend/README.md)

## Quickstart (Desenvolvimento)

### Requisitos
- **Node.js 24+** e **npm**
- **Go 1.26+** (para rodar o backend nativamente)
- **Docker** e **Docker Compose** (para MongoDB e containers)

### Opção 1: Backend e MongoDB via Docker + Frontend com Vite HMR
```bash
# 1. Subir MongoDB (127.0.0.1:27017) e backend Go (127.0.0.1:8080)
docker compose up -d --build

# 2. Instalar dependências e iniciar o servidor de desenvolvimento do frontend
cd frontend
npm ci
npm run dev
```
Acesse `http://localhost:5173`. O Vite redireciona automaticamente `/api/*` para `http://localhost:8080`.

### Opção 2: Desenvolvimento nativo do backend Go
```bash
# 1. Subir apenas o MongoDB local
docker compose up -d mongodb

# 2. Executar o servidor Go localmente
cd backend
go run ./cmd/server

# 3. Em outro terminal, subir o frontend
cd frontend
npm ci
npm run dev
```

## Variáveis de Ambiente

### Backend (`backend/.env.example`)
| Variável | Padrão | Descrição |
| --- | --- | --- |
| `APP_ENV` | `development` | Ambiente (`development`/`dev`/`local`/`test` ou `production`). Em produção ativa validação fail-closed para `JWT_SECRET`. |
| `PORT` | `8080` | Porta HTTP do servidor Go. |
| `STORAGE_DRIVER` | `mongo` | `mongo` (padrão) ou `memory` (apenas desenvolvimento/testes). |
| `MONGO_URI` | `mongodb://localhost:27017` | URI de conexão com o MongoDB (credenciais são redigidas nos logs). |
| `MONGO_DB` | `open_chess` | Nome do banco de dados MongoDB. |
| `JWT_SECRET` | segredo local de dev | Segredo HMAC-SHA256. **Obrigatório e com >= 32 caracteres em produção.** |
| `JWT_TTL` | `15m` | Validade do access token JWT de curta duração (ex.: `15m`, `30m`). |
| `REFRESH_TTL` | `720h` | Validade do refresh token rotativo em cookie `HttpOnly` (`30d` por padrão). |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Origens permitidas no CORS (separadas por vírgula; `*` é rejeitado). |
| `TRUST_PROXY` | `false` | Honra `X-Forwarded-For`/`X-Real-IP` no rate limiting. Habilite apenas atrás de reverse proxy confiável que sobrescreva esses headers (padrão `true` em `docker-compose.prod.yml`). |
| `TRUSTED_PROXY_HOPS` | `1` | Número de hops confiáveis considerados ao extrair o IP real do cliente via `X-Forwarded-For`. |
| `COOKIE_SECURE` | `false` em dev / `true` em prod | Define o atributo `Secure` no cookie de refresh. |

### Frontend (`frontend/.env.example`)
| Variável | Padrão | Descrição |
| --- | --- | --- |
| `VITE_API_BASE_URL` | vazio | URL base opcional da API (vazio usa o proxy same-origin `/api`). |
| `VITE_DEV_API_PROXY` | `http://localhost:8080` | Destino do proxy `/api` no `vite dev`. |
| `VITE_PEER_HOST` / `PORT` / `PATH` / `SECURE` | vazio | Configuração opcional de servidor PeerJS próprio para salas P2P (vazio usa `0.peerjs.com`). |
| `VITE_ICE_SERVERS` | vazio | Servidores STUN/TURN WebRTC opcionais em JSON (`RTCIceServer[]`) ou URLs separadas por vírgula para travessia de NAT simétrico. |

## Testes e Qualidade

### Frontend (`frontend/`)
```bash
cd frontend
npm run lint    # Análise estática com oxlint
npm test        # Testes unitários e de componentes com Vitest
npm run build   # Type-check (tsc -b) + bundle de produção (vite build)
```

### Backend (`backend/`)
```bash
cd backend
go vet ./...
go test -race -v ./...

# Incluindo testes de integração reais contra MongoDB 7 em execução:
TEST_MONGO_URI=mongodb://127.0.0.1:27017 go test -race -v ./...
```

## Deploy em Produção (`docker-compose.prod.yml`)

### Checklist de Produção
1. **Criar `.env.prod` a partir do modelo:**
   ```bash
   cp .env.prod.example .env.prod
   ```
2. **Definir segredos fortes (sem fallbacks de desenvolvimento):**
   - `MONGO_INITDB_ROOT_USERNAME` e `MONGO_INITDB_ROOT_PASSWORD` (MongoDB 7 autenticado, sem exposição de porta no host).
   - `JWT_SECRET` gerado com `openssl rand -base64 32` (mínimo 32 caracteres; `APP_ENV=production` bloqueia inicialização com segredos fracos ou padrão).
   - `CORS_ORIGINS` apontando para a origem pública real (ex.: `https://seu-dominio.exemplo`).
3. **Configurar terminação TLS na borda (recomendado):**
   - Para expor via Caddy, Traefik, Nginx do host ou Load Balancer com HTTPS, defina `FRONTEND_BIND=127.0.0.1` e `FRONTEND_PORT=8080` no `.env.prod`.
   - Caso utilize um servidor PeerJS próprio (`VITE_PEER_HOST`), adicione a origem correspondente à diretiva `connect-src` em `frontend/nginx/security-headers.conf`.
4. **Subir e validar a stack:**
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
   docker compose --env-file .env.prod -f docker-compose.prod.yml ps
   ```
   Verifique se `mongodb`, `backend` e `frontend` reportam status `healthy` (`GET /healthz` no frontend e `GET /api/health` via proxy).
