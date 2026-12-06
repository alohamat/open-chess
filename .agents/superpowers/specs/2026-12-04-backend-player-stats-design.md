# Design: Backend Go + MongoDB para Perfil, Autenticação e Estatísticas do Jogador (#23)

**Data:** 2026-12-04
**Repositório:** `alohamat/open-chess`
**Modo antislop:** `during` (escolhido na sessão)

## 1. Intenção e Motivação

Até agora o `open-chess` armazenava partidas e estatísticas apenas no `localStorage` do navegador (`open-chess:match-history`). Isso impedia que o jogador acessasse seu histórico, precisão média e retrospecto em outro navegador ou dispositivo, além de perder os dados ao limpar o armazenamento local.

Esta entrega introduz o serviço `backend/` em **Go** com persistência em **MongoDB**, autenticação leve por `username` + senha com token JWT e sincronização híbrida com o frontend React, preservando o funcionamento imediato como visitante/offline.

## 2. Objetivos, Não-Objetivos e Anti-Objetivos

### Objetivos
- Disponibilizar um serviço HTTP/REST em Go (`backend/`) com configuração via variáveis de ambiente, suporte a CORS e persistência em MongoDB.
- Permitir cadastro e login com `username` e senha (`bcrypt` + `JWT Bearer`), sem exigir servidor de e-mail.
- Persistir partidas (`matches`) e estatísticas agregadas (`users.stats`) no MongoDB: total de partidas salvas, partidas elegíveis (`bot` + `online`), vitórias, empates, derrotas, taxa de vitória (`%`) e precisão média dos lances revisados (`%`).
- Sincronizar automaticamente as partidas locais existentes ao entrar/criar conta (`POST /api/matches/sync`), enviar novas partidas ao final do jogo (`BoardPage`), atualizar a precisão pós-revisão (`BoardPage` e `LearnPage`) e refletir exclusões (`DELETE /api/matches/{id}` e `DELETE /api/matches`) no MongoDB.
- Exibir na `ProfilePage` o cartão de autenticação (visitante) ou cabeçalho da conta (autenticado), métricas completas e indicador claro de sincronização/modo offline.
- Fornecer `docker-compose.yml` na raiz (MongoDB + serviço Go), `.env.example` e instruções completas, além de atualizar `AGENTS.md`, `docs/architecture.md` e `docs/contracts.md`.

### Não-Objetivos
- Recuperação de senha por e-mail, OAuth social ou verificação em duas etapas.
- Matchmaking público ou ranking global entre todos os usuários.
- Executar o motor Stockfish no servidor Go (a revisão segue no Web Worker do cliente).

### Anti-Objetivos
- Bloquear o tabuleiro para quem quer apenas abrir o site e jogar sem criar conta.
- Contabilizar partidas de "2 jogadores na mesma tela" (`mode: "local"`) como vitórias/derrotas pessoais do dono da conta, distorcendo taxa de vitória e precisão média.
- Perder partidas jogadas offline ou antes do cadastro ao fazer login.
- Deixar contadores de estatísticas dessincronizados após re-revisão de precisão, reenvio idempotente ou exclusão de partidas.

## 3. Restrições e Diretrizes Visuais (`antislop`)

- **Design Read (`antislop` Part 3):**
  > Reading this as: página de perfil e conta de jogador de xadrez para praticantes casuais e estudantes, em linguagem editorial de clube com tipografia serifada e bordas marcadas, dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.
- **Razões explícitas de design (`R-31`):**
  - *Cores:* uso estrito dos tokens semânticos existentes (`--color-paper`, `--color-surface`, `--color-surface-strong`, `--color-line`, `--color-ink`, `--color-ink-soft`, `--color-accent`, `--color-accent-ink`) garante contraste WCAG AA nos temas `Clássico`, `Escuro`, `Vidro` e demais temas do seletor (`R-25`, `R-29`, `R-34`).
  - *Tipografia:* `font-display` (`Georgia`) nos títulos de seção e cabeçalho do jogador mantém a identidade literária de clube; `font-mono` nos números estatísticos (`Partidas`, `Taxa de vitória`, `Precisão média`, `V/E/D`) evita deslocamento horizontal e reforça leitura tabular (`R-06`).
  - *Layout e hierarquia (`RHYTHM 2`):* a `ProfilePage` varia a composição conforme a função de cada bloco: painel compacto de conta/autenticação no topo (ponto focal para visitante conectar-se ou jogador ver seu `@username` e status de sincronização), grade numérica de métricas de desempenho em destaque e lista detalhada de partidas logo abaixo (`R-05`, `R-14`).
  - *Bordas e alvos de toque:* `border-2 border-line`, `rounded-sm` e `min-h-11` (`44px`) em todos os campos de formulário, abas `Entrar`/`Criar conta` e botões de ação preservam a ergonomia mobile sem cantos em pílula (`R-03`, `R-11`).
  - *Estados de UI (`R-27`):* estados explícitos de carregamento (`Sincronizando perfil...`), vazio (`Nenhuma partida salva ainda...`), erro de autenticação/rede com mensagem clara em português e indicação honesta quando operando em fallback local/offline (`R-17`, `R-38`).
  - *Movimento (`MOTION 1`):* apenas estados de hover/active táteis (`active:translate-y-px`) respeitando `prefers-reduced-motion: reduce` (`R-19`, `R-39`).
  - *Textos (`R-02`, `R-15`, `R-16`):* proibido travessão longo; rótulos e botões diretos (`Entrar na conta`, `Criar conta`, `Sincronizar agora`, `Sair da conta`).

