import { NavLink, Outlet } from "react-router-dom";
import { LearnIcon, LogoMark, PlayIcon, ProfileIcon, SettingsIcon } from "./icons";

const ITEMS = [
  { to: "/", label: "Jogar", Icon: PlayIcon, color: "text-icon-play", end: true },
  { to: "/learn", label: "Aprender", Icon: LearnIcon, color: "text-icon-learn", end: false },
  { to: "/settings", label: "Configurações", Icon: SettingsIcon, color: "text-icon-settings", end: false },
  { to: "/profile", label: "Perfil", Icon: ProfileIcon, color: "text-icon-profile", end: false },
];

function Logo({ className = "" }: { className?: string }) {
  return (
    <NavLink to="/" aria-label="open-chess, página inicial" className={`flex min-h-11 items-center gap-2 font-display text-xl font-bold ${className}`}>
      <LogoMark className="size-7 shrink-0" />
      open-chess
    </NavLink>
  );
}

export default function AppLayout() {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[14rem_minmax(0,1fr)]">
      <div className="flex items-center border-b-2 border-line bg-surface px-3 md:hidden">
        <Logo />
      </div>

      <nav
        aria-label="Navegação principal"
        className="app-nav fixed inset-x-0 bottom-0 z-40 border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)] md:sticky md:inset-x-auto md:top-0 md:h-dvh md:border-t-0 md:border-r-2 md:pb-0"
      >
        <div className="hidden px-4 py-5 md:block">
          <Logo />
        </div>
        <ul className="grid grid-cols-4 gap-1 p-1 md:flex md:flex-col md:gap-1 md:p-3">
          {ITEMS.map(({ to, label, Icon, color, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-sm px-1 text-xs font-semibold hover:bg-surface-strong active:translate-y-px md:min-h-11 md:flex-row md:justify-start md:gap-3 md:px-3 md:text-base ${isActive ? "bg-surface-strong underline decoration-2 underline-offset-4" : ""}`
                }
              >
                <Icon className={`size-6 shrink-0 ${color}`} />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <main className="min-w-0 pb-20 md:pb-0">
        <Outlet />
      </main>
    </div>
  );
}
