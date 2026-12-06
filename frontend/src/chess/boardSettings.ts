import { useSyncExternalStore } from "react";

export const AUTO_FLIP_2P_STORAGE_KEY = "open-chess:auto-flip-2p";

let cachedAutoFlip2P: boolean | null = null;
const autoFlipListeners = new Set<() => void>();

function parseAutoFlipValue(raw: string | null): boolean {
  if (raw === "false" || raw === "0") return false;
  return true;
}

function notifyAutoFlipListeners(): void {
  for (const listener of autoFlipListeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== AUTO_FLIP_2P_STORAGE_KEY) return;
  const next = parseAutoFlipValue(event.newValue);
  if (cachedAutoFlip2P !== next) {
    cachedAutoFlip2P = next;
    notifyAutoFlipListeners();
  }
}

export function readAutoFlip2P(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_FLIP_2P_STORAGE_KEY);
    const value = parseAutoFlipValue(raw);
    cachedAutoFlip2P = value;
    return value;
  } catch {
    return true;
  }
}

export function writeAutoFlip2P(enabled: boolean): void {
  cachedAutoFlip2P = enabled;
  try {
    window.localStorage.setItem(AUTO_FLIP_2P_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors (e.g. private browsing).
  }
  notifyAutoFlipListeners();
}

function subscribeAutoFlip2P(listener: () => void): () => void {
  if (autoFlipListeners.size === 0 && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorageEvent);
  }
  autoFlipListeners.add(listener);
  return () => {
    autoFlipListeners.delete(listener);
    if (autoFlipListeners.size === 0) {
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", handleStorageEvent);
      }
      cachedAutoFlip2P = null;
    }
  };
}

function getAutoFlip2PSnapshot(): boolean {
  if (cachedAutoFlip2P === null) {
    cachedAutoFlip2P = readAutoFlip2P();
  }
  return cachedAutoFlip2P;
}

function getAutoFlip2PServerSnapshot(): boolean {
  return true;
}

export function useAutoFlip2P(): readonly [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(
    subscribeAutoFlip2P,
    getAutoFlip2PSnapshot,
    getAutoFlip2PServerSnapshot,
  );
  return [enabled, writeAutoFlip2P] as const;
}