## 4. Abordagens Arquiteturais Consideradas

1. **Abordagem A (Escolhida): Coleções `users` + `matches` com `stats` materializadas via recálculo idempotente.**
   - Cada escrita em `matches` usa índice único `(userId, clientMatchId)` para idempotência e dispara recálculo das métricas sobre as partidas daquele `userId`, persistindo o objeto `stats` atualizado no documento `users`. Garante leitura rápida em `GET /api/me` e consistência exata em sincronizações offline, re-revisões e exclusões.
2. **Abordagem B (Descartada): Agregação pura em leitura.**
   - Não persiste estatísticas agregadas no MongoDB (requisito explícito da issue #23) e recalcula tudo a cada abertura do perfil.
3. **Abordagem C (Descartada): Contadores incrementais cegos (`$inc`).**
   - Frágil em deduplicação de lotes offline, reavaliação de precisão de partida já revisada e exclusão de registros.

## 5. Arquitetura do Backend (`backend/`)

### 5.1 Estrutura de Pacotes
- `backend/cmd/server/main.go`: leitura de configuração, conexão MongoDB com timeout, criação de índices, injeção de dependências e graceful shutdown do `http.Server`.
- `backend/internal/config/config.go`: leitura de `PORT` (padrão `8080`), `MONGO_URI` (padrão `mongodb://localhost:27017`), `MONGO_DB` (padrão `open_chess`), `JWT_SECRET` (obrigatório em produção, fallback seguro apenas para dev local) e `CORS_ORIGINS` (padrão `http://localhost:5173,http://127.0.0.1:5173`).
- `backend/internal/model/`: tipos de domínio (`User`, `PlayerStats`, `Match`, payloads de request/response) e validação estrita.
- `backend/internal/stats/calculator.go`: função pura e determinística `ComputePlayerStats(matches []model.Match) model.PlayerStats` reutilizada pela camada de serviço/repositório e coberta por testes unitários exaustivos.
- `backend/internal/auth/`: hash/verificação de senha com `bcrypt` e emissão/validação de JWT (`HS256`, expiração padrão 30 dias, `sub = userId`, `username`).
- `backend/internal/store/`: interface `Store` + implementação `MongoStore` (`go.mongodb.org/mongo-driver/v2/mongo`) + `MemoryStore` fiel para testes rápidos de API quando `MONGO_URI` de teste não estiver ativo (além de teste de integração real com MongoDB).
- `backend/internal/httpapi/`: roteador `http.NewServeMux` (padrão Go 1.22+), middlewares de CORS e autenticação Bearer, handlers JSON padronizados.

### 5.2 Modelagem MongoDB
- **Coleção `users`:**
  - `_id`: `ObjectID` (exposto como string hex `id`)
  - `username`: `string` (`3..24` caracteres `[a-zA-Z0-9_-]`)
  - `usernameLower`: `string` (índice único `{ usernameLower: 1 }`)
  - `passwordHash`: `string` (`bcrypt`)
  - `stats`: subdocumento `PlayerStats`:
    - `totalGames`: total de partidas salvas na conta (todos os modos)
    - `ratedGames`: total de partidas elegíveis para desempenho pessoal (`mode` em `["bot", "online"]`)
    - `wins`: vitórias em partidas `bot` + `online`
    - `draws`: empates em partidas `bot` + `online`
    - `losses`: derrotas em partidas `bot` + `online`
    - `winRate`: `float64` (`0..100`, arredondado a 1 casa decimal; `0` se `ratedGames == 0`)
    - `averageAccuracy`: `*float64` (`0..100`, arredondado a 1 casa decimal sobre partidas `bot` + `online` onde a precisão do lado `playerColor` não é nula; `null` se nenhuma partida elegível foi revisada)
    - `reviewedGames`: quantidade de partidas `bot` + `online` com precisão calculada para o jogador
  - `createdAt`, `updatedAt`: `time.Time`

- **Coleção `matches`:**
  - `_id`: `ObjectID`
  - `userId`: `ObjectID`
  - `clientMatchId`: `string` (mapeado para `id` no JSON do cliente, índice único `{ userId: 1, clientMatchId: 1 }`, e índice de listagem `{ userId: 1, playedAt: -1 }`)
  - `playedAt`: `time.Time` (serializado em ISO 8601)
  - `mode`: `"local" | "bot" | "online"`
  - `opponentLabel`, `playerColor` (`"w" | "b"`), `whiteName`, `blackName`, `result` (`"1-0" | "0-1" | "1/2-1/2"`), `resultReason`, `timeControl`: `string`
  - `movesCount`: `int`
  - `accuracy`: `{ white: *float64, black: *float64 } | null`
  - `pgn`: `string`
  - `createdAt`, `updatedAt`: `time.Time`

### 5.3 Endpoints REST
- `GET /api/health` -> `{ "status": "ok" }`
- `POST /api/auth/register` -> cria usuário (`username`, `password` >= 6 caracteres), retorna `201` com `{ token, user }`
- `POST /api/auth/login` -> valida credenciais, retorna `200` com `{ token, user }`
- `GET /api/me` (autenticado) -> retorna `{ user }` com `stats` persistidas
- `GET /api/matches` (autenticado) -> retorna `{ matches, stats }` ordenadas por `playedAt` decrescente (limite padrão 100)
- `POST /api/matches` (autenticado) -> faz upsert idempotente por `id` (`clientMatchId`), recalcula/persiste `users.stats` e retorna `{ match, stats }`
- `POST /api/matches/sync` (autenticado) -> recebe `{ matches: SavedMatch[] }`, faz upsert idempotente em lote preservando precisões já calculadas caso o payload local esteja `null`, recalcula/persiste `users.stats` e retorna `{ matches, stats }`
- `PATCH /api/matches/{id}/accuracy` (autenticado) -> atualiza `{ white, black }`, recalcula/persiste `users.stats` e retorna `{ match, stats }`
- `DELETE /api/matches/{id}` (autenticado) -> remove partida, recalcula/persiste `users.stats` e retorna `{ stats }`
- `DELETE /api/matches` (autenticado) -> limpa todas as partidas do usuário, zera `users.stats` e retorna `{ stats }`

## 6. Integração com o Frontend (`frontend/src/`)

- **`chess/matchHistory.ts`:** ganha função pura `computePlayerStats(matches: SavedMatch[]): PlayerStats` usando exatamente a mesma regra do backend (total geral, V/E/D + taxa de vitória + precisão média calculados sobre partidas `bot` e `online`), garantindo paridade total entre modo visitante/offline e conta autenticada.
- **`chess/api/` (`types.ts`, `client.ts`, `authContext.ts`, `AuthProvider.tsx`):**
  - Persiste sessão em `open-chess:auth-session` (`{ token, user }`).
  - `AuthContext` fornece fallback seguro quando um componente é renderizado isoladamente em testes sem `<AuthProvider>`.
  - No login/cadastro (e ao abrir o app com token salvo), sincroniza partidas locais pendentes via `POST /api/matches/sync`, atualiza o cache local e expõe `syncStatus` (`"idle" | "syncing" | "synced" | "offline"`).
  - Quando autenticado, `recordMatch`, `recordMatchAccuracy`, `removeMatch` e `clearAllMatches` atualizam imediatamente o `localStorage`/estado local e enviam a operação para a API Go; se a rede falhar, mantêm os dados no `localStorage` e marcam `syncStatus: "offline"` para ressincronizar depois.
- **`pages/BoardPage.tsx`:** usa os métodos sincronizados ao concluir uma partida (usando o `username` da conta no lugar de `"Você"` quando autenticado) e ao concluir a revisão pós-jogo.
- **`pages/ProfilePage.tsx` e `pages/LearnPage.tsx`:**
  - `ProfilePage` envia `matchId: match.id` junto ao `pgn` e `playerColor` ao navegar para `/learn`.
  - `LearnPage` grava a precisão calculada (`recordMatchAccuracy`) quando `routeState.matchId` está presente, atualizando tanto o `localStorage` quanto o MongoDB.
  - `ProfilePage` exibe o painel de conta (`Entrar` / `Criar conta` para visitantes; `@username`, status de conexão e botão `Sair da conta` para autenticados) e os cartões de estatísticas (`Partidas`, `Taxa de vitória`, `Precisão média`, `Vitórias`, `Empates`, `Derrotas`) com explicação clara de que taxa de vitória e precisão consideram partidas contra Bot e Sala privada.
- **Proxy de Desenvolvimento (`frontend/vite.config.ts`):** proxy `/api` -> `VITE_DEV_API_PROXY` (padrão `http://localhost:8080`), permitindo que `VITE_API_BASE_URL` fique vazio/relativo em desenvolvimento ou aponte para outra origem em produção.
