import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import type BoardComponent from "../components/Board";
import { AuthProvider } from "./api/AuthProvider";
import { BoardProvider } from "./BoardProvider";
import { CoachSettingsProvider } from "./CoachSettingsProvider";

const boardRenderSpy = vi.fn();

vi.mock("../components/Board", async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof BoardComponent }>();
  const ActualBoard = actual.default;
  return {
    default: function TrackedBoard(props: ComponentProps<typeof BoardComponent>) {
      boardRenderSpy();
      return <ActualBoard {...props} />;
    },
  };
});

import BoardPage from "../pages/BoardPage";

describe("Clock tick isolation from Board (#30)", () => {
  beforeEach(() => {
    localStorage.clear();
    boardRenderSpy.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not re-render Board during 10 Hz clock ticks while idling or after moves", () => {
    vi.useFakeTimers();

    render(
      <MemoryRouter initialEntries={["/"]}>
        <SoundProvider>
          <CoachSettingsProvider>
            <AuthProvider>
              <BoardProvider>
                <BoardPage />
              </BoardProvider>
            </AuthProvider>
          </CoachSettingsProvider>
        </SoundProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText(/2 jogadores/i));
    fireEvent.click(screen.getByRole("button", { name: "5+0" }));
    fireEvent.click(screen.getByRole("button", { name: /iniciar partida/i }));

    expect(screen.getByLabelText(/Relógio brancas: 05:00/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Relógio pretas: 05:00/i)).toBeInTheDocument();

    boardRenderSpy.mockClear();

    // Idle for 3 seconds (30 ticks at 100 ms): Board must NOT re-render
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByLabelText(/Relógio brancas: 04:57/i)).toBeInTheDocument();
    expect(boardRenderSpy).toHaveBeenCalledTimes(0);

    // Play 1. e4: Board re-renders for the actual move
    fireEvent.click(screen.getByRole("button", { name: /^e2,/i }));
    fireEvent.click(screen.getByRole("button", { name: /^e4,/i }));
    expect(boardRenderSpy.mock.calls.length).toBeGreaterThan(0);

    boardRenderSpy.mockClear();

    // Idle on Black's clock for 2 seconds (20 ticks): Board must NOT re-render
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByLabelText(/Relógio pretas: 04:58/i)).toBeInTheDocument();
    expect(boardRenderSpy).toHaveBeenCalledTimes(0);
  });
});
