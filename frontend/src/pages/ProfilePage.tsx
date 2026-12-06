import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../chess/api/authContext";
import type { SyncStatus } from "../chess/api/types";
import type { SavedMatch } from "../chess/matchHistory";
import MatchHistoryList from "../components/MatchHistoryList";

function formatSyncStatusLabel(status: SyncStatus): string {
  switch (status) {
    case "syncing":
      return "Sincronizando partidas...";
    case "synced":
      return "Sincronizado com o servidor";
    case "offline":
      return "Modo offline: usando histórico salvo neste navegador.";
    default:
      return "Sessão ativa";
  }
}

export default function ProfilePage() {
  const navigate = useNavigate();
  const {
    user,
    matches,
    stats,
    syncStatus,
    authError,
    isAuthenticating,
    hasMoreMatches,
    isLoadingMoreMatches,
    clearAuthError,
    login,
    register,
    logout,
    syncNow,
    loadMoreMatches,
    changePassword,
    deleteAccount,
    removeMatch,
    clearAllMatches,
  } = useAuth();

  const [authTab, setAuthTab] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [localValidation, setLocalValidation] = useState<string | null>(null);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);

  const [activeAccountPanel, setActiveAccountPanel] = useState<
    "none" | "password" | "delete"
  >("none");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [accountActionError, setAccountActionError] = useState<string | null>(null);
  const [isSubmittingAccountAction, setIsSubmittingAccountAction] = useState(false);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    if (trimmed.length < 3 || trimmed.length > 24) {
      setLocalValidation(
        "Informe um nome de usuário entre 3 e 24 caracteres.",
      );
      return;
    }
    if (password.length < 6) {
      setLocalValidation("A senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    setLocalValidation(null);
    setAccountNotice(null);
    const ok =
      authTab === "login"
        ? await login(trimmed, password)
        : await register(trimmed, password);
    if (ok) {
      setPassword("");
      setActiveAccountPanel("none");
      setAccountActionError(null);
    }
  };

  const handleSwitchTab = (next: "login" | "register") => {
    setAuthTab(next);
    setLocalValidation(null);
    setAccountNotice(null);
    clearAuthError();
  };

  const handleToggleAccountPanel = (panel: "password" | "delete") => {
    setAccountActionError(null);
    setAccountNotice(null);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
    setDeletePassword("");
    setActiveAccountPanel((prev) => (prev === panel ? "none" : panel));
  };

  const handleChangePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setAccountActionError("Informe sua senha atual.");
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 72) {
      setAccountActionError("A nova senha deve ter entre 6 e 72 caracteres.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setAccountActionError("A confirmação da nova senha não confere.");
      return;
    }
    setAccountActionError(null);
    setIsSubmittingAccountAction(true);
    try {
      const result = await changePassword(currentPassword, newPassword);
      if (result.ok) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmNewPassword("");
        setActiveAccountPanel("none");
        setAuthTab("login");
        setAccountNotice(
          "Senha alterada com sucesso. Entre novamente com sua nova senha.",
        );
      } else {
        setAccountActionError(
          result.error ?? "Não foi possível alterar a senha.",
        );
      }
    } finally {
      setIsSubmittingAccountAction(false);
    }
  };

  const handleDeleteAccountSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!deletePassword) {
      setAccountActionError(
        "Informe sua senha atual para confirmar a exclusão da conta.",
      );
      return;
    }
    setAccountActionError(null);
    setIsSubmittingAccountAction(true);
    try {
      const result = await deleteAccount(deletePassword);
      if (result.ok) {
        setDeletePassword("");
        setActiveAccountPanel("none");
        setAuthTab("login");
        setAccountNotice("Sua conta foi excluída permanentemente.");
      } else {
        setAccountActionError(
          result.error ?? "Não foi possível excluir a conta.",
        );
      }
    } finally {
      setIsSubmittingAccountAction(false);
    }
  };

  const handleReview = (match: SavedMatch) => {
    navigate("/learn", {
      state: {
        matchId: match.id,
        pgn: match.pgn,
        playerColor: match.playerColor,
      },
    });
  };

  const displayError = localValidation ?? authError;

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-3 py-4 sm:px-6 sm:py-8">
      <header className="grid gap-1">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Perfil</h1>
        <p className="text-sm text-ink-soft">
          {user
            ? "Estatísticas e histórico sincronizados na sua conta."
            : "Entre na sua conta para sincronizar estatísticas entre dispositivos ou jogue localmente."}
        </p>
      </header>

      <section
        aria-labelledby="account-title"
        className="grid gap-4 rounded-sm border-2 border-line bg-surface p-4 sm:p-5"
      >
        {user ? (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid gap-1">
                <h2 id="account-title" className="font-display text-xl font-bold">
                  @{user.username}
                </h2>
                <p
                  role="status"
                  aria-live="polite"
                  className="text-sm font-semibold text-ink-soft"
                >
                  {formatSyncStatusLabel(syncStatus)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void syncNow()}
                  disabled={syncStatus === "syncing"}
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px disabled:opacity-60"
                >
                  {syncStatus === "syncing" ? "Sincronizando..." : "Sincronizar agora"}
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleAccountPanel("password")}
                  aria-expanded={activeAccountPanel === "password"}
                  className={`min-h-11 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
                    activeAccountPanel === "password"
                      ? "bg-accent text-accent-ink"
                      : "bg-paper hover:bg-surface-strong"
                  }`}
                >
                  Alterar senha
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleAccountPanel("delete")}
                  aria-expanded={activeAccountPanel === "delete"}
                  className={`min-h-11 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
                    activeAccountPanel === "delete"
                      ? "bg-accent text-accent-ink"
                      : "bg-paper hover:bg-surface-strong"
                  }`}
                >
                  Excluir conta
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
                >
                  Sair da conta
                </button>
              </div>
            </div>

            {activeAccountPanel === "password" && (
              <form
                onSubmit={(e) => void handleChangePasswordSubmit(e)}
                className="grid gap-3 rounded-sm border-2 border-line bg-paper p-4"
              >
                <div className="grid gap-0.5">
                  <h3 className="font-display text-base font-bold">Alterar senha</h3>
                  <p className="text-xs text-ink-soft">
                    Todas as sessões ativas serão encerradas após a atualização da senha.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="grid gap-1">
                    <label
                      htmlFor="account-current-password"
                      className="text-xs font-semibold"
                    >
                      Senha atual
                    </label>
                    <input
                      id="account-current-password"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (accountActionError) setAccountActionError(null);
                      }}
                      className="min-h-11 w-full rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm text-ink"
                    />
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="account-new-password"
                      className="text-xs font-semibold"
                    >
                      Nova senha
                    </label>
                    <input
                      id="account-new-password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (accountActionError) setAccountActionError(null);
                      }}
                      placeholder="Mínimo de 6 caracteres"
                      className="min-h-11 w-full rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm text-ink"
                    />
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="account-confirm-password"
                      className="text-xs font-semibold"
                    >
                      Confirmar nova senha
                    </label>
                    <input
                      id="account-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmNewPassword}
                      onChange={(e) => {
                        setConfirmNewPassword(e.target.value);
                        if (accountActionError) setAccountActionError(null);
                      }}
                      className="min-h-11 w-full rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm text-ink"
                    />
                  </div>
                </div>

                {accountActionError && (
                  <p
                    role="alert"
                    className="rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm font-semibold"
                  >
                    {accountActionError}
                  </p>
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveAccountPanel("none")}
                    className="min-h-11 rounded-sm border-2 border-line bg-surface px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingAccountAction}
                    className="min-h-11 rounded-sm border-2 border-line bg-accent px-4 py-1.5 font-display text-sm font-bold text-accent-ink hover:opacity-95 disabled:opacity-60"
                  >
                    {isSubmittingAccountAction ? "Salvando..." : "Salvar nova senha"}
                  </button>
                </div>
              </form>
            )}

            {activeAccountPanel === "delete" && (
              <form
                onSubmit={(e) => void handleDeleteAccountSubmit(e)}
                className="grid gap-3 rounded-sm border-2 border-line bg-paper p-4"
              >
                <div className="grid gap-0.5">
                  <h3 className="font-display text-base font-bold">
                    Excluir conta permanentemente
                  </h3>
                  <p className="text-xs text-ink-soft">
                    Esta ação remove permanentemente sua conta, todo o histórico sincronizado e suas sessões ativas.
                  </p>
                </div>

                <div className="grid gap-1 sm:max-w-sm">
                  <label
                    htmlFor="account-delete-password"
                    className="text-xs font-semibold"
                  >
                    Confirme com sua senha atual
                  </label>
                  <input
                    id="account-delete-password"
                    type="password"
                    autoComplete="current-password"
                    value={deletePassword}
                    onChange={(e) => {
                      setDeletePassword(e.target.value);
                      if (accountActionError) setAccountActionError(null);
                    }}
                    className="min-h-11 w-full rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm text-ink"
                  />
                </div>

                {accountActionError && (
                  <p
                    role="alert"
                    className="rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm font-semibold"
                  >
                    {accountActionError}
                  </p>
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveAccountPanel("none")}
                    className="min-h-11 rounded-sm border-2 border-line bg-surface px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingAccountAction}
                    className="min-h-11 rounded-sm border-2 border-line bg-accent px-4 py-1.5 font-display text-sm font-bold text-accent-ink hover:opacity-95 disabled:opacity-60"
                  >
                    {isSubmittingAccountAction
                      ? "Excluindo..."
                      : "Confirmar exclusão da conta"}
                  </button>
                </div>
              </form>
            )}

            {authError && (
              <p
                role="alert"
                className="rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm font-semibold"
              >
                {authError}
              </p>
            )}
          </div>
        ) : (
          <div className="grid gap-4">
            {accountNotice && (
              <p
                role="status"
                aria-live="polite"
                className="rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm font-semibold"
              >
                {accountNotice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid gap-0.5">
                <h2 id="account-title" className="font-display text-lg font-bold">
                  Conta do jogador
                </h2>
                <p className="text-xs text-ink-soft">
                  Ao entrar ou criar conta, as partidas salvas neste navegador são importadas automaticamente.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Acesso à conta"
                className="grid grid-cols-2 gap-1.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === "login"}
                  onClick={() => handleSwitchTab("login")}
                  className={`min-h-11 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-bold ${
                    authTab === "login"
                      ? "bg-accent text-accent-ink"
                      : "bg-paper text-ink hover:bg-surface-strong"
                  }`}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === "register"}
                  onClick={() => handleSwitchTab("register")}
                  className={`min-h-11 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-bold ${
                    authTab === "register"
                      ? "bg-accent text-accent-ink"
                      : "bg-paper text-ink hover:bg-surface-strong"
                  }`}
                >
                  Criar conta
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleAuthSubmit(e)}
              className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            >
              <div className="grid gap-1">
                <label htmlFor="profile-username" className="text-xs font-semibold">
                  Nome de usuário
                </label>
                <input
                  id="profile-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (localValidation) setLocalValidation(null);
                    if (accountNotice) setAccountNotice(null);
                    if (authError) clearAuthError();
                  }}
                  placeholder="ex.: capablanca"
                  className="min-h-11 w-full rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm text-ink"
                />
              </div>

              <div className="grid gap-1">
                <label htmlFor="profile-password" className="text-xs font-semibold">
                  Senha
                </label>
                <input
                  id="profile-password"
                  type="password"
                  autoComplete={
                    authTab === "login" ? "current-password" : "new-password"
                  }
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (localValidation) setLocalValidation(null);
                    if (accountNotice) setAccountNotice(null);
                    if (authError) clearAuthError();
                  }}
                  placeholder="Mínimo de 6 caracteres"
                  className="min-h-11 w-full rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm text-ink"
                />
              </div>

              <button
                type="submit"
                disabled={isAuthenticating}
                className="min-h-11 rounded-sm border-2 border-line bg-accent px-4 py-2 font-display text-sm font-bold text-accent-ink hover:opacity-95 active:translate-y-px disabled:opacity-60"
              >
                {isAuthenticating
                  ? "Autenticando..."
                  : authTab === "login"
                    ? "Entrar na conta"
                    : "Criar conta"}
              </button>
            </form>

            {displayError && (
              <p
                role="alert"
                className="rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm font-semibold"
              >
                {displayError}
              </p>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="stats-title" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="stats-title" className="font-display text-lg font-bold">
            Resumo de desempenho
          </h2>
          <p className="text-xs text-ink-soft">
            Taxa de vitória e precisão consideram partidas contra Bot e Sala privada.
          </p>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="grid gap-1 rounded-sm border-2 border-line bg-surface-strong p-4">
            <p className="text-xs font-semibold text-ink-soft">Taxa de vitória</p>
            <p className="font-mono text-3xl font-bold">
              {stats.ratedGames > 0 ? `${stats.winRate}%` : "Sem dados"}
            </p>
            <p className="text-xs text-ink-soft">
              {stats.ratedGames > 0
                ? `${stats.ratedGames} ${stats.ratedGames === 1 ? "partida contabilizada" : "partidas contabilizadas"}`
                : "Jogue contra o Bot ou em Sala privada"}
            </p>
          </div>

          <div className="grid gap-1 rounded-sm border-2 border-line bg-surface-strong p-4">
            <p className="text-xs font-semibold text-ink-soft">Precisão média</p>
            <p className="font-mono text-3xl font-bold">
              {stats.averageAccuracy !== null
                ? `${stats.averageAccuracy}%`
                : "Sem revisões"}
            </p>
            <p className="text-xs text-ink-soft">
              {stats.reviewedGames > 0
                ? `${stats.reviewedGames} ${stats.reviewedGames === 1 ? "partida revisada" : "partidas revisadas"}`
                : "Revise suas partidas com o Coach"}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Partidas</p>
            <p className="font-mono text-2xl font-bold">{stats.totalGames}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Vitórias</p>
            <p className="font-mono text-2xl font-bold">{stats.wins}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Empates</p>
            <p className="font-mono text-2xl font-bold">{stats.draws}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Derrotas</p>
            <p className="font-mono text-2xl font-bold">{stats.losses}</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="history-title" className="grid gap-3">
        <h2 id="history-title" className="font-display text-lg font-bold">
          Histórico de partidas
        </h2>
        <MatchHistoryList
          matches={matches}
          totalCount={user ? stats.totalGames : undefined}
          hasMore={Boolean(user && hasMoreMatches)}
          isLoadingMore={isLoadingMoreMatches}
          onLoadMore={user ? () => void loadMoreMatches() : undefined}
          onReview={handleReview}
          onDelete={removeMatch}
          onClearAll={matches.length > 0 ? clearAllMatches : undefined}
        />
      </section>
    </div>
  );
}
