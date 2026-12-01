import { Chess, type Move, type Square } from "chess.js";
import { useCallback, useMemo, useState } from "react";
import { useSound } from "../audio/soundContext";
import { resolveMoveSound } from "../audio/soundEvents";
import { boardSnapshotAtFen } from "../chess/boardSnapshot";
import {
  clearPuzzleProgress,
  filterPuzzles,
  getPuzzleStateAtStep,
  loadPuzzleProgress,
  parseUciMove,
  recordPuzzleSolved,
  validatePuzzleMove,
} from "../chess/puzzles/puzzleEngine";
import {
  CURATED_PUZZLES,
  PUZZLE_DATASET_ATTRIBUTION,
  PUZZLE_DIFFICULTY_META,
  PUZZLE_THEME_META,
} from "../chess/puzzles/puzzlesData";
import type {
  PuzzleDifficulty,
  PuzzleItem,
  PuzzleProgressMap,
  PuzzleStatus,
  PuzzleTheme,
} from "../chess/puzzles/types";
import type { PendingPromotion, PromotionPiece } from "../chess/useChessGame";
import Board from "./Board";
import MaterialBar from "./MaterialBar";

const THEME_OPTIONS = Object.values(PUZZLE_THEME_META);
const DIFFICULTY_OPTIONS = Object.values(PUZZLE_DIFFICULTY_META);

export interface PuzzleTrainerProps {
  puzzles?: PuzzleItem[];
}

