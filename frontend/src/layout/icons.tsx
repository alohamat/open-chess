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
