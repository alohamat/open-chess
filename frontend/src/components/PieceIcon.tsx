import type { Color, PieceSymbol } from "chess.js";
import { DEFAULT_PIECE_SET, isExternalPieceSet, type PieceSetId } from "../chess/pieceSets";
import { useOptionalTheme } from "../theme/ThemeProvider";

interface PieceIconProps {
  type: PieceSymbol;
  color: Color;
  pieceSet?: PieceSetId;
  className?: string;
}

interface Palette {
  fill: string;
  stroke: string;
  detail: string;
}

function getPalette(color: Color): Palette {
  if (color === "w") {
    return {
      fill: "var(--piece-w-fill, #fffaf0)",
      stroke: "var(--piece-w-stroke, #231a12)",
      detail: "var(--piece-w-stroke, #231a12)",
    };
  }
  return {
    fill: "var(--piece-b-fill, #2b2118)",
    stroke: "var(--piece-b-stroke, #140e09)",
    detail: "var(--piece-b-detail, #dfd2be)",
  };
}

function NeoPiece({ type, color }: { type: PieceSymbol; color: Color }) {
  const { fill, stroke, detail } = getPalette(color);
  const sw = 1.8;

  switch (type) {
    case "k":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 6v6M19.5 8.5h6" />
          <path d="M15 16c0-3 3.5-5 7.5-5s7.5 2 7.5 5c0 4.5-4.5 9-7.5 11-3-2-7.5-6.5-7.5-11z" />
          <path d="M11 38c0-5 2.5-8.5 5.5-10.5h12c3 2 5.5 5.5 5.5 10.5H11z" />
          <rect x="10" y="36" width="25" height="3.5" rx="1.75" />
          <path d="M15 32.5h15" fill="none" stroke={detail} />
        </g>
      );
    case "q":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="13" r="2.2" />
          <circle cx="15" cy="9.5" r="2.2" />
          <circle cx="22.5" cy="8" r="2.2" />
          <circle cx="30" cy="9.5" r="2.2" />
          <circle cx="37" cy="13" r="2.2" />
          <path d="M9.5 15.5L14 29h17l4.5-13.5-7 7.5-6-12-6 12-7-7.5z" />
          <rect x="10.5" y="34.5" width="24" height="4" rx="2" />
          <path d="M13 29h19l1.5 5.5h-22L13 29z" />
          <path d="M13.5 32h18" fill="none" stroke={detail} />
        </g>
      );
    case "r":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M11.5 10h5v3h3.5v-3h5v3h3.5v-3h5v7l-2.5 2.5H14L11.5 17v-7z" />
          <path d="M14.5 19.5h16l1.5 14h-19l1.5-14z" />
          <rect x="10" y="33.5" width="25" height="5" rx="2" />
          <path d="M15 23.5h15" fill="none" stroke={detail} />
        </g>
      );
    case "b":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="8.5" r="2.3" />
          <path d="M22.5 11.5c-6 3.5-8.5 9.5-5.5 16.5h11c3-7 .5-13-5.5-16.5z" />
          <rect x="11" y="34" width="23" height="4.5" rx="2.25" />
          <path d="M15 28h15l1.5 6h-18L15 28z" />
          <path d="M19.5 18.5l6 4M18 22.5l5-4" fill="none" stroke={detail} />
        </g>
      );
    case "n":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 34c.5-7 5-10 7-13-2.5 1-5 1.5-7.5 0-2-1.2-1.5-4.5 1-6.5l5-4.5 1-3.5 4 2.5c6 0 11 4.5 11.5 13.5.3 5-1 8.5-2.5 11.5H13z" />
          <rect x="10.5" y="34" width="24" height="4.5" rx="2.25" />
          <circle cx="17.5" cy="14" r="1.2" fill={detail} stroke="none" />
          <path d="M27.5 14.5c2.5 3.5 3.5 8 3 15.5" fill="none" stroke={detail} strokeWidth={1.3} />
        </g>
      );
    case "p":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="13.5" r="5" />
          <path d="M16 21.5c0-1.5 2.5-2.5 6.5-2.5s6.5 1 6.5 2.5c0 1.2-1.5 2-3.5 2.3l2.5 10.2h-11l2.5-10.2c-2-.3-3.5-1.1-3.5-2.3z" />
          <rect x="12" y="34" width="21" height="4.5" rx="2.25" />
          <path d="M18 23.8h9" fill="none" stroke={detail} strokeWidth={1.3} />
        </g>
      );
  }
}

