import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, Link } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import BoardPage from "../pages/BoardPage";
import { AuthProvider } from "./api/AuthProvider";
import { BoardProvider } from "./BoardProvider";
import { CoachSettingsProvider } from "./CoachSettingsProvider";
import { CURRENT_MATCH_STORAGE_KEY } from "./useChessGame";

function TestApp() {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <SoundProvider>
        <CoachSettingsProvider>
          <AuthProvider>
            <BoardProvider>
              <nav>
                <Link to="/">Tabuleiro</Link>
                <Link to="/other">Outra aba</Link>
              </nav>
              <Routes>
                <Route path="/" element={<BoardPage />} />
                <Route path="/other" element={<div>Outra página</div>} />
              </Routes>
            </BoardProvider>
          </AuthProvider>
        </CoachSettingsProvider>
      </SoundProvider>
    </MemoryRouter>
  );
}

describe("BoardProvider", () => {
  beforeEach(() => {
    localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
  });

  it("preserves board state when switching routes and returning to BoardPage", async () => {
    const user = userEvent.setup();
    render(<TestApp />);

    // Start a 2-player local match so no Stockfish worker is needed
    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));

    // Make 1. e4
    await user.click(screen.getByRole("button", { name: /^e2,/i }));
    await user.click(screen.getByRole("button", { name: /^e4,/i }));
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();

    // Switch to another tab
    await user.click(screen.getByRole("link", { name: "Outra aba" }));
    expect(screen.getByText("Outra página")).toBeInTheDocument();

    // Switch back to BoardPage
    await user.click(screen.getByRole("link", { name: "Tabuleiro" }));

    // Board state is preserved (still Black's turn, setup is not reopened)
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();
  });

  it("persists and restores current match from localStorage across full reload", async () => {
    const user = userEvent.setup();
    render(<TestApp />);

    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));
    await user.click(screen.getByRole("button", { name: /^e2,/i }));
    await user.click(screen.getByRole("button", { name: /^e4,/i }));
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();

    // Simulate F5 / full page reload
    cleanup();
    render(<TestApp />);

    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();
  });
});
