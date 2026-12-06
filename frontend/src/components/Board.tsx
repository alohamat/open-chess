import type { Move, Square } from "chess.js";
import { useRef } from "react";
import { COLOR_NAME, PIECE_NAME } from "../chess/pieces";
import { BADGE_VISUALS } from "../chess/review/classification";
import type { BoardCell, PendingPromotion, PromotionPiece } from "../chess/useChessGame";
import type { BoardArrow } from "./boardArrows";
import {
  BoardArrowOverlays,
  BoardFloatingOverlays,
  type BoardBadgeOverlay,
} from "./BoardOverlays";
import PieceIcon from "./PieceIcon";
import PromotionDialog from "./PromotionDialog";
import { useBoardInteraction } from "./useBoardInteraction";

interface BoardProps {
  rows: BoardCell[][];
  turn: "w" | "b";
  flipped: boolean;
  interactive: boolean;
  lastMove: Move | null;
  kingInCheck: Square | null;
  pending: PendingPromotion | null;
  legalTargets: (from: Square) => Move[];
  onMove: (from: Square, to: Square) => boolean;
  onPromote: (piece: PromotionPiece) => void;
  onCancelPromotion: () => void;
  onIllegalMove?: () => void;
  badgeOverlay?: BoardBadgeOverlay | null;
  bestMoveArrow?: BoardArrow | null;
  premoveColor?: "w" | "b" | null;
}

