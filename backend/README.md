# open-chess Backend (Go + MongoDB)

Serviço HTTP/REST em Go responsável por autenticação (`username` + senha com JWT), persistência de partidas (`PGN`, controle de tempo, resultado e precisão) e estatísticas agregadas do jogador no MongoDB.

## Requisitos
- **Go 1.26+** (para execução nativa)
- **Docker & Docker Compose** (para subir MongoDB ou a stack completa do backend)

## Subindo com Docker Compose (raiz do repositório)

Para iniciar o **MongoDB** e o **serviço Go** juntos:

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
| `PORT` | `8080` | Porta HTTP do servidor |
| `STORAGE_DRIVER` | `mongo` | Driver de persistência (`mongo` padrão ou `memory` para testes rápidos sem Docker) |
| `MONGO_URI` | `mongodb://localhost:27017` | URI de conexão do MongoDB |
| `MONGO_DB` | `open_chess` | Nome do banco de dados |
| `JWT_SECRET` | segredo local de dev | Segredo HMAC-SHA256 para assinar tokens JWT |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Origens permitidas no CORS (separadas por vírgula) |

## Testes

Executar todos os testes unitários e de API HTTP:

```bash
cd backend
go test -v ./...
```

Para incluir também o teste de integração real contra uma instância MongoDB em execução:

```bash
TEST_MONGO_URI=mongodb://localhost:27017 go test -v ./...
```
