import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BotEngine, ChooseMoveRequest, UciMove } from "../chess/bot/types";
import BoardPage from "./BoardPage";

interface PendingCall {
  req: ChooseMoveRequest;
  resolve: (move: UciMove) => void;
  reject: (err: Error) => void;
}

class UiFakeBotEngine implements BotEngine {
  readonly calls: PendingCall[] = [];

  chooseMove(req: ChooseMoveRequest): Promise<UciMove> {
    return new Promise<UciMove>((resolve, reject) => {
      const call: PendingCall = { req, resolve, reject };
      req.signal?.addEventListener(
        "abort",
        () => {
          const err = new Error("Busca cancelada.");
          err.name = "AbortError";
          reject(err);
        },
        { once: true },
      );
      this.calls.push(call);
    });
  }

  newGame(): void {}
  cancel(): void {}
  dispose(): void {}
}

describe("BoardPage Play-vs-Bot UI (#11 & #12)", () => {
  it("configures Elo presets and range slider cleanly without DOM coercion, and supports 2-player mode", async () => {
    const user = userEvent.setup();
    const engine = new UiFakeBotEngine();
    render(<BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />);

    expect(screen.getByText(/Força do Stockfish:\s*1700 Elo/i)).toBeInTheDocument();
    const slider = screen.getByRole("slider", { name: /Força do Stockfish/i }) as HTMLInputElement;
    expect(slider.value).toBe("1700");

    await user.click(screen.getByRole("button", { name: "Máximo" }));
    expect(screen.getByText(/Força do Stockfish:\s*Máximo/i)).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "3190" } });
    expect(slider.value).toBe("3190");
    expect(screen.getByText(/Força do Stockfish:\s*3190 Elo/i)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /2 jogadores/i }));
    expect(screen.queryByRole("slider", { name: /Força do Stockfish/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    expect(screen.getByText(/2 jogadores no mesmo dispositivo/i)).toBeInTheDocument();
  });

  it("plays as Black: collapses setup into summary, locks board while Stockfish thinks, and unlocks after reply", async () => {
    const user = userEvent.setup();
    const engine = new UiFakeBotEngine();
    render(<BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />);

    await user.click(screen.getByRole("radio", { name: /Pretas/i }));
    await user.click(screen.getByRole("button", { name: "1350" }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));

    expect(screen.getByText(/Contra Stockfish \(1350 Elo\)/i)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Carregando Stockfish/i);

    const e7Square = screen.getByRole("button", { name: /^e7,/i });
    expect(e7Square).toBeDisabled();

    await act(async () => {
      engine.calls[0].resolve({ from: "e2", to: "e4" });
    });

    expect(screen.getByRole("status")).toHaveTextContent(/Vez das pretas/i);
    expect(screen.getByRole("button", { name: /^e7,/i })).toBeEnabled();
    expect(screen.getByText("e4")).toBeInTheDocument();
  });

  it("supports two-click Desistir confirmation and disarms on Escape or board move (Review Focus #5)", async () => {
    const user = userEvent.setup();
    const engine = new UiFakeBotEngine();
    render(<BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />);

    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));

    // Select e2 via keyboard/click and verify fixed UTF-8 aria-label on e4
    const e2 = screen.getByRole("button", { name: /^e2,/i });
    fireEvent.click(e2, { detail: 0 });
    const e4 = screen.getByRole("button", { name: /^e4,/i });
    expect(e4.getAttribute("aria-label")).toContain("destino possível");
    fireEvent.click(e4, { detail: 0 });

    await act(async () => {
      engine.calls[0].resolve({ from: "e7", to: "e5" });
    });

    // 1st click arms confirmation; Escape disarms it
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    expect(screen.getByRole("button", { name: /Confirmar desistência\?/i })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Desistir" })).toBeInTheDocument();

    // Re-arm and make a move -> disarms immediately
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    expect(screen.getByRole("button", { name: /Confirmar desistência\?/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^g1,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^f3,/i }), { detail: 0 });
    await act(async () => {
      engine.calls[1].resolve({ from: "b8", to: "c6" });
    });
    expect(screen.getByRole("button", { name: "Desistir" })).toBeInTheDocument();

    // Two consecutive clicks resign the match
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    await user.click(screen.getByRole("button", { name: /Confirmar desistência\?/i }));
    expect(screen.getByRole("status")).toHaveTextContent(/Vitória das pretas por desistência/i);
  });

  it("displays accessible error alert and recovers when clicking Tentar novamente", async () => {
    const user = userEvent.setup();
    const engine = new UiFakeBotEngine();
    render(<BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />);

    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    fireEvent.click(screen.getByRole("button", { name: /^e2,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^e4,/i }), { detail: 0 });

    await act(async () => {
      engine.calls[0].reject(new Error("Não foi possível iniciar o Stockfish."));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/Não foi possível iniciar o Stockfish/i);
    await user.click(screen.getByRole("button", { name: /Tentar novamente/i }));

    await act(async () => {
      engine.calls[1].resolve({ from: "c7", to: "c5" });
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("c5")).toBeInTheDocument();
  });

  it("uses container-aware responsive grids in MatchSetupPanel and vertical padding on action buttons", () => {
    const engine = new UiFakeBotEngine();
    render(<BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />);

    const setupSection = screen.getByRole("region", { name: /Configurar partida/i });
    expect(setupSection.className).toContain("@container");
    expect(setupSection.innerHTML).not.toContain("min-[380px]:grid-cols-4");

    const resignBtn = screen.getByRole("button", { name: "Desistir" });
    expect(resignBtn.className).toMatch(/\bpy-\d/);
  });
});
