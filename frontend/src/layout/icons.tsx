import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps): IconProps {
  return { viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": true, focusable: false, ...props };
}

/** Play: solid triangle, the universal "start" shape. */
export function PlayIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="11" fill="currentColor" opacity="0.18" />
      <path d="M9 6.8v10.4a.8.8 0 0 0 1.2.7l8.2-5.2a.8.8 0 0 0 0-1.4L10.2 6.1A.8.8 0 0 0 9 6.8Z" fill="currentColor" />
    </svg>
  );
}

/** Learn: open book for study and PGN review. */
export function LearnIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path
        d="M3 5.8A1.8 1.8 0 0 1 4.8 4H11v15.5l-6.2-1.2A1.8 1.8 0 0 1 3 16.5V5.8Z"
        fill="currentColor"
        opacity="0.72"
      />
      <path
        d="M21 5.8A1.8 1.8 0 0 0 19.2 4H13v15.5l6.2-1.2a1.8 1.8 0 0 0 1.8-1.8V5.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Settings: three sliders with knobs. */
export function SettingsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="3" y="5.2" width="18" height="2.6" rx="1.3" fill="currentColor" opacity="0.35" />
      <rect x="3" y="10.7" width="18" height="2.6" rx="1.3" fill="currentColor" opacity="0.35" />
      <rect x="3" y="16.2" width="18" height="2.6" rx="1.3" fill="currentColor" opacity="0.35" />
      <circle cx="8" cy="6.5" r="3" fill="currentColor" />
      <circle cx="16" cy="12" r="3" fill="currentColor" />
      <circle cx="10" cy="17.5" r="3" fill="currentColor" />
    </svg>
  );
}

/** Profile: head and shoulders. */
export function ProfileIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="8" r="4.4" fill="currentColor" />
      <path d="M3.5 21c0-4.4 3.8-7.2 8.5-7.2s8.5 2.8 8.5 7.2a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

/** Logo placeholder: knight glyph plus product name until a real logo exists. */
export function LogoMark(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect width="24" height="24" rx="4" fill="currentColor" />
      <text x="12" y="18.5" textAnchor="middle" fontSize="17" fill="var(--color-paper)" fontFamily="Segoe UI Symbol, Noto Sans Symbols 2, DejaVu Sans, sans-serif">
        {"\u265E\uFE0E"}
      </text>
    </svg>
  );
}

/** Speaker with two acoustic waves: active audio cue state. */
export function SoundOnIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 9.5h3.6L12.5 5v14l-4.9-4.5H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z" fill="currentColor" />
      <path
        d="M15.8 8.6a5 5 0 0 1 0 6.8M18.6 6a8.6 8.6 0 0 1 0 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Speaker with diagonal cross: muted audio cue state. */
export function SoundOffIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 9.5h3.6L12.5 5v14l-4.9-4.5H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z" fill="currentColor" />
      <path
        d="m16 9 5 6m0-6-5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
