const AUTO_FLIP_2P_STORAGE_KEY = "open-chess:auto-flip-2p";

export function readAutoFlip2P(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_FLIP_2P_STORAGE_KEY);
    if (raw === "false" || raw === "0") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeAutoFlip2P(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_FLIP_2P_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors (e.g. private browsing).
  }
}
