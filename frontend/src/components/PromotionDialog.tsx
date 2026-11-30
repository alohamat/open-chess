import { useEffect, useRef } from "react";
import type { Color } from "chess.js";
import type { PromotionPiece } from "../chess/useChessGame";
import { PIECE_NAME } from "../chess/pieces";
import PieceIcon from "./PieceIcon";

const CHOICES: PromotionPiece[] = ["q", "r", "b", "n"];

interface Props {
  color: Color;
  onChoose: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

export default function PromotionDialog({ color, onChoose, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label="Escolha a peça da promoção"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(92%,24rem)] rounded-sm border-4 border-ink bg-paper p-4 text-ink backdrop:bg-ink/60"
    >
      <p className="font-display text-lg font-bold">Promover peão para:</p>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {CHOICES.map((p, i) => (
          <button
            key={p}
            type="button"
            autoFocus={i === 0}
            aria-label={PIECE_NAME[p]}
            onClick={() => onChoose(p)}
            className="flex aspect-square min-h-11 flex-col items-center justify-center rounded-sm border-2 border-ink bg-surface hover:bg-surface-strong active:translate-y-px active:bg-surface-strong"
          >
            <span className={`inline-flex size-10 items-center justify-center ${color === "w" ? "piece-w" : "piece-b"} piece-static`} aria-hidden>
              <PieceIcon type={p} color={color} />
            </span>
            <span className="mt-1 text-xs font-semibold">{PIECE_NAME[p]}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="mt-3 min-h-11 w-full rounded-sm border-2 border-ink px-3 font-semibold hover:bg-surface active:translate-y-px"
      >
        Cancelar lance
      </button>
    </dialog>
  );
}

