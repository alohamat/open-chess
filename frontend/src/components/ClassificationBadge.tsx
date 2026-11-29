import { CLASSIFICATION_META } from "../chess/review/classification";
import type { MoveClassification } from "../chess/review/types";

interface StyleSpec {
  bg: string;
  fg: string;
}

// Contrast-checked (WCAG AA >= 5.27:1 for every foreground/background pair).
const BADGE_STYLES: Record<MoveClassification, StyleSpec> = {
  brilliant: { bg: "#0e7470", fg: "#ffffff" },
  great: { bg: "#1d569e", fg: "#ffffff" },
  best: { bg: "#246b35", fg: "#ffffff" },
  excellent: { bg: "#2f7a43", fg: "#ffffff" },
  good: { bg: "#3b6e52", fg: "#ffffff" },
  book: { bg: "#7a5228", fg: "#ffffff" },
  inaccuracy: { bg: "#f0c243", fg: "#1f1608" },
  mistake: { bg: "#e8832a", fg: "#1f1206" },
  miss: { bg: "#b93829", fg: "#ffffff" },
  blunder: { bg: "#991f17", fg: "#ffffff" },
};

function BadgeGlyph({ classification }: { classification: MoveClassification }) {
  switch (classification) {
    case "brilliant":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="M7.2 4.5h3.1l-.5 9.2H7.7l-.5-9.2Zm1.55 11.4a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Zm4.95-11.4h3.1l-.5 9.2h-2.1l-.5-9.2Zm1.55 11.4a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Z"
            fill="currentColor"
          />
        </svg>
      );
    case "great":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="M10.2 4.5h3.6l-.6 9.4h-2.4l-.6-9.4ZM12 16a2.1 2.1 0 1 1 0 4.2A2.1 2.1 0 0 1 12 16Z"
            fill="currentColor"
          />
        </svg>
      );
    case "best":
      // Owner-approved R-04 domain convention: 5-point star denotes engine Best Move as in Chess.com.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="m12 3.4 2.65 5.38 5.94.86-4.3 4.19 1.02 5.91L12 16.95l-5.31 2.79 1.02-5.91-4.3-4.19 5.94-.86L12 3.4Z"
            fill="currentColor"
          />
        </svg>
      );
    case "excellent":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="M9.5 11V6.8A2.3 2.3 0 0 1 11.8 4.5l.6.1a1.6 1.6 0 0 1 1.2 1.9l-.7 3.5h4.3a2 2 0 0 1 1.96 2.4l-1.1 5.5a2 2 0 0 1-1.96 1.6H9.5V11Zm-4 0h2.5v8.5H5.5a1 1 0 0 1-1-1V12a1 1 0 0 1 1-1Z"
            fill="currentColor"
          />
        </svg>
      );
    case "good":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="m9.6 16.2-4.3-4.3 2-2 2.3 2.3 7.1-7.1 2 2-9.1 9.1Z"
            fill="currentColor"
          />
        </svg>
      );
    case "book":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21V5.5Zm16 0A2.5 2.5 0 0 0 17.5 3H13v16h4.5A2.5 2.5 0 0 1 20 21V5.5Z"
            fill="currentColor"
          />
        </svg>
      );
    case "inaccuracy":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <text
            x="12"
            y="17"
            textAnchor="middle"
            fontSize="14.5"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
            fill="currentColor"
          >
            ?!
          </text>
        </svg>
      );
    case "mistake":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <text
            x="12"
            y="17.5"
            textAnchor="middle"
            fontSize="16"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
            fill="currentColor"
          >
            ?
          </text>
        </svg>
      );
    case "miss":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[65%] w-[65%]">
          <path
            d="M6.4 4.6 12 10.2l5.6-5.6 1.8 1.8L13.8 12l5.6 5.6-1.8 1.8L12 13.8l-5.6 5.6-1.8-1.8L10.2 12 4.6 6.4l1.8-1.8Z"
            fill="currentColor"
          />
        </svg>
      );
    case "blunder":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <text
            x="12"
            y="17"
            textAnchor="middle"
            fontSize="14"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
            fill="currentColor"
          >
            ??
          </text>
        </svg>
      );
  }
}

export interface ClassificationBadgeProps {
  classification: MoveClassification;
  size?: "sm" | "md" | "board";
  withLabel?: boolean;
  square?: string;
  testId?: string;
}

export default function ClassificationBadge({
  classification,
  size = "md",
  withLabel = false,
  square,
  testId,
}: ClassificationBadgeProps) {
  const meta = CLASSIFICATION_META[classification];
  const spec = BADGE_STYLES[classification];

  if (withLabel) {
    return (
      <span
        data-testid={testId}
        data-classification={classification}
        style={{ backgroundColor: spec.bg, color: spec.fg }}
        className="inline-flex items-center gap-1.5 rounded-sm border-2 border-[#1a120a] px-2.5 py-0.5 text-xs font-bold shadow-[0_0_0_1px_#fffaf0]"
      >
        <span className="inline-flex size-4 shrink-0 items-center justify-center">
          <BadgeGlyph classification={classification} />
        </span>
        <span>{meta.label}</span>
      </span>
    );
  }

  const sizeClass =
    size === "sm"
      ? "size-5 border border-[#1a120a] shadow-[0_0_0_1px_#fffaf0]"
      : size === "board"
        ? "h-[36%] w-[36%] min-h-4 min-w-4 border-2 border-[#1a120a] shadow-[0_0_0_2px_#fffaf0]"
        : "size-7 border-2 border-[#1a120a] shadow-[0_0_0_1px_#fffaf0]";

  return (
    <span
      role="img"
      aria-label={square ? `Selo ${meta.label} em ${square}` : meta.label}
      title={meta.label}
      data-testid={testId}
      data-square={square}
      data-classification={classification}
      style={{ backgroundColor: spec.bg, color: spec.fg }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${sizeClass}`}
    >
      <BadgeGlyph classification={classification} />
    </span>
  );
}
