# open-chess Frontend

Single-page application construída com **React 19**, **TypeScript**, **Vite** e **Tailwind CSS v4**.

## Principais Recursos
- **Modos de Jogo**: 2 jogadores locais (com rotação automática opcional), contra **Stockfish WASM** (com ajuste de Elo e modo Bot Treinador em tempo real) e salas privadas **P2P via WebRTC** (`peerjs`) com reconexão e resincronização de estado.
- **Revisão de Partidas & Quebra-cabeças**: Análise assíncrona em Web Workers (`MultiPV 2`), classificação de lances em 10 categorias, importação/exportação de PGN e 27 quebra-cabeças táticos curados.
- **Relógios, Temas & Acessibilidade**: Relógios isolados via `useSyncExternalStore` (sem re-renderizar o tabuleiro a 10 Hz), múltiplos temas (`Clássico`, `Escuro`, `Vidro`, etc.), navegação por teclado no tabuleiro e efeitos sonoros.
- **Sincronização & Offline-First**: Integração com o backend Go (`/api`) com sessões via cookie `HttpOnly`, fila de sincronização serializada, fallback local e recuperação automática ao voltar online.

## Comandos
```bash
npm ci           # Instalar dependências
npm run dev      # Servidor de desenvolvimento Vite (proxy /api -> localhost:8080)
npm run lint     # Análise estática com oxlint
npm test         # Testes unitários e de componentes com Vitest
npm run build    # Type-check (tsc -b) + build de produção (vite build)
```

## Variáveis de Ambiente
Consulte [`.env.example`](.env.example) para opções de proxy da API, servidor PeerJS próprio (`VITE_PEER_*`) e servidores STUN/TURN (`VITE_ICE_SERVERS`).

## Container de Produção
O [`Dockerfile`](Dockerfile) realiza build multi-stage (Node 24 -> `nginxinc/nginx-unprivileged:1.27-alpine`, `UID 101`) servindo assets imutáveis, Stockfish WASM com MIME `application/wasm`, cabeçalhos estritos de segurança/CSP e reverse proxy `/api/` para o backend Go.
