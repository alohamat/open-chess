import { BADGE_VISUALS, CLASSIFICATION_META } from "../chess/review/classification";
import type { MoveClassification } from "../chess/review/types";

function BadgeGlyph({ classification }: { classification: MoveClassification }) {
  switch (classification) {
    case "brilliant":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <path
            d="M6.8 4.2h3.5l-.55 9.6H7.35L6.8 4.2Zm1.75 11.5a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Zm5.15-11.5h3.5l-.55 9.6h-2.4l-.55-9.6Zm1.75 11.5a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z"
            fill="currentColor"
          />
        </svg>
      );
    case "great":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <path
            d="M10 4.2h4l-.65 9.7h-2.7L10 4.2ZM12 15.8a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4Z"
            fill="currentColor"
          />
        </svg>
      );
    case "best":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[70%] w-[70%]">
          <path
            d="m12 3.1 2.75 5.58 6.15.9-4.45 4.34 1.05 6.13L12 17.16l-5.5 2.89 1.05-6.13-4.45-4.34 6.15-.9L12 3.1Z"
            fill="currentColor"
          />
        </svg>
      );
    case "excellent":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[70%] w-[70%]">
          <path
            d="M9.5 11V6.8A2.3 2.3 0 0 1 11.8 4.5l.6.1a1.6 1.6 0 0 1 1.2 1.9l-.7 3.5h4.3a2 2 0 0 1 1.96 2.4l-1.1 5.5a2 2 0 0 1-1.96 1.6H9.5V11Zm-4 0h2.5v8.5H5.5a1 1 0 0 1-1-1V12a1 1 0 0 1 1-1Z"
            fill="currentColor"
          />
        </svg>
      );
    case "good":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[72%] w-[72%]">
          <path
            d="m9.6 16.6-4.5-4.5 2.2-2.2 2.3 2.3 7.3-7.3 2.2 2.2-9.5 9.5Z"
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
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[76%] w-[76%]">
          <text
            x="12"
            y="17.2"
            textAnchor="middle"
            fontSize="15"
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
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[76%] w-[76%]">
          <text
            x="12"
            y="17.6"
            textAnchor="middle"
            fontSize="17"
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
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[68%] w-[68%]">
          <path
            d="M6.4 4.6 12 10.2l5.6-5.6 2 2L14 12.2l5.6 5.6-2 2L12 14.2l-5.6 5.6-2-2 5.6-5.6-5.6-5.6 2-2Z"
            fill="currentColor"
          />
        </svg>
      );
    case "blunder":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-[76%] w-[76%]">
          <text
            x="12"
            y="17.2"
            textAnchor="middle"
            fontSize="14.8"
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
  const spec = BADGE_VISUALS[classification];

  if (withLabel) {
    return (
      <span
        data-testid={testId}
        data-classification={classification}
        style={{ backgroundColor: spec.bg, color: spec.fg }}
        className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1a120a] px-2.5 py-0.5 text-xs font-extrabold tracking-tight shadow-[0_0_0_1.5px_#fffaf0,0_2px_4px_rgba(0,0,0,0.28)]"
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
      ? "size-5 border-[1.5px] border-[#1a120a] shadow-[0_0_0_1px_#fffaf0]"
      : size === "board"
        ? `h-[34%] w-[34%] min-h-4 min-w-4 shadow-[0_1px_3px_rgba(0,0,0,0.45)] ${
            (classification === "brilliant" || classification === "great")
              ? "animate-[badge-pop_0.28s_cubic-bezier(0.22,1,0.36,1)_0.8s_backwards]"
              : "animate-[badge-pop_0.28s_cubic-bezier(0.22,1,0.36,1)]"
          }`
        : "size-7 border-2 border-[#1a120a] shadow-[0_0_0_1.5px_#fffaf0]";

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

