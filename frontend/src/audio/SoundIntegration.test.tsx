import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { BotEngine, ChooseMoveRequest, UciMove } from "../chess/bot/types";
import BoardPage from "../pages/BoardPage";
import SettingsPage from "../pages/SettingsPage";
import { ThemeProvider } from "../theme/ThemeProvider";
import { SOUND_STORAGE_KEY } from "./soundContext";
import { SoundProvider } from "./SoundProvider";
import type { SoundCue } from "./soundEvents";
import type { SoundSynthesizer } from "./soundSynth";

class FakeSynth implements SoundSynthesizer {
  readonly played: SoundCue[] = [];
  disposed = false;

  play(cue: SoundCue): void {
    this.played.push(cue);
  }

  dispose(): void {
    this.disposed = true;
  }
}

class FakeBotEngine implements BotEngine {
  readonly calls: { req: ChooseMoveRequest; resolve: (m: UciMove) => void }[] = [];
  chooseMove(req: ChooseMoveRequest): Promise<UciMove> {
    return new Promise<UciMove>((resolve, reject) => {
      req.signal?.addEventListener(
        "abort",
        () => {
          const err = new Error("Busca cancelada.");
          err.name = "AbortError";
          reject(err);
        },
        { once: true },
      );
      this.calls.push({ req, resolve });
    });
  }
  newGame(): void {}
  cancel(): void {}
  dispose(): void {}
}

