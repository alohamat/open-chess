import type {
  PlayerStats,
  SavedMatch,
  SavedMatchAccuracy,
} from "../matchHistory";
import type { AuthSession, AuthUser, MatchPageResponse } from "./types";

export class ApiHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
  }
}

export interface ListMatchesOptions {
  limit?: number;
  cursor?: string;
  before?: string;
}

export interface ApiClient {
  register(username: string, password: string): Promise<AuthSession>;
  login(username: string, password: string): Promise<AuthSession>;
  refresh(): Promise<AuthSession>;
  logout(): Promise<{ status: string }>;
  getMe(token: string): Promise<{ user: AuthUser }>;
  changePassword(
    token: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ status: string }>;
  deleteAccount(token: string, password: string): Promise<{ status: string }>;
  listMatches(token: string, options?: ListMatchesOptions): Promise<MatchPageResponse>;
  createMatch(
    token: string,
    match: SavedMatch,
  ): Promise<{ match: SavedMatch; stats: PlayerStats }>;
  syncMatches(token: string, matches: SavedMatch[]): Promise<MatchPageResponse>;
  updateMatchAccuracy(
    token: string,
    matchId: string,
    accuracy: SavedMatchAccuracy,
  ): Promise<{ match: SavedMatch; stats: PlayerStats }>;
  deleteMatch(token: string, matchId: string): Promise<{ stats: PlayerStats }>;
  clearMatches(token: string): Promise<{ stats: PlayerStats }>;
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export interface CreateApiClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function createRequestSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal | null,
): { signal?: AbortSignal; cleanup: () => void } {
  if (timeoutMs <= 0) {
    return { signal: callerSignal ?? undefined, cleanup: () => {} };
  }

  let timeoutSignal: AbortSignal;
  let cleanup = () => {};

  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    timeoutSignal = AbortSignal.timeout(timeoutMs);
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("Tempo limite da requisição excedido.", "TimeoutError"));
    }, timeoutMs);
    timeoutSignal = controller.signal;
    cleanup = () => clearTimeout(timer);
  }

  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup };
  }

  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([callerSignal, timeoutSignal]), cleanup };
  }

  const combined = new AbortController();
  const forwardAbort = (source: AbortSignal) => {
    if (!combined.signal.aborted) {
      combined.abort(source.reason);
    }
  };
  if (callerSignal.aborted) {
    forwardAbort(callerSignal);
  } else if (timeoutSignal.aborted) {
    forwardAbort(timeoutSignal);
  } else {
    const onCallerAbort = () => forwardAbort(callerSignal);
    const onTimeoutAbort = () => forwardAbort(timeoutSignal);
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    timeoutSignal.addEventListener("abort", onTimeoutAbort, { once: true });
    const prevCleanup = cleanup;
    cleanup = () => {
      prevCleanup();
      callerSignal.removeEventListener("abort", onCallerAbort);
      timeoutSignal.removeEventListener("abort", onTimeoutAbort);
    };
  }
  return { signal: combined.signal, cleanup };
}

export function createApiClient(options?: CreateApiClientOptions): ApiClient {
  const rawBase =
    options?.baseUrl ??
    (typeof import.meta.env.VITE_API_BASE_URL === "string"
      ? import.meta.env.VITE_API_BASE_URL
      : "");
  const baseUrl = rawBase.replace(/\/+$/, "");
  const fetchImpl =
    options?.fetchFn ??
    ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  async function request<T>(
    path: string,
    init: RequestInit & { token?: string },
  ): Promise<T> {
    const { token, signal: callerSignal, ...fetchInit } = init;
    const headers: Record<string, string> = {};
    if (fetchInit.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const { signal, cleanup } = createRequestSignal(timeoutMs, callerSignal);
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        credentials: "include",
        ...fetchInit,
        signal,
        headers: {
          ...headers,
          ...(fetchInit.headers as Record<string, string> | undefined),
        },
      });
    } finally {
      cleanup();
    }

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      const errMessage =
        typeof data === "object" &&
        data !== null &&
        "error" in data &&
        typeof (data as { error: unknown }).error === "string"
          ? (data as { error: string }).error
          : `Falha na comunicação com o servidor (${res.status}).`;
      throw new ApiHttpError(res.status, errMessage);
    }

    return data as T;
  }

  return {
    register(username, password) {
      return request<AuthSession>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    },
    login(username, password) {
      return request<AuthSession>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    },
    refresh() {
      return request<AuthSession>("/api/auth/refresh", {
        method: "POST",
      });
    },
    logout() {
      return request<{ status: string }>("/api/auth/logout", {
        method: "POST",
      });
    },
    getMe(token) {
      return request<{ user: AuthUser }>("/api/me", {
        method: "GET",
        token,
      });
    },
    changePassword(token, currentPassword, newPassword) {
      return request<{ status: string }>("/api/me/password", {
        method: "PATCH",
        token,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    },
    deleteAccount(token, password) {
      return request<{ status: string }>("/api/me", {
        method: "DELETE",
        token,
        body: JSON.stringify({ password }),
      });
    },
    listMatches(token, listOptions) {
      const params = new URLSearchParams();
      if (listOptions?.limit !== undefined) {
        params.set("limit", String(listOptions.limit));
      }
      if (listOptions?.cursor) {
        params.set("cursor", listOptions.cursor);
      } else if (listOptions?.before) {
        params.set("before", listOptions.before);
      }
      const query = params.toString();
      const path = query ? `/api/matches?${query}` : "/api/matches";
      return request<MatchPageResponse>(path, {
        method: "GET",
        token,
      });
    },
    createMatch(token, match) {
      return request<{ match: SavedMatch; stats: PlayerStats }>("/api/matches", {
        method: "POST",
        token,
        body: JSON.stringify(match),
      });
    },
    syncMatches(token, matches) {
      return request<MatchPageResponse>("/api/matches/sync", {
        method: "POST",
        token,
        body: JSON.stringify({ matches }),
      });
    },
    updateMatchAccuracy(token, matchId, accuracy) {
      return request<{ match: SavedMatch; stats: PlayerStats }>(
        `/api/matches/${encodeURIComponent(matchId)}/accuracy`,
        {
          method: "PATCH",
          token,
          body: JSON.stringify(accuracy),
        },
      );
    },
    deleteMatch(token, matchId) {
      return request<{ stats: PlayerStats }>(
        `/api/matches/${encodeURIComponent(matchId)}`,
        {
          method: "DELETE",
          token,
        },
      );
    },
    clearMatches(token) {
      return request<{ stats: PlayerStats }>("/api/matches", {
        method: "DELETE",
        token,
      });
    },
  };
}

export const defaultApiClient = createApiClient();