export default function Board({
  rows,
  turn,
  flipped,
  interactive,
  lastMove,
  kingInCheck,
  pending,
  legalTargets,
  onMove,
  onPromote,
  onCancelPromotion,
  onIllegalMove,
  badgeOverlay,
  bestMoveArrow,
  premoveColor = null,
}: BoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);

  const {
    selected,
    premoveSelected,
    premove,
    focusSq,
    setFocusSq,
    drag,
    dragPiece,
    rejected,
    moveAnim,
    markedSquares,
    drawnArrows,
    rightDrag,
    targetMap,
    press,
    handlePointerDown,
    handleKeyDown,
  } = useBoardInteraction({
    rows,
    turn,
    flipped,
    interactive,
    lastMove,
    pending,
    legalTargets,
    onMove,
    onIllegalMove,
    premoveColor,
    boardRef,
  });

  const rankOrder = flipped ? [...rows].reverse() : rows;
  const badgeVisual = badgeOverlay ? BADGE_VISUALS[badgeOverlay.classification] : null;

  return (
    <div className="relative aspect-square w-full">
      <div
        ref={boardRef}
        role="grid"
        aria-label="Tabuleiro de xadrez"
        className="board relative grid h-full w-full grid-cols-8 overflow-hidden rounded-sm border-4 border-line shadow-[0_6px_0_0_rgba(43,33,24,0.25)] select-none"
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
      >
        {rankOrder.map((row, ri) => {
          const cells = flipped ? [...row].reverse() : row;
          return (
            <div role="row" key={ri} className="contents">
              {cells.map((cell, ci) => {
                const sq = cell.square;
                const fileIdx = sq.charCodeAt(0) - 97;
                const rankNum = Number(sq[1]);
                const isDark = (fileIdx + rankNum) % 2 === 0;
                const isSelected = selected === sq;
                const target = targetMap.get(sq);
                const isCapture = !!target && (!!cell.piece || target.flags.includes("e"));
                const isLast = lastMove?.from === sq || lastMove?.to === sq;
                const hasBadgeTint = badgeOverlay?.square === sq && badgeVisual !== null;
                const isCheck = kingInCheck === sq;
                const isRejected = rejected === sq;
                const isDragSource = drag?.moved && drag.from === sq;
                const ownPiece = !!cell.piece && cell.piece.color === turn && interactive;
                const label = [
                  sq,
                  cell.piece
                    ? `${PIECE_NAME[cell.piece.type]} ${COLOR_NAME[cell.piece.color]}`
                    : "vazio",
                  isSelected ? "selecionada" : "",
                  target ? (isCapture ? "captura possível" : "destino possível") : "",
                  isCheck ? "rei em xeque" : "",
                ]
                  .filter(Boolean)
                  .join(", ");
                const showFile = ri === 7;
                const showRank = ci === 0;

                return (
                  <div role="gridcell" key={sq} className="contents">
                    <button
                      type="button"
                      data-square={sq}
                      aria-label={label}
                      aria-pressed={isSelected}
                      tabIndex={focusSq === sq ? 0 : -1}
                      disabled={!interactive}
                      onFocus={() => setFocusSq(sq)}
                      onClick={(e) => {
                        if (e.detail === 0 && interactive && !pending) press(sq, isSelected);
                      }}
                      style={ownPiece ? { touchAction: "none" } : undefined}
                      className={[
                        "relative flex aspect-square min-w-0 items-center justify-center p-0 focus-visible:z-10 focus-visible:outline-offset-[-4px]",
                        isDark ? "bg-sq-dark" : "bg-sq-light",
                        ownPiece && !drag?.moved ? "cursor-grab" : "",
                        isRejected ? "animate-[reject_0.45s_ease-in-out]" : "",
                      ].join(" ")}
                    >
                      {hasBadgeTint ? (
                        <span
                          aria-hidden
                          style={{ backgroundColor: badgeVisual.squareTint }}
                          className="absolute inset-0"
                        />
                      ) : (
                        isLast && <span aria-hidden className="absolute inset-0 bg-[#e8c13a]/55" />
                      )}
                      {isCheck && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[radial-gradient(circle,#c8321f_0%,#c8321f99_45%,transparent_72%)]"
                        />
                      )}
                      {isSelected && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[#3f7d4a]/55 ring-4 ring-inset ring-[#1f4d2b]"
                        />
                      )}
                      {(premove?.from === sq || premove?.to === sq) && (
                        <span
                          aria-hidden
                          data-testid={`premove-square-${sq}`}
                          className="absolute inset-0 bg-[#d94136]/55 ring-2 ring-inset ring-[#991b1b]"
                        />
                      )}
                      {premoveSelected === sq && premove?.from !== sq && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[#d94136]/35 ring-2 ring-inset ring-[#991b1b]"
                        />
                      )}
                      {markedSquares.has(sq) && (
                        <span
                          aria-hidden
                          data-testid={`marked-square-${sq}`}
                          className="absolute inset-0 bg-[#e04838]/65"
                        />
                      )}
                      {target && !isCapture && (
                        <span
                          aria-hidden
                          className="absolute h-[28%] w-[28%] rounded-full bg-black/40"
                        />
                      )}
                      {target && isCapture && (
                        <span
                          aria-hidden
                          className="absolute inset-[3%] rounded-full border-[5px] border-black/45"
                        />
                      )}
                      {showRank && (
                        <span
                          aria-hidden
                          className={`absolute top-0.5 left-1 text-[clamp(0.55rem,2.4cqw,0.8rem)] leading-none font-bold ${isDark ? "text-sq-light" : "text-coord"}`}
                        >
                          {rankNum}
                        </span>
                      )}
                      {showFile && (
                        <span
                          aria-hidden
                          className={`absolute right-1 bottom-0.5 text-[clamp(0.55rem,2.4cqw,0.8rem)] leading-none font-bold ${isDark ? "text-sq-light" : "text-coord"}`}
                        >
                          {sq[0]}
                        </span>
                      )}
                      {cell.piece &&
                        (() => {
                          const animOffset = moveAnim?.offsets.get(sq);
                          return (
                            <span
                              aria-hidden
                              style={
                                animOffset
                                  ? {
                                      transform: moveAnim?.active
                                        ? "translate3d(0, 0, 0)"
                                        : `translate3d(${animOffset.dx}%, ${animOffset.dy}%, 0)`,
                                      transition: moveAnim?.active
                                        ? "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)"
                                        : "none",
                                      willChange: "transform",
                                    }
                                  : undefined
                              }
                              className={`piece relative flex size-[86%] items-center justify-center ${cell.piece.color === "w" ? "piece-w" : "piece-b"} ${isDragSource ? "opacity-30" : ""} ${animOffset ? "z-20" : ""}`}
                            >
                              <PieceIcon type={cell.piece.type} color={cell.piece.color} />
                            </span>
                          );
                        })()}
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}

        <BoardArrowOverlays
          drawnArrows={drawnArrows}
          rightDrag={rightDrag}
          bestMoveArrow={bestMoveArrow}
          flipped={flipped}
        />
      </div>

      <BoardFloatingOverlays
        badgeOverlay={badgeOverlay}
        flipped={flipped}
        drag={drag}
        dragPiece={dragPiece}
      />

      {pending && (
        <PromotionDialog color={turn} onChoose={onPromote} onCancel={onCancelPromotion} />
      )}
    </div>
  );
}
