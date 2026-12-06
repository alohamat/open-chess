import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import App from "./App";
import { SoundProvider } from "./audio/SoundProvider";
import { AuthProvider } from "./chess/api/AuthProvider";
import { BoardProvider } from "./chess/BoardProvider";
import { CoachSettingsProvider } from "./chess/CoachSettingsProvider";
import { ThemeProvider } from "./theme/ThemeProvider";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <SoundProvider>
          <CoachSettingsProvider>
            <AuthProvider>
              <BoardProvider>
                <App />
              </BoardProvider>
            </AuthProvider>
          </CoachSettingsProvider>
        </SoundProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe("App route-level code splitting (#30)", () => {
  it("renders lazy-loaded LearnPage on /learn", async () => {
    renderAt("/learn");
    expect(await screen.findByRole("heading", { name: /Aprender/i })).toBeInTheDocument();
  });

  it("renders lazy-loaded SettingsPage on /settings", async () => {
    renderAt("/settings");
    expect(await screen.findByRole("heading", { name: /Configurações/i })).toBeInTheDocument();
  });

  it("renders lazy-loaded ProfilePage on /profile", async () => {
    renderAt("/profile");
    expect(await screen.findByRole("heading", { name: /Perfil/i })).toBeInTheDocument();
  });
});
