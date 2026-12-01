import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
});