export default function PuzzleTrainer({ puzzles = CURATED_PUZZLES }: PuzzleTrainerProps) {
  const { playSound } = useSound();

  const [themeFilter, setThemeFilter] = useState<PuzzleTheme | "all">("all");
  const [difficultyFilter, setDifficultyFilter] = useState<PuzzleDifficulty | "all">("all");
  const [onlyUnsolved, setOnlyUnsolved] = useState(false);
  const [progress, setProgress] = useState<PuzzleProgressMap>(() => loadPuzzleProgress());

  const filteredPuzzles = useMemo(
    () =>
      filterPuzzles(puzzles, {
        theme: themeFilter,
        difficulty: difficultyFilter,
        onlyUnsolved,
        progress,
      }),
    [difficultyFilter, onlyUnsolved, progress, puzzles, themeFilter],
  );

  const [selectedId, setSelectedId] = useState<string>(() => puzzles[0]?.id ?? "");

  const activePuzzle = useMemo(() => {
    if (filteredPuzzles.length === 0) return null;
    return filteredPuzzles.find((p) => p.id === selectedId) ?? filteredPuzzles[0];
  }, [filteredPuzzles, selectedId]);

  const initialColor = useMemo(() => {
    if (!activePuzzle) return "w" as const;
    return new Chess(activePuzzle.fen).turn();
  }, [activePuzzle]);

  const [stepIndex, setStepIndex] = useState(0);
  const [currentFen, setCurrentFen] = useState<string>(() => activePuzzle?.fen ?? new Chess().fen());
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [status, setStatus] = useState<PuzzleStatus>("playing");
  const [attempts, setAttempts] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [pending, setPending] = useState<PendingPromotion | null>(null);
  const [flipped, setFlipped] = useState(() => initialColor === "b");
  const [solutionStep, setSolutionStep] = useState(0);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);

  const loadPuzzle = useCallback((puzzle: PuzzleItem) => {
    const turn = new Chess(puzzle.fen).turn();
    setSelectedId(puzzle.id);
    setStepIndex(0);
    setCurrentFen(puzzle.fen);
    setLastMove(null);
    setStatus("playing");
    setAttempts(0);
    setShowHint(false);
    setPending(null);
    setFlipped(turn === "b");
    setSolutionStep(0);
    setFeedbackNote(null);
  }, []);

  const handleFilterChange = useCallback(
    (
      nextTheme: PuzzleTheme | "all",
      nextDifficulty: PuzzleDifficulty | "all",
      nextOnlyUnsolved: boolean,
    ) => {
      setThemeFilter(nextTheme);
      setDifficultyFilter(nextDifficulty);
      setOnlyUnsolved(nextOnlyUnsolved);
      const nextList = filterPuzzles(puzzles, {
        theme: nextTheme,
        difficulty: nextDifficulty,
        onlyUnsolved: nextOnlyUnsolved,
        progress,
      });
      if (nextList.length > 0 && !nextList.some((p) => p.id === activePuzzle?.id)) {
        loadPuzzle(nextList[0]);
      }
    },
    [activePuzzle?.id, loadPuzzle, progress, puzzles],
  );

  const activeFen = useMemo(() => {
    if (!activePuzzle) return new Chess().fen();
    if (status === "solution") {
      return getPuzzleStateAtStep(activePuzzle, solutionStep).fen;
    }
    return currentFen;
  }, [activePuzzle, currentFen, solutionStep, status]);

  const activeLastMove = useMemo(() => {
    if (!activePuzzle) return null;
    if (status === "solution") {
      return getPuzzleStateAtStep(activePuzzle, solutionStep).lastMove;
    }
    return lastMove;
  }, [activePuzzle, lastMove, solutionStep, status]);

  const boardState = useMemo(() => boardSnapshotAtFen(activeFen), [activeFen]);

  const legalTargets = useCallback(
    (from: Square): Move[] => new Chess(activeFen).moves({ square: from, verbose: true }),
    [activeFen],
  );

  const executePlayerMove = useCallback(
    (from: Square, to: Square, promotion?: PromotionPiece): boolean => {
      if (!activePuzzle || (status !== "playing" && status !== "wrong")) return false;

      const result = validatePuzzleMove(
        activePuzzle,
        stepIndex,
        currentFen,
        from,
        to,
        promotion,
      );

      if (!result.valid) {
        playSound("illegal");
        return false;
      }

      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);

      if (!result.correct) {
        playSound("illegal");
        setStatus("wrong");
        setFeedbackNote("Lance incorreto. Tente outro lance ou use uma dica.");
        return false;
      }

      const afterPlayer = new Chess(
        result.opponentReply ? result.nextFen : result.nextFen,
      );
      const moveToPlaySound = result.opponentReply?.move ?? result.playedMove;
      playSound(
        resolveMoveSound({
          move: moveToPlaySound,
          inCheck: afterPlayer.inCheck(),
          gameOver: afterPlayer.isGameOver(),
          mode: "local",
          playerColor: initialColor,
        }),
      );

      setCurrentFen(result.nextFen);
      setLastMove(result.opponentReply?.move ?? result.playedMove);
      setStepIndex(result.nextStepIndex);

      if (result.solved) {
        setStatus("solved");
        setFeedbackNote("Exercício resolvido! Excelente cálculo.");
        setProgress((prev) => recordPuzzleSolved(prev, activePuzzle.id, nextAttempts, showHint));
      } else {
        setStatus("playing");
        setFeedbackNote("Bom lance! Continue a sequência.");
      }

      return true;
    },
    [activePuzzle, attempts, currentFen, initialColor, playSound, showHint, status, stepIndex],
  );

  const handleBoardMove = useCallback(
    (from: Square, to: Square): boolean => {
      if (!activePuzzle || (status !== "playing" && status !== "wrong")) return false;
      const g = new Chess(currentFen);
      const matching = g.moves({ square: from, verbose: true }).filter((m) => m.to === to);
      if (matching.length === 0) return false;
      if (matching.some((m) => m.promotion)) {
        setPending({ from, to });
        return true;
      }
      return executePlayerMove(from, to);
    },
    [activePuzzle, currentFen, executePlayerMove, status],
  );

  const handlePromote = useCallback(
    (piece: PromotionPiece) => {
      if (!pending) return;
      const { from, to } = pending;
      setPending(null);
      executePlayerMove(from, to, piece);
    },
    [executePlayerMove, pending],
  );

  const handleViewSolution = useCallback(() => {
    if (!activePuzzle) return;
    setStatus("solution");
    setPending(null);
    setSolutionStep(activePuzzle.solution.length);
    setFeedbackNote("Solução exibida. Navegue pelos lances abaixo para revisar.");
  }, [activePuzzle]);

  const handleNextPuzzle = useCallback(() => {
    if (filteredPuzzles.length === 0) return;
    const currentIdx = filteredPuzzles.findIndex((p) => p.id === activePuzzle?.id);
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % filteredPuzzles.length : 0;
    loadPuzzle(filteredPuzzles[nextIdx]);
  }, [activePuzzle?.id, filteredPuzzles, loadPuzzle]);

  const hintArrow = useMemo(() => {
    if (!activePuzzle || !showHint || (status !== "playing" && status !== "wrong")) return null;
    const uci = activePuzzle.solution[stepIndex];
    if (!uci) return null;
    const parsed = parseUciMove(uci);
    return { from: parsed.from, to: parsed.to };
  }, [activePuzzle, showHint, status, stepIndex]);

  const solvedCount = useMemo(
    () => puzzles.filter((p) => Boolean(progress[p.id])).length,
    [progress, puzzles],
  );

  return (
    <div className="grid gap-4 sm:gap-6">
      {/* Filters & Progress */}
      <section
        aria-label="Filtros de exercícios"
        className="grid gap-3 rounded-sm border-2 border-line bg-surface p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="grid gap-1 text-xs font-semibold text-ink-soft">
              Tema
              <select
                aria-label="Filtrar por tema"
                value={themeFilter}
                onChange={(e) =>
                  handleFilterChange(
                    e.target.value as PuzzleTheme | "all",
                    difficultyFilter,
                    onlyUnsolved,
                  )
                }
                className="min-h-10 rounded-sm border-2 border-line bg-paper px-2.5 py-1 text-sm font-semibold text-ink"
              >
                <option value="all">Todos os temas ({puzzles.length})</option>
                {THEME_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-xs font-semibold text-ink-soft">
              Nível
              <select
                aria-label="Filtrar por nível"
                value={difficultyFilter}
                onChange={(e) =>
                  handleFilterChange(
                    themeFilter,
                    e.target.value as PuzzleDifficulty | "all",
                    onlyUnsolved,
                  )
                }
                className="min-h-10 rounded-sm border-2 border-line bg-paper px-2.5 py-1 text-sm font-semibold text-ink"
              >
                <option value="all">Todos os níveis</option>
                {DIFFICULTY_OPTIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label} ({d.ratingRange})
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex min-h-10 items-center gap-2 self-end rounded-sm border-2 border-line bg-paper px-3 py-1 text-sm font-semibold">
              <input
                type="checkbox"
                checked={onlyUnsolved}
                onChange={(e) =>
                  handleFilterChange(themeFilter, difficultyFilter, e.target.checked)
                }
              />
              Apenas não resolvidos
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-sm border border-line bg-paper px-2.5 py-1 text-xs font-bold">
              Resolvidos: {solvedCount}/{puzzles.length}
            </span>
            {solvedCount > 0 && (
              <button
                type="button"
                onClick={() => setProgress(clearPuzzleProgress())}
                className="min-h-9 rounded-sm border-2 border-line bg-paper px-2.5 py-1 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
              >
                Limpar progresso
              </button>
            )}
          </div>
        </div>

        {/* Exercise Selector */}
        {filteredPuzzles.length > 0 ? (
          <div
            role="list"
            aria-label="Lista de exercícios"
            className="flex gap-2 overflow-x-auto pb-1"
          >
            {filteredPuzzles.map((puzzle) => {
              const isSelected = puzzle.id === activePuzzle?.id;
              const isSolved = Boolean(progress[puzzle.id]);
              return (
                <button
                  key={puzzle.id}
                  type="button"
                  onClick={() => loadPuzzle(puzzle)}
                  className={`shrink-0 rounded-sm border-2 px-3 py-1.5 text-left text-xs font-semibold transition-colors ${
                    isSelected
                      ? "border-line bg-accent text-accent-ink"
                      : "border-line bg-paper text-ink hover:bg-surface-strong"
                  }`}
                >
                  <span className="block font-bold">
                    {isSolved ? "✓ " : ""}
                    {puzzle.title}
                  </span>
                  <span className={isSelected ? "opacity-90" : "text-ink-soft"}>
                    {PUZZLE_THEME_META[puzzle.theme].label} · {puzzle.rating}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="rounded-sm border border-line bg-paper px-3 py-2 text-sm text-ink-soft">
            Nenhum exercício encontrado para os filtros selecionados.
          </p>
        )}
      </section>

      {activePuzzle && (
        <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,38rem)_minmax(20rem,1fr)]">
          {/* Board */}
          <div className="mx-auto grid w-full max-w-[min(38rem,calc(100dvh-14rem))] min-w-0 gap-1">
            <MaterialBar rows={boardState.rows} color={flipped ? "w" : "b"} />
            <Board
              rows={boardState.rows}
              turn={boardState.turn}
              flipped={flipped}
              interactive={status === "playing" || status === "wrong"}
              lastMove={activeLastMove}
              kingInCheck={boardState.kingInCheck}
              pending={pending}
              legalTargets={legalTargets}
              onMove={handleBoardMove}
              onPromote={handlePromote}
              onCancelPromotion={() => setPending(null)}
              onIllegalMove={() => playSound("illegal")}
              bestMoveArrow={hintArrow}
            />
            <MaterialBar rows={boardState.rows} color={flipped ? "b" : "w"} />
          </div>

          {/* Exercise Details & Controls */}
          <aside className="grid min-w-0 gap-3 rounded-sm border-2 border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-bold">{activePuzzle.title}</h2>
                <p className="text-xs font-semibold text-ink-soft">
                  {PUZZLE_THEME_META[activePuzzle.theme].label} ·{" "}
                  {PUZZLE_DIFFICULTY_META[activePuzzle.difficulty].label} ({activePuzzle.rating})
                </p>
              </div>
              <span className="rounded-sm border border-line bg-paper px-2.5 py-1 text-xs font-bold">
                {boardState.turn === "w" ? "Brancas jogam" : "Pretas jogam"}
              </span>
            </div>

            <p className="text-sm text-ink-soft">
              {PUZZLE_THEME_META[activePuzzle.theme].description}
            </p>

            {feedbackNote && (
              <div
                role={status === "wrong" ? "alert" : "status"}
                aria-live="polite"
                className={`rounded-sm border-2 border-line px-3 py-2 text-sm font-semibold ${
                  status === "solved"
                    ? "bg-accent text-accent-ink"
                    : "bg-paper text-ink"
                }`}
              >
                {feedbackNote}
              </div>
            )}

            {showHint && status !== "solved" && status !== "solution" && (
              <div className="rounded-sm border border-line bg-paper px-3 py-2 text-sm">
                <span className="font-bold">Dica: </span>
                {activePuzzle.hint}
              </div>
            )}

            {(status === "solved" || status === "solution") && (
              <div className="rounded-sm border border-line bg-paper px-3 py-2 text-sm">
                <span className="font-bold">Explicação: </span>
                {activePuzzle.explanation}
              </div>
            )}

            {status === "solution" && (
              <div className="flex flex-wrap items-center gap-2 rounded-sm border border-line bg-paper p-2">
                <span className="mr-auto text-xs font-bold text-ink-soft">
                  Lance {solutionStep} / {activePuzzle.solution.length}
                </span>
                <button
                  type="button"
                  disabled={solutionStep <= 0}
                  onClick={() => setSolutionStep((s) => Math.max(0, s - 1))}
                  className="min-h-9 rounded-sm border-2 border-line bg-surface px-2.5 py-1 text-xs font-semibold disabled:opacity-45"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={solutionStep >= activePuzzle.solution.length}
                  onClick={() =>
                    setSolutionStep((s) => Math.min(activePuzzle.solution.length, s + 1))
                  }
                  className="min-h-9 rounded-sm border-2 border-line bg-surface px-2.5 py-1 text-xs font-semibold disabled:opacity-45"
                >
                  Avançar
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {(status === "playing" || status === "wrong") && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowHint(true)}
                    className="min-h-10 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
                  >
                    Dica
                  </button>
                  <button
                    type="button"
                    onClick={handleViewSolution}
                    className="min-h-10 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
                  >
                    Ver solução
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => loadPuzzle(activePuzzle)}
                className="min-h-10 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
              >
                Reiniciar
              </button>

              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="min-h-10 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
              >
                Girar tabuleiro
              </button>

              {filteredPuzzles.length > 1 && (
                <button
                  type="button"
                  onClick={handleNextPuzzle}
                  className="min-h-10 rounded-sm border-2 border-line bg-accent px-3 py-1.5 text-sm font-bold text-accent-ink hover:opacity-95 active:translate-y-px"
                >
                  Próximo exercício
                </button>
              )}
            </div>

            <footer className="border-t border-line pt-2 text-xs text-ink-soft">
              <p>
                Fonte: {activePuzzle.source}
                {activePuzzle.sourceUrl && (
                  <>
                    {" "}
                    (
                    <a
                      href={activePuzzle.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-ink"
                    >
                      lichess.org
                    </a>
                    )
                  </>
                )}
              </p>
              <p className="mt-0.5">{PUZZLE_DATASET_ATTRIBUTION}</p>
            </footer>
          </aside>
        </div>
      )}
    </div>
  );
}
