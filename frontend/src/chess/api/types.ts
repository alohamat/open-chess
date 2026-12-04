import type { PlayerStats } from "../matchHistory";

export const AUTH_SESSION_STORAGE_KEY = "open-chess:auth-session";

export type SyncStatus = "idle" | "syncing" | "synced" | "offline";

export interface AuthUser {
  id: string;
  username: string;
  stats: PlayerStats;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}
