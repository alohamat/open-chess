import type { Color, PieceSymbol, Square } from "chess.js";
import { BADGE_VISUALS, CLASSIFICATION_META } from "../chess/review/classification";
import type { MoveClassification } from "../chess/review/types";
import { buildArrowPolygonPoints, squareBoardCoords, type BoardArrow } from "./boardArrows";
import ClassificationBadge from "./ClassificationBadge";
import PieceIcon from "./PieceIcon";
import type { DragState } from "./useBoardInteraction";

export interface BoardBadgeOverlay {
  square: Square;
  classification: MoveClassification;
}

interface BoardArrowOverlaysProps {
  drawnArrows: BoardArrow[];
  rightDrag: BoardArrow | null;
  bestMoveArrow?: BoardArrow | null;
  flipped: boolean;
}

export function BoardArrowOverlays({
  drawnArrows,
  rightDrag,
  bestMoveArrow,
  flipped,
}: BoardArrowOverlaysProps) {
  const arrowPoints = bestMoveArrow
    ? buildArrowPolygonPoints(bestMoveArrow.from, bestMoveArrow.to, flipped)
    : null;

  return (
    <>
      {(drawnArrows.length > 0 || (rightDrag && rightDrag.from !== rightDrag.to)) && (
        <svg
          viewBox="0 0 8 8"
          aria-hidden="true"
          focusable="false"
          data-testid="drawn-arrows"
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        >
          {drawnArrows.map((arrow) => {
            const pts = buildArrowPolygonPoints(arrow.from, arrow.to, flipped);
            if (!pts) return null;
            return (
              <polygon
                key={`${arrow.from}-${arrow.to}`}
                points={pts}
                fill="#f59e0b"
                fillOpacity="0.82"
                stroke="#451a03"
                strokeWidth="0.035"
                strokeLinejoin="round"
              />
            );
          })}
          {rightDrag &&
            rightDrag.from !== rightDrag.to &&
            (() => {
              const pts = buildArrowPolygonPoints(rightDrag.from, rightDrag.to, flipped);
              if (!pts) return null;
              return (
                <polygon
                  points={pts}
                  fill="#f59e0b"
                  fillOpacity="0.55"
                  stroke="#451a03"
                  strokeWidth="0.035"
                  strokeLinejoin="round"
                />
              );
            })()}
        </svg>
      )}

      {arrowPoints && bestMoveArrow && (
        <svg
          viewBox="0 0 8 8"
          aria-hidden="true"
          focusable="false"
          data-testid="best-move-arrow"
          data-from={bestMoveArrow.from}
          data-to={bestMoveArrow.to}
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        >
          <polygon
            points={arrowPoints}
            fill="#2ea043"
            fillOpacity="0.9"
            stroke="#14291a"
            strokeWidth="0.045"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </>
  );
}

interface BoardFloatingOverlaysProps {
  badgeOverlay?: BoardBadgeOverlay | null;
  flipped: boolean;
  drag: DragState | null;
  dragPiece: { type: PieceSymbol; color: Color } | null;
}

export function BoardFloatingOverlays({
  badgeOverlay,
  flipped,
  drag,
  dragPiece,
}: BoardFloatingOverlaysProps) {
  const badgePos = badgeOverlay ? squareBoardCoords(badgeOverlay.square, flipped) : null;
  const badgeVisual = badgeOverlay ? BADGE_VISUALS[badgeOverlay.classification] : null;
  const badgeMeta = badgeOverlay ? CLASSIFICATION_META[badgeOverlay.classification] : null;

  return (
    <>
      {badgeOverlay && badgePos && badgeVisual && badgeMeta && (
        <div
          key={`${badgeOverlay.square}:${badgeOverlay.classification}`}
          style={{
            left: `${badgePos.col * 12.5}%`,
            top: `${badgePos.row * 12.5}%`,
            width: "12.5%",
            height: "12.5%",
          }}
          className="pointer-events-none absolute z-30"
        >
          <div
            className={`absolute flex h-full w-full items-start justify-end ${
              badgePos.row === 0 ? "top-0" : "-top-[12%]"
            } ${badgePos.col === 7 ? "right-0" : "-right-[12%]"}`}
          >
            <ClassificationBadge
              classification={badgeOverlay.classification}
              size="board"
              square={badgeOverlay.square}
              testId="board-move-badge"
            />
          </div>

          {(badgeOverlay.classification === "brilliant" ||
            badgeOverlay.classification === "great") && (
            <span
              aria-hidden="true"
              style={{ backgroundColor: badgeVisual.bg, color: badgeVisual.fg }}
              className="absolute z-30 rounded-full px-2 py-1 text-[10px] leading-none font-extrabold whitespace-nowrap opacity-0 shadow-[0_2px_6px_rgba(0,0,0,0.45)] animate-[title-fly_1.1s_ease-in-out_forwards] sm:text-xs"
            >
              {badgeMeta.label}
            </span>
          )}
        </div>
      )}

      {drag && dragPiece && (
        <span
          aria-hidden
          className={`piece ${dragPiece.color === "w" ? "piece-w" : "piece-b"} pointer-events-none fixed z-50 flex items-center justify-center`}
          style={{
            left: drag.x - drag.size / 2,
            top: drag.y - drag.size / 2,
            width: drag.size,
            height: drag.size,
            cursor: "grabbing",
          }}
        >
          <PieceIcon type={dragPiece.type} color={dragPiece.color} className="size-[86%]" />
        </span>
      )}
    </>
  );
}