function PixelPiece({ type, color }: { type: PieceSymbol; color: Color }) {
  const { fill, stroke, detail } = getPalette(color);

  switch (type) {
    case "k":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M7 1h2v1h2v2H9v1h3v2h2v3h-1v2h-1v2H4v-2H3v-2H2V7h2V5h3V4H5V2h2V1z" />
          <path fill={fill} d="M7 2h2v1H7V2zM5 6h6v1h2v3h-1v2H4v-2H3V7h2V6zM4 13h8v1H4v-1z" />
          <path fill={detail} d="M5 12h6v1H5v-1z" />
          <path fill={stroke} d="M3 14h10v1H3v-1z" />
        </g>
      );
    case "q":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M2 3h2v2H2V3zm5-1h2v2H7V2zm5 1h2v2h-2V3zM3 6h2v2h2V5h2v3h2V6h2v5h-1v3H4v-3H3V6z" />
          <path fill={fill} d="M4 7h1v2h2V6h2v3h2V7h1v4h-1v2H5v-2H4V7z" />
          <path fill={detail} d="M5 12h6v1H5v-1z" />
          <path fill={stroke} d="M3 14h10v1H3v-1z" />
        </g>
      );
    case "r":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M3 2h2v2h2V2h2v2h2V2h2v4h-1v2h-1v5h1v2H4v-2h1V8H4V6H3V2z" />
          <path fill={fill} d="M4 3h1v2h2V3h2v2h2V3h1v3h-1v2H5V6H4V3zm2 5h4v5H6V8z" />
          <path fill={detail} d="M5 13h6v1H5v-1z" />
        </g>
      );
    case "b":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M7 1h2v2H7V1zM5 4h6v2h1v4h-1v2h1v3H4v-3h1v-2H4V6h1V4z" />
          <path fill={fill} d="M6 5h4v1h1v4h-1v2H6v-2H5V6h1V5z" />
          <path fill={detail} d="M7 7h2v1H7V7zm-2 5h6v1H5v-1z" />
        </g>
      );
    case "n":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M6 2h3v1h3v2h1v5h-1v3h1v2H4v-2h2v-2h1V9H4V8H3V5h2V4h1V2z" />
          <path fill={fill} d="M7 3h2v1h2v1h1v5h-1v3H7v-2h1V8H5V7H4V5h2V4h1V3z" />
          <path fill={detail} d="M6 5h1v1H6V5zm4 2h1v4h-1V7z" />
        </g>
      );
    case "p":
      return (
        <g shapeRendering="crispEdges">
          <path fill={stroke} d="M6 3h4v1h1v4h-1v1h1v2h1v4H4v-4h1V9h1V8H5V4h1V3z" />
          <path fill={fill} d="M6 4h4v4H6V4zm0 5h4v2h1v3H5v-3h1V9z" />
          <path fill={detail} d="M6 12h4v1H6v-1z" />
        </g>
      );
  }
}

function MinimalPiece({ type, color }: { type: PieceSymbol; color: Color }) {
  const { fill, stroke, detail } = getPalette(color);
  const sw = 1.7;

  switch (type) {
    case "k":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 6.5v5.5M20 9h5" />
          <polygon points="15,15 30,15 26.5,28 18.5,28" />
          <rect x="12" y="33.5" width="21" height="4.5" rx="1" />
          <path d="M16.5 28h12l1.5 5.5h-15L16.5 28z" />
          <path d="M17 31h11" fill="none" stroke={detail} strokeWidth={1.3} />
        </g>
      );
    case "q":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="9" r="2.2" />
          <polygon points="10,14 16,24 22.5,12 29,24 35,14 31,31 14,31" />
          <rect x="12" y="33.5" width="21" height="4.5" rx="1" />
          <path d="M15 31h15v2.5H15z" />
        </g>
      );
    case "r":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 11h4v3h3.5v-3h4v3H28v-3h4v6H13v-6z" />
          <rect x="15.5" y="17" width="14" height="16.5" />
          <rect x="12" y="33.5" width="21" height="4.5" rx="1" />
        </g>
      );
    case "b":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="8.5" r="2" />
          <path d="M22.5 11.5L30 28.5H15L22.5 11.5z" />
          <path d="M19.5 19.5h6" fill="none" stroke={detail} />
          <rect x="12" y="33.5" width="21" height="4.5" rx="1" />
          <path d="M15 28.5h15l1 5H14l1-5z" />
        </g>
      );
    case "n":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <polygon points="14,33.5 18,21 11.5,19 19,10 26,9 32,16 30,33.5" />
          <circle cx="19" cy="14" r="1.1" fill={detail} stroke="none" />
          <rect x="12" y="33.5" width="21" height="4.5" rx="1" />
        </g>
      );
    case "p":
      return (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="14.5" r="4.5" />
          <polygon points="18,21 27,21 30,33.5 15,33.5" />
          <rect x="13" y="33.5" width="19" height="4.5" rx="1" />
        </g>
      );
  }
}

export default function PieceIcon({ type, color, pieceSet, className = "size-full" }: PieceIconProps) {
  const ctx = useOptionalTheme();
  const activeSet = pieceSet ?? ctx?.pieceSet ?? DEFAULT_PIECE_SET;

  if (isExternalPieceSet(activeSet)) {
    const src = `/pieces/${activeSet}/${color}${type.toUpperCase()}.svg`;
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`piece-svg select-none object-contain ${color === "w" ? "piece-w" : "piece-b"} ${className}`}
      />
    );
  }

  const viewBox = activeSet === "pixel" ? "0 0 16 16" : "0 0 45 45";

  return (
    <svg
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
      className={`piece-svg ${color === "w" ? "piece-w" : "piece-b"} ${className}`}
    >
      {activeSet === "neo" && <NeoPiece type={type} color={color} />}
      {activeSet === "pixel" && <PixelPiece type={type} color={color} />}
      {activeSet === "minimal" && <MinimalPiece type={type} color={color} />}
    </svg>
  );
}
