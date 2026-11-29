# Design: Efeitos Sonoros (#16), Revisão de Partida e Bot Treinador (#14, #15, #17)

**Data:** 2026-11-28
**Repositório:** `alohamat/open-chess`
**Modo antislop:** `during` (escolhido na sessão)

## 1. Intenção e Motivação

O `open-chess` já permite partidas locais e contra o Stockfish WASM com três temas visuais (`Clássico`, `Escuro` e `Vidro`). Hoje faltam dois pilares centrais da experiência de jogar e evoluir no xadrez:
1. **Resposta sonora imediata (#16):** ouvir o toque seco da peça na madeira, a batida mais firme numa captura, o alerta de xeque e o encerramento da partida dá ritmo tátil ao jogo sem exigir que o jogador olhe para o texto de status a cada lance.
2. **Revisão de Partida e Bot Treinador (#14, #15, #17):** jogadores querem entender onde acertaram ou erraram com a linguagem visual consagrada do Chess.com em português (`Brilhante`, `Grande lance`, `Melhor`, `Excelente`, `Bom`, `Teórico`, `Imprecisão`, `Erro`, `Chance perdida` e `Capivara`), tanto após o término de qualquer partida quanto ao vivo em partidas de treino contra o **Bot treinador**.

## 2. Objetivos, Não-Objetivos e Anti-Objetivos

### Objetivos
- Entregar o trabalho em **duas etapas isoladas**, cada uma em sua branch dedicada com Pull Request mesclado na `main` e fechamento das respectivas issues:
  1. **Etapa 1 (Issue #16):** Efeitos sonoros estilo Chess.com sintetizados via Web Audio API e controles de áudio.
  2. **Etapa 2 (Issues #14, #15 e #17):** Motor de análise Stockfish dedicado, classificador de 10 selos estilo Chess.com PT-BR, modo **Bot treinador** em tempo real e interface completa de **Revisão de Partida**.
- Manter 100% de execução local no navegador (sem backend e sem chaves de API externas), preservando funcionamento offline e privacidade.
- Cumprir contraste WCAG AA, navegação por teclado, alvos de toque de no mínimo 44x44 px e compatibilidade nos três temas (`Clássico`, `Escuro` e `Vidro`).

### Não-Objetivos
- Persistência em banco de dados ou histórico de múltiplas partidas passadas.
- Importação/exportação de arquivos PGN externos ou upload de pacotes de som customizados.
- Controle deslizante de volume contínuo (0 a 100%) ou música de fundo.

### Anti-Objetivos (o que tornaria a entrega uma falha mesmo funcionando)
- Sons eletrônicos estridentes de 8-bit/arcade em vez de timbres curtos e percussivos de peças de tabuleiro.
- Permitir usar a Revisão de Partida no meio de uma partida normal para trapacear contra outro jogador ou contra o bot comum.
- Travar a thread principal da interface ou atrasar o lance do bot porque a avaliação da revisão está disputando o mesmo Worker.
- Comentários genéricos inventados que não correspondam ao que aconteceu de fato no tabuleiro (`antislop` R-17, R-36, R-38).

## 3. Restrições e Diretrizes Visuais (`antislop`)

- **Design Read (`antislop` Part 3):**
  > Reading this as: aplicativo web de xadrez artesanal para jogadores casuais e estudantes do jogo, em estilo de tabuleiro de clube com tipografia serifada editorial e bordas marcadas, dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.
- **Exceções aprovadas pelo autor sob o protocolo `R-37`:**
  1. **Paleta semântica dos 10 selos (`R-29`):** aprovada a manutenção das cores semânticas estilo Chess.com (turquesa, azul, verdes, sépia, âmbar, laranja e vermelhos) por constituírem notação visual de domínio do xadrez, desde que calibradas com bordas e contraste WCAG AA nos três temas.
  2. **Ícone de estrela no selo `Melhor` (`R-04`):** aprovado como convenção direta de *Best Move* do Chess.com, desenhado em SVG autoral.
- **Razões explícitas de design (`R-31`):**
  - *Tipografia:* `Georgia` (`font-display`) nos títulos e placares de precisão preserva a voz de livro/clube já existente no projeto; `font-mono` na lista de lances e leitura numérica da barra (`+1.4`, `M3`) alinha colunas de notação algébrica sem pulos horizontais.
  - *Bordas e raios:* `border-2 border-line` e `rounded-sm` mantêm coesão com os botões e painéis existentes; apenas os selos circulares sobre as casas usam `rounded-full` para se destacarem das casas quadradas do tabuleiro (`R-11`).
  - * Movimento (`MOTION 1`):* apenas transições funcionais curtas na altura/largura da barra de avaliação (`transition-[height,width] duration-200`) respeitando `prefers-reduced-motion: reduce`; zero pulsos infinitos (`R-19`).
  - *Textos (`R-02`):* proibido o uso de travessão longo (em dash) em qualquer texto de interface, comentário ou mensagem do treinador.

## 4. Abordagens Arquiteturais Consideradas

1. **Abordagem A (Escolhida pelo autor): Worker dedicado de Análise (`AnalysisEngine`) separado do `BotEngine`, com cache incremental por posição.**
   - O `BotEngine` existente segue exclusivo para escolher lances do bot (`UCI_LimitStrength` + `UCI_Elo`). Um segundo Worker do `stockfish-19-lite-single` é instanciado sob demanda (`lazy`) apenas quando o **Bot treinador** está ativo ou quando o usuário abre **Revisar partida**, rodando sempre em força máxima (`UCI_LimitStrength = false`) e `MultiPV = 2`. Um cache em memória indexado pela chave FEN normalizada evita recalcular posições já avaliadas durante a partida ao abrir a revisão final.
   - *Trade-off aceito:* consome um segundo Web Worker (~1,8 MB WASM reaproveitado do cache do navegador) durante análise/treino, eliminando contenção de fila com o turno do bot e evitando reconfigurar `UCI_LimitStrength` a cada lance.
2. **Abordagem B (Descartada): Worker único compartilhado entre jogo e análise.**
   - Economizaria um Worker, mas dobraria o tempo de resposta por jogada no modo treinador e exigiria alternar `UCI_LimitStrength` e `MultiPV` continuamente, sujando a tabela de hash do Stockfish.
3. **Abordagem C (Descartada): Heurística em JS puro ao vivo + Stockfish apenas no pós-jogo.**
   - Seria leve durante a partida, mas perderia táticas de múltiplos lances (cravadas, mates forçados, sacrifícios válidos) e entraria em contradição com a Revisão pós-jogo.

## 5. Especificação Detalhada: Etapa 1 — Efeitos Sonoros (#16)

### 5.1 Arquitetura de Áudio (`frontend/src/audio/`)
- **`soundSynth.ts`:** sintetizador Web Audio API puro, sem arquivos externos:
  - Desbloqueia/cria `AudioContext` preguiçosamente na primeira interação do usuário; se `AudioContext` não existir (como no `jsdom`) ou falhar, opera como *no-op* silencioso sem rejeições não tratadas.
  - Timbres curtos baseados em impulsos de ruído filtrado (`BiquadFilterNode` bandpass/lowpass) combinados a osciladores curtos com decaimento exponencial rápido, simulando madeira e evitando ondas quadradas estridentes:
    - `game-start`: duplo toque ascendente suave indicando início de partida.
    - `move-self`: batida seca de peça de madeira em tom médio.
    - `move-opponent`: batida seca de madeira levemente mais grave para diferenciar o lance adversário.
    - `capture`: impacto mais encorpado com transiente agudo curto de captura.
    - `castle`: dois toques rápidos de madeira separados por ~65ms (rei + torre).
    - `promote`: arpejo curto de três notas percussivas celebrando a coroação.
    - `move-check`: toque de madeira acompanhado de ressonância aguda curta de alerta.
    - `illegal`: batida dupla abafada grave quando um destino ilegal é rejeitado no tabuleiro.
    - `game-end`: acorde curto e definido encerrando a partida (xeque-mate, empate ou desistência).
- **Precedência determinística por evento (decisão do autor + detalhamento de precedência):**
  - Ao aplicar um lance, exatamente **um** som é disparado na seguinte ordem de prioridade:
    `game-end` > `move-check` > `promote` > `castle` > `capture` > `move-self` / `move-opponent`.
  - `startMatch` explícito dispara `game-start`. *(Escolha do construtor: quando o jogador inicia implicitamente arrastando a primeira peça branca sem clicar antes em "Iniciar partida", toca apenas o som do lance para não sobrepor `game-start` + `move-self` no mesmo milissegundo; `undo` e `openSetup` não disparam sons de fim de jogo nem de captura).*
- **`SoundProvider.tsx`:**
  - Contexto React global montado em `App.tsx` (junto ao `ThemeProvider`), persistindo `enabled: boolean` (padrão `true`) na chave `open-chess:sound` do `localStorage`.
  - Expõe `{ soundEnabled, setSoundEnabled, toggleSound, playSound }`.

### 5.2 Controles de Interface (#16)
- **`SettingsPage.tsx`:** nova seção **Som** com botão/interruptor acessível (`role="switch"`, `aria-checked`, altura mínima `44px`, `border-2 border-line`), rótulo claro e reprodução de `move-self` ao ativar para dar retorno imediato.
- **`BoardPage.tsx`:** botão compacto no cabeçalho ao lado do título `Jogar` (`min-h-11`, `border-2 border-line`, SVG autoral `SoundOnIcon` / `SoundOffIcon` em `layout/icons.tsx` + texto visível em telas `sm:` e `aria-label` descritivo em todas as larguras) permitindo silenciar/ativar sem desmontar uma partida em andamento.

## 6. Especificação Detalhada: Etapa 2 — Revisão de Partida e Bot Treinador (#14, #15, #17)

### 6.1 Motor de Análise UCI (`frontend/src/chess/review/analysisEngine.ts`)
- Interface `AnalysisEngine`:
  - `evaluatePosition(req: { fen: string; movetimeMs?: number; depth?: number; multiPv?: 1 | 2; signal?: AbortSignal }): Promise<PositionEvaluation>`
  - `dispose(): void`
- Detalhes de avaliação:
  - Posições terminais (`isCheckmate`, `isDraw` no `chess.js`) retornam imediatamente sem acionar o Worker (`mateWhite: 0` com vencedor definido no xeque-mate; `cpWhite: 0` em empates).
  - Para posições não terminais, envia `setoption name UCI_LimitStrength value false`, `setoption name MultiPV value <multiPv>`, `position fen <fen>` e `go movetime <ms>` (padrão `150ms` na revisão completa e no modo treinador; configurável por injeção para testes instantâneos).
  - Faz parsing das linhas `info ... multipv <k> ... score <cp X | mate Y> ... pv <m1 m2 ...>` retendo a maior profundidade alcançada até o `bestmove`.
  - Converte escores do ponto de vista do lado a jogar (padrão UCI) para **perspectiva fixa das Brancas** (`cpWhite`, `mateWhite`) e expõe utilitários para converter para a perspectiva de quem fez o lance.
  - Mantém cache em memória (`Map<string, PositionEvaluation>`) indexado pelos 4 primeiros campos do FEN (`peças turno roque enPassant`).

### 6.2 Livro de Aberturas, Classificador de 10 Selos e Precisão (`frontend/src/chess/review/`)
- **Livro de Aberturas (`openingBook.ts`):**
  - Catálogo compacto embutido mapeando sequências iniciais de lances SAN / prefixos FEN (até o lance 6 / semilance 12) aos nomes consagrados em português (ex.: `Abertura Italiana`, `Ruy López`, `Defesa Siciliana`, `Gambito da Dama`, `Defesa Francesa`, `Defesa Caro-Kann`, `Abertura Inglesa`, `Sistema Londres`, `Defesa Índia do Rei`, `Defesa Escandinava`, `Gambito do Rei`, `Quatro Cavalos`, `Petrov`).
- **Probabilidade de Vitória e Precisão (`classification.ts`):**
  - Conversão de centipawns para porcentagem de vitória esperada (`0..100`):
    `winPercent(cp) = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)`.
    Mates forçados a favor do jogador mapeiam para `100` (com leve desempate interno por distância do mate) e mates forçados contra mapeiam para `0`.
  - Perda esperada do lance (`winLoss`): `max(0, winBeforeMover - winAfterMover)`.
  - Precisão individual do lance (`0..100`):
    `moveAccuracy = clamp(0, 100, 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669)`, garantindo piso alto para lances `book` (`100`), `brilliant` / `great` / `best` (`>= 98`).
  - **Precisão da partida por cor (`Brancas` e `Pretas`):** média aritmética simples das precisões dos lances da respectiva cor, arredondada para 1 casa decimal (`ex.: 84,6%`), ou `null` se aquela cor não tiver lances. *(Escolha do construtor: média harmônica ponderada com média simples mantém estabilidade em partidas curtas; usaremos média simples das precisões por lance calibrada pela curva exponencial padrão CAPS/Lichess).*
- **Os 10 Selos e Regras de Classificação (em ordem de avaliação):**
  1. **`book` (`Teórico`):** posição resultante (até semilance 12) consta no `openingBook`.
  2. **`brilliant` (`Brilhante`, `!!`):** `winLoss <= 2.5`, posição final não perdedora (`winAfterMover >= 42`), posição inicial não trivialmente ganha (`winBeforeMover <= 90`) e o lance realiza um **sacrifício válido de material** (deixa peça de maior valor exposta a captura vantajosa imediata do rival ou entrega material líquido em troca de compensação mantendo a avaliação).
  3. **`great` (`Grande lance`, `!`):** lance coincide com a escolha #1 da engine (ou `winLoss <= 2.0`) e satisfaz ao menos uma condição crítica:
     - *Único lance bom:* existe segunda linha (`MultiPV 2`) com queda `winLine1 - winLine2 >= 15` enquanto `winAfterMover >= 35`; ou
     - *Achado decisivo:* encontra mate forçado inédito (em 2+ lances) ou reverte posição equilibrada/inferior para clara vantagem onde a 2ª opção falharia.
  4. **`best` (`Melhor`, `★`):** lance jogado é exatamente o `bestMove` da posição anterior (ou `winLoss <= 1.0`).
  5. **`excellent` (`Excelente`):** `winLoss <= 4.0`.
  6. **`good` (`Bom`):** `winLoss <= 8.5`.
  7. **`miss` (`Chance perdida`):** o lance imediatamente anterior do oponente foi imprecisão/erro/capivara que abriu oportunidade tática clara (`winBeforeMover >= 65` com salto `>= 15` pontos sobre o turno anterior, ou mate forçado disponível em até 3 lances), e o jogador deixou a chance escapar (`winLoss > 10`) sem cair diretamente numa derrota autoinfligida (`winAfterMover >= 32`).
  8. **`inaccuracy` (`Imprecisão`, `?!`):** `winLoss <= 15.0`.
  9. **`mistake` (`Erro`, `?`):** `winLoss <= 25.0`.
  10. **`blunder` (`Capivara`, `??`):** `winLoss > 25.0`, ou permite mate forçado que não existia antes, ou derruba posição ganha/empatada (`winBeforeMover >= 45`) para posição perdida (`winAfterMover <= 18`).

### 6.3 Frases Curtas Determinísticas (`coachComments.ts`)
Cada lance analisado recebe uma explicação curta em português gerada por fatos verificáveis do `chess.js` + `PositionEvaluation` (zero texto genérico vago):
- **Mate entregue:** `"Xeque-mate!"`
- **Mate permitido (novo mate contra):** `"Cuidado: esse lance permite mate forçado em N."`
- **Mate perdido (havia mate a favor e escapou):** `"Existia mate em N começando com <melhorSAN>."`
- **Peça pendurada (erro/capivara deixando peça atacada sem defesa equivalente):** `"Você deixou <artigo + peça> pendurada em <casa>."` (ex.: `"Você deixou sua dama pendurada em d5."`)
- **Captura vantajosa ignorada (`bestMove` capturava peça livre/maior valor):** `"Havia captura vantajosa em <casa> com <melhorSAN>."`
- **Sacrifício brilhante:** `"Sacrifício brilhante! Entrega material mantendo ataque forte."`
- **Único lance (`Grande lance`):** `"Grande lance! Única jogada que sustenta a posição."`
- **Abertura (`Teórico`):** `"Lance teórico: <Nome da Abertura>."`
- **Demais lances:** frases curtas ancoradas no `melhorSAN` quando subótimo (`"Imprecisão: <melhorSAN> mantinha pressão maior."`, `"Erro: <melhorSAN> era necessário aqui."`, `"Capivara: <melhorSAN> evitava ficar perdido."`) ou confirmação enxuta quando positivo (`"Melhor lance da engine."`, `"Lance sólido, segue o plano da posição."`).

### 6.4 Modo "Bot Treinador" ao Vivo
- **Configuração (`MatchSetupPanel.tsx` & `MatchConfig`):**
  - `MatchConfig` recebe `coachMode: boolean` (padrão `false`).
  - Quando `config.mode === "bot"`, exibe um interruptor acessível **"Jogar contra o bot treinador"** com descrição curta: *"Avalia seus lances ao vivo com selos, dicas e opção de refazer erros."*
  - No resumo recolhido da partida em andamento, indica quando o modo treinador está ativo.
- **Comportamento durante a partida (`coachMode === true`):**
  - A **Barra de Avaliação** fica visível desde o lance 1.
  - A cada lance aplicado (do jogador ou do bot), o histórico de avaliações analisa o par `(fenAntes, fenDepois)` em segundo plano via `AnalysisEngine` sem bloquear nem atrasar o `BotEngine`.
  - O último lance exibe seu selo na casa de destino no `Board` e todos os lances avaliados mostram o mini-selo na lista `Lances`.
  - Um cartão **Treinador** aparece na coluna lateral destacando o último lance do jogador (ou a abertura nos primeiros lances) com o selo, o nome da classificação e a frase explicativa curta.
  - Quando o último lance do jogador é classificado como `Imprecisão`, `Erro`, `Chance perdida` ou `Capivara` (e a partida não foi desistida):
    - Exibe o botão **"Tentar outro lance"**, que desfaz o lance do jogador (e a eventual resposta do bot se ela já tiver ocorrido, cancelando busca pendente do bot) e limpa o alerta daquele lance desfeito.
    - Exibe o botão alternador **"Ver melhor lance" / "Ocultar melhor lance"**, que desenha ou esconde a seta SVG do `bestMove` no tabuleiro (evitando entregar a resposta antes de o jogador decidir se quer tentar de novo sozinho).

### 6.5 Interface de Revisão de Partida Pós-Jogo (#15)
- **Disponibilidade:**
  - Em partidas normais (`local` ou `bot` com `coachMode === false`), o botão **"Revisar partida"** só aparece quando `status.kind !== "playing"` e `history.length > 0`.
  - Em partidas com `coachMode === true`, ao terminar o jogo o botão **"Revisar partida"** também aparece e abre quase instantaneamente reaproveitando o cache já calculado ao vivo.
- **Estados da Revisão (`R-27`):**
  - *Carregando:* barra de progresso real (`Analisando lance X de Y...`), porcentagem concluída e botão **"Cancelar revisão"**.
  - *Erro:* mensagem clara caso o Worker de análise falhe + botão **"Tentar novamente"** e **"Sair da revisão"**.
  - *Pronto:* exibe o painel completo de Revisão substituindo os controles de jogo na lateral enquanto `reviewOpen === true`, travando movimentação manual de peças no tabuleiro (`interactive={false}`).
- **Componentes Visuais da Revisão:**
  1. **Barra de Avaliação (`EvaluationBar.tsx`):**
     - **Desktop (`lg:`):** coluna vertical (`w-7`) imediatamente à esquerda do tabuleiro, acompanhando a orientação (`flipped`: brancas embaixo quando `flipped=false`, pretas embaixo quando `flipped=true`).
     - **Mobile/Tablet (`< lg`):** barra horizontal (`h-6 w-full`) imediatamente acima do tabuleiro para não roubar largura das casas em telas estreitas (`R-03`).
     - Exibe o valor numérico (`+1.2`, `0.0`, `-M2`) com contraste verificado sobre fundo sólido/pílula interna legível em ambos os lados.
  2. **Sobreposições no Tabuleiro (`Board.tsx`):**
     - **Selo na casa de destino (`move.to`):** medalha circular com borda contrastante no canto superior direito da casa de destino do lance inspecionado (posicionada dentro da célula nas casas da fileira 8 / coluna direita para nunca ser cortada por `overflow-hidden`).
     - **Seta SVG do Melhor Lance:** camada `<svg viewBox="0 0 8 8" pointer-events="none">` sobre o tabuleiro desenhando seta verde-esmeralda com contorno escuro de `bestMove.from` até `bestMove.to` quando o lance revisado não foi o melhor (com interruptor para mostrar/ocultar).
  3. **Painel Lateral de Revisão (`GameReviewPanel.tsx`):**
     - **Resumo da Partida:** placar lado a lado de **Precisão das Brancas (%)** e **Precisão das Pretas (%)** + grade enxuta com a contagem de cada um dos 10 selos por cor.
     - **Cartão do Lance Atual (`Semilance k / N`):** notação do lance (`ex.: 14. Dxf7+`), selo + rótulo (`Brilhante`), avaliação (`+4.2`) e frase explicativa curta (incluindo qual era o melhor lance quando aplicável).
     - **Controles de Navegação (todos com alvo `>= 44x44 px`):** `Início (|<)`, `Anterior (<)`, `Próximo (>)`, `Fim (>|)`, atalho **"Próximo erro"** (salta ciclicamente entre erros/chances perdidas/capivaras) e botão **"Sair da revisão"** (além de **"Nova partida"**). Suporte a setas `ArrowLeft` / `ArrowRight` / `Home` / `End` no teclado quando o modo Revisão estiver ativo.
     - **Lista de Lances Interativa:** cada lance renderizado como `<button>` com seu mini-selo, destacando o lance selecionado (`aria-current="step"`) e fazendo scroll suave até ele; clicar salta diretamente para aquele semilance, e avançar um semilance dispara o efeito sonoro correspondente via `useSound()`.

## 7. Decisões Deixadas ao Construtor
- Calibragem fina de frequências/durações dos envelopes Web Audio API dentro do perfil amadeirado definido.
- Valores exatos dos códigos hexadecimais de cada um dos 10 selos em cada tema, desde que todos passem na fórmula WCAG AA (`>= 4.5:1` para texto normal e `>= 3.0:1` para ícones/bordas não textuais).
- Escolha do lance inicial focado ao abrir a Revisão concluída (iniciar no último lance da partida, permitindo ir ao início com `|<` ou pular direto com `"Próximo erro"`).
- Sincronização das descrições das issues `#14`, `#15` e `#17` via `gh issue edit` para registrar o modo **Bot treinador**.
