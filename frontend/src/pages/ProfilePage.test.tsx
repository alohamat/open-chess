import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../chess/api/AuthProvider";
import { createApiClient } from "../chess/api/client";
import { saveMatchToHistory } from "../chess/matchHistory";
import ProfilePage from "./ProfilePage";

describe("ProfilePage & Match History (#21)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("lists saved matches, downloads PGN, deletes a match, and navigates to review", async () => {
    const user = userEvent.setup();

    saveMatchToHistory({
      id: "hist-1",
      playedAt: "2026-12-01T14:30:00.000Z",
      mode: "bot",
      opponentLabel: "Stockfish (1320 Elo)",
      playerColor: "w",
      whiteName: "Você",
      blackName: "Stockfish",
      result: "1-0",
      resultReason: "Xeque-mate",
      timeControl: "3+2",
      movesCount: 4,
      accuracy: { white: 92, black: 68 },
      pgn: '[Event "Partida open-chess"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0',
    });

    const createObjectURLSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-pgn");
    const revokeObjectURLSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/learn" element={<div>Learn Review Target</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Você vs Stockfish")).toBeInTheDocument();
    expect(screen.getByText("3+2")).toBeInTheDocument();
    expect(screen.getByText("Precisão: 92%")).toBeInTheDocument();

    // Download PGN
    await user.click(screen.getByRole("button", { name: "Baixar PGN" }));
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);

    // Review navigation
    await user.click(screen.getByRole("button", { name: "Revisar" }));
    expect(screen.getByText("Learn Review Target")).toBeInTheDocument();

    createObjectURLSpy.mockRestore();
    revokeObjectURLSpy.mockRestore();
    anchorClickSpy.mockRestore();
  });

  it("deletes a match from history", async () => {
    const user = userEvent.setup();
    saveMatchToHistory({
      id: "hist-del",
      playedAt: "2026-12-01T14:30:00.000Z",
      mode: "local",
      opponentLabel: "2 jogadores",
      playerColor: "w",
      whiteName: "Brancas",
      blackName: "Pretas",
      result: "1/2-1/2",
      resultReason: "Afogamento",
      timeControl: "10+0",
      movesCount: 20,
      pgn: '[Event "Partida open-chess"]\n\n1. e4 e5 1/2-1/2',
    });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<ProfilePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Brancas vs Pretas")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Excluir partida Brancas vs Pretas" }),
    );
    expect(
      screen.getByText(/Nenhuma partida salva ainda/i),
    ).toBeInTheDocument();
  });

  it("registers an account, displays live win rate and average accuracy from backend, and signs out (#23)", async () => {
    const user = userEvent.setup();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/register") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-capa",
            user: {
              id: "u-capa",
              username: "Capablanca",
              createdAt: "2026-12-04T12:00:00Z",
              stats: {
                totalGames: 4,
                ratedGames: 4,
                wins: 3,
                draws: 0,
                losses: 1,
                winRate: 75,
                averageAccuracy: 88.4,
                reviewedGames: 3,
              },
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/sync") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            matches: [],
            stats: {
              totalGames: 4,
              ratedGames: 4,
              wins: 3,
              draws: 0,
              losses: 1,
              winRate: 75,
              averageAccuracy: 88.4,
              reviewedGames: 3,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/auth/logout") && init?.method === "POST") {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <AuthProvider apiClient={api}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("tab", { name: /Criar conta/i }));
    await user.type(screen.getByLabelText(/Nome de usuário/i), "Capablanca");
    await user.type(screen.getByLabelText(/^Senha$/i), "xadrez123");
    await user.click(screen.getByRole("button", { name: /^Criar conta$/i }));

    await waitFor(() => {
      expect(screen.getByText("@Capablanca")).toBeInTheDocument();
    });

    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("88.4%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Sair da conta/i }));
    expect(screen.queryByText("@Capablanca")).not.toBeInTheDocument();
  });

  it("shows offline fallback status when logged in and backend is unreachable (#23)", async () => {
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-off",
        user: {
          id: "u-off",
          username: "Lasker",
          createdAt: "2026-12-04T12:00:00Z",
          stats: {
            totalGames: 0,
            ratedGames: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            winRate: 0,
            averageAccuracy: null,
            reviewedGames: 0,
          },
        },
      }),
    );

    const api = createApiClient({
      baseUrl: "http://localhost:8080",
      fetchFn: async () => {
        throw new TypeError("Failed to fetch");
      },
    });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <AuthProvider apiClient={api}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Modo offline/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Sincronizar agora/i })).toBeInTheDocument();
  });

  it("surfaces 4xx sync error alert when logged in without marking offline (#27)", async () => {
    const user = userEvent.setup();
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-400",
        user: {
          id: "u-400",
          username: "Smyslov",
          createdAt: "2026-12-04T12:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let firstSync = true;
    const api = createApiClient({
      baseUrl: "http://localhost:8080",
      fetchFn: async () => {
        if (firstSync) {
          firstSync = false;
          return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ error: "Lote de partidas inválido." }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <AuthProvider apiClient={api}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Sincronizado com o servidor/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Sincronizar agora/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Lote de partidas inválido.");
    });
    expect(screen.queryByText(/Modo offline/i)).not.toBeInTheDocument();
  });

  it("changes password, deletes account, and paginates beyond 100 matches from ProfilePage (#38)", async () => {
    const user = userEvent.setup();
    const totalStats = {
      totalGames: 102,
      ratedGames: 102,
      wins: 102,
      draws: 0,
      losses: 0,
      winRate: 100,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    const makeMatch = (idx: number) => ({
      id: `match-${idx}`,
      playedAt: "2026-12-01T14:30:00.000Z",
      mode: "bot" as const,
      opponentLabel: "Stockfish",
      playerColor: "w" as const,
      whiteName: `Jogador${idx}`,
      blackName: "Stockfish",
      result: "1-0" as const,
      resultReason: "Xeque-mate",
      timeControl: "5+0",
      movesCount: 14,
      pgn: "1. e4 e5 1-0",
    });

    const firstPage = Array.from({ length: 100 }, (_, i) => makeMatch(i));
    const secondPage = [makeMatch(100), makeMatch(101)];

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-lifecycle",
        user: {
          id: "u-life",
          username: "Euwe",
          createdAt: "2026-12-04T10:00:00Z",
          stats: totalStats,
        },
      }),
    );

    let passwordChanged = false;
    let accountDeleted = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(
          JSON.stringify({
            matches: firstPage,
            stats: totalStats,
            nextCursor: "cur-2",
            hasMore: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/api/matches?") && method === "GET") {
        return new Response(
          JSON.stringify({
            matches: secondPage,
            stats: totalStats,
            nextCursor: null,
            hasMore: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/me/password") && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as {
          currentPassword: string;
          newPassword: string;
        };
        if (body.currentPassword !== "oldPass123") {
          return new Response(JSON.stringify({ error: "Senha atual incorreta." }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          });
        }
        passwordChanged = true;
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/auth/login") && method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-relogin",
            user: {
              id: "u-life",
              username: "Euwe",
              createdAt: "2026-12-04T10:00:00Z",
              stats: totalStats,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/me") && method === "DELETE") {
        accountDeleted = true;
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <AuthProvider apiClient={api}>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Exibindo 100 de 102 partidas")).toBeInTheDocument();
    });

    // Load page 2 beyond 100 matches
    await user.click(screen.getByRole("button", { name: /Carregar mais partidas/i }));
    await waitFor(() => {
      expect(screen.getByText("102 partidas salvas")).toBeInTheDocument();
      expect(screen.getByText("Jogador101 vs Stockfish")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Carregar mais partidas/i })).not.toBeInTheDocument();

    // Change password: wrong password stays signed in and shows error
    await user.click(screen.getByRole("button", { name: /Alterar senha/i }));
    await user.type(screen.getByLabelText(/^Senha atual$/i), "wrongPass");
    await user.type(screen.getByLabelText(/^Nova senha$/i), "newPass123");
    await user.type(screen.getByLabelText(/Confirmar nova senha/i), "newPass123");
    await user.click(screen.getByRole("button", { name: /Salvar nova senha/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Senha atual incorreta.");
    });
    expect(screen.getByText("@Euwe")).toBeInTheDocument();

    // Change password with correct current password succeeds and signs out with notice
    await user.clear(screen.getByLabelText(/^Senha atual$/i));
    await user.type(screen.getByLabelText(/^Senha atual$/i), "oldPass123");
    await user.click(screen.getByRole("button", { name: /Salvar nova senha/i }));

    await waitFor(() => {
      expect(passwordChanged).toBe(true);
      expect(screen.queryByText("@Euwe")).not.toBeInTheDocument();
      expect(screen.getByText(/Senha alterada com sucesso/i)).toBeInTheDocument();
    });

    // Sign back in and delete account permanently
    await user.type(screen.getByLabelText(/Nome de usuário/i), "Euwe");
    await user.type(screen.getByLabelText(/^Senha$/i), "newPass123");
    await user.click(screen.getByRole("button", { name: /Entrar na conta/i }));

    await waitFor(() => {
      expect(screen.getByText("@Euwe")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /^Excluir conta$/i }));
    await user.type(screen.getByLabelText(/Confirme com sua senha atual/i), "newPass123");
    await user.click(screen.getByRole("button", { name: /Confirmar exclusão da conta/i }));

    await waitFor(() => {
      expect(accountDeleted).toBe(true);
      expect(screen.queryByText("@Euwe")).not.toBeInTheDocument();
      expect(screen.getByText(/Sua conta foi excluída permanentemente/i)).toBeInTheDocument();
    });
  });
});
