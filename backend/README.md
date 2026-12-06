# open-chess Backend (Go + MongoDB)

Serviço HTTP/REST em Go responsável por autenticação (`username` + senha com JWT), persistência de partidas (`PGN`, controle de tempo, resultado e precisão) e estatísticas agregadas do jogador no MongoDB.

## Requisitos
- **Go 1.26+** (para execução nativa)
- **Docker & Docker Compose** (para subir MongoDB ou a stack completa do backend)

## Subindo com Docker Compose (raiz do repositório)

Para iniciar o **MongoDB** (exposto apenas em `127.0.0.1:27017`) e o **serviço Go** (executando como usuário não-root `appuser`) juntos:

```bash
docker compose up -d --build
```

A API ficará disponível em `http://localhost:8080` (`GET /api/health`).

## Desenvolvimento Local Nativo (`go run`)

1. Suba apenas o banco MongoDB via Docker:
   ```bash
   docker compose up -d mongodb
   ```
2. Copie `.env.example` se quiser ajustar variáveis (os valores padrão já apontam para `mongodb://localhost:27017` e porta `8080`):
   ```bash
   cd backend
   go run ./cmd/server
   ```

## Variáveis de Ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `APP_ENV` | `development` | Ambiente de execução (`development`/`dev`/`local`/`test` ou `production`). Fora de desenvolvimento, o backend opera em modo fail-closed para `JWT_SECRET`. |
| `PORT` | `8080` | Porta HTTP do servidor |
| `STORAGE_DRIVER` | `mongo` | Driver de persistência (`mongo` padrão ou `memory` para testes rápidos sem Docker) |
| `MONGO_URI` | `mongodb://localhost:27017` | URI de conexão do MongoDB |
| `MONGO_DB` | `open_chess` | Nome do banco de dados |
| `JWT_SECRET` | segredo local de dev | Segredo HMAC-SHA256 para assinar tokens JWT. Obrigatório e com no mínimo 32 caracteres fora de desenvolvimento. |
| `JWT_TTL` | `15m` | Duração de validade dos access tokens JWT em formato Go (`time.ParseDuration`, ex: `15m`, `30m`). |
| `REFRESH_TTL` | `720h` (30 dias) | Duração de validade dos refresh cookies `HttpOnly` rotativos em formato Go (`time.ParseDuration`, ex: `720h`). |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Origens permitidas no CORS (separadas por vírgula; wildcard `*` é rejeitado por usar credenciais/cookies). |
| `TRUST_PROXY` | `false` | Quando `true`, extrai o IP do cliente de `X-Forwarded-For`/`X-Real-IP` para rate limiting (habilite apenas atrás de proxy reverso confiável). |
| `TRUSTED_PROXY_HOPS` | `1` | Número de proxies reversos confiáveis na frente da API para selecionar o salto mais à direita não confiável em `X-Forwarded-For`. |
| `COOKIE_SECURE` | `false` em dev / `true` em prod | Força o atributo `Secure` nos cookies `open_chess_refresh` (também ativado automaticamente em requisições HTTPS/`X-Forwarded-Proto: https`). |

## Hardening e Deploy Não-Local (Produção)

1. **Segredo JWT obrigatório (`APP_ENV=production`)**:
   - Defina `APP_ENV=production` e um `JWT_SECRET` aleatório forte (mínimo 32 caracteres, ex.: `openssl rand -base64 32`).
   - O servidor recusa inicializar se `JWT_SECRET` estiver ausente, usar o segredo padrão de desenvolvimento/exemplo ou for curto demais.
2. **Autenticação no MongoDB**:
   - No `docker-compose.yml`, o MongoDB fica restrito a `127.0.0.1:27017:27017` por padrão.
   - Em ambientes não locais, habilite autenticação definindo `MONGO_INITDB_ROOT_USERNAME` e `MONGO_INITDB_ROOT_PASSWORD` antes da inicialização do volume e configure `MONGO_URI`:
     ```bash
     MONGO_INITDB_ROOT_USERNAME=openchess_admin
     MONGO_INITDB_ROOT_PASSWORD=<senha-forte>
     MONGO_URI=mongodb://openchess_admin:<senha-forte>@mongodb:27017/open_chess?authSource=admin
     ```
   - Logs do servidor redigem automaticamente credenciais embutidas na `MONGO_URI`.
3. **Container não-root e Proxy Reverso**:
   - `backend/Dockerfile` executa o binário como usuário dedicado não-root (`appuser`, UID `10001`).
   - Ative `TRUST_PROXY=true` apenas quando o backend estiver atrás de um reverse proxy confiável (Nginx, Caddy, Cloudflare, ALB) que sobrescreve `X-Forwarded-For`.

## Testes

Executar todos os testes unitários, de segurança e de API HTTP:

```bash
cd backend
go test -v ./...
```

Para incluir também o teste de integração real contra uma instância MongoDB em execução:

```bash
TEST_MONGO_URI=mongodb://localhost:27017 go test -v ./...
```