describe("SoundProvider, SettingsPage & BoardPage sound integration (#16)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("toggles sound in SettingsPage, persists in localStorage, and plays confirmation move-self when re-enabled", async () => {
    const user = userEvent.setup();
    const synth = new FakeSynth();

    render(
      <ThemeProvider>
        <SoundProvider synth={synth}>
          <SettingsPage />
        </SoundProvider>
      </ThemeProvider>,
    );

    const toggle = screen.getByRole("switch", { name: /Efeitos sonoros/i });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    expect(synth.played).toEqual([]);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem(SOUND_STORAGE_KEY)).toBe("on");
    expect(synth.played).toEqual(["move-self"]);
  });

  it("plays game-start, move-self, move-opponent, illegal, capture, and game-end cues, while keeping undo and openSetup silent", async () => {
    const user = userEvent.setup();
    const synth = new FakeSynth();
    const engine = new FakeBotEngine();

    render(
      <SoundProvider synth={synth}>
        <BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />
      </SoundProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    expect(synth.played).toEqual(["game-start"]);

    // Select e2 and click illegal square e5 -> illegal sound
    fireEvent.click(screen.getByRole("button", { name: /^e2,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^e5,/i }), { detail: 0 });
    expect(synth.played).toEqual(["game-start", "illegal"]);

    // Legal quiet move e2 -> e4
    fireEvent.click(screen.getByRole("button", { name: /^e2,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^e4,/i }), { detail: 0 });
    expect(synth.played).toEqual(["game-start", "illegal", "move-self"]);

    // Bot reply d7 -> d5
    await act(async () => {
      engine.calls[0].resolve({ from: "d7", to: "d5" });
    });
    expect(synth.played).toEqual(["game-start", "illegal", "move-self", "move-opponent"]);

    // Capture e4 x d5
    fireEvent.click(screen.getByRole("button", { name: /^e4,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^d5,/i }), { detail: 0 });
    expect(synth.played).toEqual(["game-start", "illegal", "move-self", "move-opponent", "capture"]);

    await act(async () => {
      engine.calls[1].resolve({ from: "d8", to: "d5" });
    });
    expect(synth.played).toEqual([
      "game-start",
      "illegal",
      "move-self",
      "move-opponent",
      "capture",
      "capture",
    ]);

    // Undo stays silent
    const countBeforeUndo = synth.played.length;
    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(synth.played).toHaveLength(countBeforeUndo);

    // Resign triggers game-end, and Nova partida afterward stays silent
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    await user.click(screen.getByRole("button", { name: /Confirmar desistência\?/i }));
    expect(synth.played[synth.played.length - 1]).toBe("game-end");

    const countAfterResign = synth.played.length;
    await user.click(screen.getByRole("button", { name: "Nova partida" }));
    expect(synth.played).toHaveLength(countAfterResign);
  });

  it("plays only move-self on implicit first move without stacking game-start, and supports header quick mute", async () => {
    const user = userEvent.setup();
    const synth = new FakeSynth();
    const engine = new FakeBotEngine();

    render(
      <SoundProvider synth={synth}>
        <BoardPage gameOptions={{ engineFactory: () => engine, minBotMoveMs: 0 }} />
      </SoundProvider>,
    );

    // Implicit start directly on board without clicking Iniciar partida
    fireEvent.click(screen.getByRole("button", { name: /^e2,/i }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^e4,/i }), { detail: 0 });
    expect(synth.played).toEqual(["move-self"]);

    // Mute via quick toggle in BoardPage header
    const headerSwitch = screen.getByRole("switch", { name: /Efeitos sonoros/i });
    await user.click(headerSwitch);
    expect(headerSwitch).toHaveAttribute("aria-checked", "false");

    // Bot reply arrives while muted -> no new sound played
    await act(async () => {
      engine.calls[0].resolve({ from: "e7", to: "e5" });
    });
    expect(synth.played).toEqual(["move-self"]);
  });

  it("keeps PromotionDialog opening silent and plays promote only after piece confirmation", async () => {
    const user = userEvent.setup();
    const synth = new FakeSynth();

    render(
      <SoundProvider synth={synth}>
        <BoardPage gameOptions={{ minBotMoveMs: 0 }} />
      </SoundProvider>,
    );

    await user.click(screen.getByRole("radio", { name: /2 jogadores/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    synth.played.length = 0;

    // March a-pawn to promotion: a4, b5, axb5, a6, bxa6, h6, a7, h5, axb8=N
    const play = (from: string, to: string) => {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${from},`, "i") }), { detail: 0 });
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${to},`, "i") }), { detail: 0 });
    };

    play("a2", "a4");
    play("b7", "b5");
    play("a4", "b5");
    play("a7", "a6");
    play("b5", "a6");
    play("h7", "h6");
    play("a6", "a7");
    play("h6", "h5");

    const countBeforePromoTarget = synth.played.length;
    play("a7", "b8");
    // Dialog is open; no sound played yet!
    expect(screen.getByRole("dialog", { name: /Escolha a peça da promoção/i })).toBeInTheDocument();
    expect(synth.played).toHaveLength(countBeforePromoTarget);

    // Choose Knight on b8 (captures knight on b8 without giving check to e8) -> "promote"
    await user.click(screen.getByRole("button", { name: /^cavalo$/i }));
    expect(synth.played[synth.played.length - 1]).toBe("promote");
  });

  it("includes visible label text in accessible switch names (WCAG 2.5.3), honors stored 'off', and keeps undo/new-game after checkmate silent", async () => {
    const user = userEvent.setup();
    localStorage.setItem(SOUND_STORAGE_KEY, "off");
    const synth = new FakeSynth();

    render(
      <SoundProvider synth={synth}>
        <BoardPage gameOptions={{ minBotMoveMs: 0 }} />
      </SoundProvider>,
    );

    const headerSwitch = screen.getByRole("switch", { name: /Som: mudo/i });
    expect(headerSwitch).toHaveAttribute("aria-checked", "false");

    // Re-enable sound via header switch -> plays confirmation move-self and updates visible accessible name
    await user.click(headerSwitch);
    expect(screen.getByRole("switch", { name: /Som: ligado/i })).toHaveAttribute("aria-checked", "true");
    expect(synth.played).toEqual(["move-self"]);

    await user.click(screen.getByRole("radio", { name: /2 jogadores/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    synth.played.length = 0;

    // Fool's mate: 1. f3 e5 2. g4 Qh4#
    const play = (from: string, to: string) => {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${from},`, "i") }), { detail: 0 });
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${to},`, "i") }), { detail: 0 });
    };
    play("f2", "f3");
    play("e7", "e5");
    play("g2", "g4");
    play("d8", "h4");

    expect(synth.played).toEqual(["move-self", "move-opponent", "move-self", "game-end"]);

    // Undo from checkmate must NOT re-emit game-end or move sounds
    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(synth.played).toEqual(["move-self", "move-opponent", "move-self", "game-end"]);

    // Re-deliver checkmate, then Nova partida -> stays silent
    play("d8", "h4");
    expect(synth.played[synth.played.length - 1]).toBe("game-end");
    const lenAfterMate = synth.played.length;
    await user.click(screen.getByRole("button", { name: "Nova partida" }));
    expect(synth.played).toHaveLength(lenAfterMate);
  });
});
