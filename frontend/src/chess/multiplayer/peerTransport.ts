import { validateFen, type Color, type Square } from "chess.js";
import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import type { TimeControl, TimeControlCategory } from "../timeControl";
import type { PromotionPiece } from "../types";
import type {
  RoomMessage,
  RoomRole,
  RoomTransport,
  RoomTransportState,
} from "./types";

const PEER_PREFIX = "open-chess-room-";
const SQUARE_PATTERN = /^[a-h][1-8]$/;
const MAX_CLOCK_MS = 24 * 60 * 60 * 1000;
const MAX_INCREMENT_MS = 60 * 60 * 1000;
const MAX_FEN_LENGTH = 200;
const MAX_PGN_LENGTH = 65_536;
const MAX_TC_TEXT_LENGTH = 64;
const ICE_URL_PATTERN = /^(?:stuns?|turns?):/i;
const GUEST_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000] as const;

export interface PeerEnvConfig {
  VITE_PEER_HOST?: string;
  VITE_PEER_PORT?: string;
  VITE_PEER_PATH?: string;
  VITE_PEER_SECURE?: string;
  VITE_ICE_SERVERS?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isColor(value: unknown): value is Color {
  return value === "w" || value === "b";
}

function isRoomRole(value: unknown): value is RoomRole {
  return value === "host" || value === "guest";
}

function isSquare(value: unknown): value is Square {
  return typeof value === "string" && SQUARE_PATTERN.test(value);
}

function isPromotionPiece(value: unknown): value is PromotionPiece {
  return value === "q" || value === "r" || value === "b" || value === "n";
}

function isFiniteNonNegative(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
}

function isTimeControlCategory(value: unknown): value is TimeControlCategory {
  return (
    value === "untimed" ||
    value === "bullet" ||
    value === "blitz" ||
    value === "rapid"
  );
}

function isTimeControl(value: unknown): value is TimeControl {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    value.id.length > MAX_TC_TEXT_LENGTH
  ) {
    return false;
  }
  if (
    typeof value.label !== "string" ||
    value.label.length === 0 ||
    value.label.length > MAX_TC_TEXT_LENGTH
  ) {
    return false;
  }
  if (!isTimeControlCategory(value.category)) return false;
  if (!isFiniteNonNegative(value.initialMs, MAX_CLOCK_MS)) return false;
  if (!isFiniteNonNegative(value.incrementMs, MAX_INCREMENT_MS)) return false;

  if (value.category === "untimed") {
    return value.initialMs === 0 && value.incrementMs === 0;
  }
  return value.initialMs > 0;
}

function isValidFen(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_FEN_LENGTH) {
    return false;
  }
  return validateFen(value).ok;
}

export function isRoomMessage(data: unknown): data is RoomMessage {
  if (!isRecord(data) || typeof data.type !== "string") {
    return false;
  }

  switch (data.type) {
    case "hello":
      return isRoomRole(data.role);
    case "match-init":
      return (
        isColor(data.hostColor) &&
        isTimeControl(data.timeControl) &&
        isValidFen(data.fen) &&
        isFiniteNonNegative(data.whiteMs, MAX_CLOCK_MS) &&
        isFiniteNonNegative(data.blackMs, MAX_CLOCK_MS) &&
        isColor(data.turn)
      );
    case "state-sync":
      return (
        isColor(data.hostColor) &&
        isTimeControl(data.timeControl) &&
        isValidFen(data.fen) &&
        (data.pgn === undefined ||
          (typeof data.pgn === "string" && data.pgn.length <= MAX_PGN_LENGTH)) &&
        isFiniteNonNegative(data.whiteMs, MAX_CLOCK_MS) &&
        isFiniteNonNegative(data.blackMs, MAX_CLOCK_MS) &&
        isColor(data.turn)
      );
    case "move":
      return (
        isSquare(data.from) &&
        isSquare(data.to) &&
        (data.promotion === undefined || isPromotionPiece(data.promotion)) &&
        isFiniteNonNegative(data.whiteMs, MAX_CLOCK_MS) &&
        isFiniteNonNegative(data.blackMs, MAX_CLOCK_MS)
      );
    case "resign":
      return isColor(data.color);
    case "draw-offer":
      return isColor(data.from);
    case "draw-response":
      return typeof data.accepted === "boolean";
    case "timeout":
      return isColor(data.winner);
    case "rematch-request":
      return true;
    case "rematch-accept":
      return isColor(data.hostColor) && isTimeControl(data.timeControl);
    case "leave":
      return true;
    default:
      return false;
  }
}

function normalizeIceServer(entry: unknown): RTCIceServer | null {
  if (typeof entry === "string") {
    const trimmed = entry.trim();
    return ICE_URL_PATTERN.test(trimmed) ? { urls: trimmed } : null;
  }
  if (!isRecord(entry)) return null;

  let urls: string | string[] | null = null;
  if (typeof entry.urls === "string") {
    const trimmed = entry.urls.trim();
    if (ICE_URL_PATTERN.test(trimmed)) {
      urls = trimmed;
    }
  } else if (Array.isArray(entry.urls)) {
    const validUrls = entry.urls
      .filter((u): u is string => typeof u === "string")
      .map((u) => u.trim())
      .filter((u) => ICE_URL_PATTERN.test(u));
    if (validUrls.length > 0) {
      urls = validUrls;
    }
  }
  if (!urls) return null;

  const server: RTCIceServer = { urls };
  if (typeof entry.username === "string" && entry.username.length > 0) {
    server.username = entry.username;
  }
  if (typeof entry.credential === "string" && entry.credential.length > 0) {
    server.credential = entry.credential;
  }
  return server;
}

export function parseIceServers(raw?: string): RTCIceServer[] | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const servers = items
        .map((item) => normalizeIceServer(item))
        .filter((server): server is RTCIceServer => server !== null);
      return servers.length > 0 ? servers : undefined;
    } catch {
      return undefined;
    }
  }

  const servers = trimmed
    .split(",")
    .map((url) => normalizeIceServer(url))
    .filter((server): server is RTCIceServer => server !== null);
  return servers.length > 0 ? servers : undefined;
}

export function resolvePeerOptions(
  env: PeerEnvConfig = import.meta.env as PeerEnvConfig,
): PeerOptions | undefined {
  const options: PeerOptions = {};

  const host = env.VITE_PEER_HOST?.trim();
  if (host) {
    options.host = host;
  }

  const rawPort = env.VITE_PEER_PORT?.trim();
  if (rawPort && /^\d+$/.test(rawPort)) {
    const port = Number.parseInt(rawPort, 10);
    if (port >= 1 && port <= 65535) {
      options.port = port;
    }
  }

  const path = env.VITE_PEER_PATH?.trim();
  if (path) {
    options.path = path.startsWith("/") ? path : `/${path}`;
  }

  const rawSecure = env.VITE_PEER_SECURE?.trim().toLowerCase();
  if (rawSecure === "true" || rawSecure === "1") {
    options.secure = true;
  } else if (rawSecure === "false" || rawSecure === "0") {
    options.secure = false;
  }

  const iceServers = parseIceServers(env.VITE_ICE_SERVERS);
  if (iceServers) {
    options.config = { iceServers };
  }

  return Object.keys(options).length > 0 ? options : undefined;
}

export function createPeerRoomTransport({
  role,
  code,
}: {
  role: RoomRole;
  code: string;
}): RoomTransport {
  const messageHandlers = new Set<(message: RoomMessage) => void>();
  const stateHandlers = new Set<(state: RoomTransportState) => void>();
  let closed = false;
  let activeConn: DataConnection | null = null;
  let hadConnected = false;
  let peerLeft = false;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let currentState: RoomTransportState = {
    status: role === "host" ? "creating" : "joining",
  };

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const emitState = (next: RoomTransportState) => {
    if (closed) return;
    currentState = next;
    for (const handler of stateHandlers) {
      handler(next);
    }
  };

  const emitMessage = (msg: RoomMessage) => {
    if (closed) return;
    for (const handler of messageHandlers) {
      handler(msg);
    }
  };

  const targetPeerId = `${PEER_PREFIX}${code}`;
  const peerOptions = resolvePeerOptions();
  const peer =
    role === "host"
      ? peerOptions
        ? new Peer(targetPeerId, peerOptions)
        : new Peer(targetPeerId)
      : peerOptions
        ? new Peer(peerOptions)
        : new Peer();

  const tryPeerSignalingReconnect = () => {
    const peerAny = peer as unknown as {
      disconnected?: boolean;
      destroyed?: boolean;
      reconnect?: () => void;
    };
    if (peerAny.disconnected && !peerAny.destroyed && typeof peerAny.reconnect === "function") {
      try {
        peerAny.reconnect();
      } catch {
        // Ignore signaling reconnect errors.
      }
    }
  };

  let scheduleGuestReconnect = () => {};

  const attachConnection = (conn: DataConnection) => {
    if (activeConn && activeConn !== conn) {
      try {
        activeConn.close();
      } catch {
        // Ignore close errors.
      }
    }
    activeConn = conn;

    conn.on("open", () => {
      if (closed || activeConn !== conn) return;
      clearReconnectTimer();
      reconnectAttempts = 0;
      peerLeft = false;
      hadConnected = true;
      emitState({ status: "connected" });
      if (role === "guest") {
        conn.send({ type: "hello", role: "guest" } satisfies RoomMessage);
      }
    });

    conn.on("data", (data) => {
      if (closed || activeConn !== conn) return;
      if (isRoomMessage(data)) {
        if (data.type === "leave") {
          peerLeft = true;
          clearReconnectTimer();
        }
        emitMessage(data);
      }
    });

    conn.on("close", () => {
      if (closed || activeConn !== conn) return;
      activeConn = null;
      if (currentState.status === "connected") {
        if (peerLeft) {
          emitState({
            status: "disconnected",
            error: "O oponente saiu da sala.",
          });
        } else if (role === "guest") {
          emitState({
            status: "disconnected",
            error: "Conexão interrompida. Tentando reconectar...",
          });
          scheduleGuestReconnect();
        } else {
          emitState({
            status: "disconnected",
            error: "O oponente desconectou da sala. Aguardando reconexão...",
          });
        }
      } else if (role === "host" && !hadConnected) {
        // Half-open handshake failed before opening; keep room waiting for a guest.
        emitState({ status: "waiting" });
      }
    });

    conn.on("error", () => {
      if (closed || activeConn !== conn) return;
      activeConn = null;
      if (role === "host" && !hadConnected) {
        emitState({ status: "waiting" });
        return;
      }
      if (hadConnected && !peerLeft) {
        if (role === "guest") {
          emitState({
            status: "disconnected",
            error: "Conexão interrompida. Tentando reconectar...",
          });
          scheduleGuestReconnect();
        } else {
          emitState({
            status: "disconnected",
            error: "Erro na conexão com o oponente. Aguardando reconexão...",
          });
        }
        return;
      }
      emitState({
        status: "error",
        error: "Erro na conexão com a sala.",
      });
    });
  };

  const openGuestConnection = () => {
    if (closed || role !== "guest") return;
    if (activeConn && activeConn.open) return;
    if (activeConn) {
      try {
        activeConn.close();
      } catch {
        // Ignore close errors.
      }
      activeConn = null;
    }
    tryPeerSignalingReconnect();
    const conn = peer.connect(targetPeerId, { reliable: true });
    if (conn) {
      attachConnection(conn);
    }
  };

  scheduleGuestReconnect = () => {
    if (closed || role !== "guest" || peerLeft) return;
    if (reconnectAttempts >= GUEST_RECONNECT_DELAYS_MS.length) {
      emitState({
        status: "disconnected",
        error: "Conexão perdida com a sala. Clique em Reconectar para tentar novamente.",
      });
      return;
    }
    const delayMs = GUEST_RECONNECT_DELAYS_MS[reconnectAttempts];
    reconnectAttempts += 1;
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed || peerLeft || activeConn?.open) return;
      openGuestConnection();
    }, delayMs);
  };

  peer.on("open", () => {
    if (closed) return;
    if (role === "host") {
      if (!activeConn) {
        emitState({ status: hadConnected ? "disconnected" : "waiting" });
      }
    } else if (!activeConn) {
      openGuestConnection();
    }
  });

  peer.on("disconnected", () => {
    if (closed) return;
    tryPeerSignalingReconnect();
  });

  if (role === "host") {
    peer.on("connection", (conn) => {
      if (closed || activeConn) {
        // Room already occupied or handshake already in progress.
        conn.close();
        return;
      }
      attachConnection(conn);
    });
  }

  peer.on("error", (err) => {
    if (closed) return;
    const type = (err as { type?: string } | undefined)?.type;
    let message = "Não foi possível conectar à sala privada.";
    if (type === "peer-unavailable") {
      message = "Sala não encontrada ou já encerrada.";
    } else if (type === "unavailable-id") {
      message = "Este código de sala já está em uso. Tente criar novamente.";
    } else if (type === "network" || type === "server-error") {
      message = "Falha de rede ao conectar ao servidor de sinalização.";
    }
    emitState({ status: "error", error: message });
  });

  return {
    code,
    role,
    send(message: RoomMessage) {
      if (closed || !activeConn || !activeConn.open) return;
      activeConn.send(message);
    },
    onMessage(handler) {
      messageHandlers.add(handler);
      return () => {
        messageHandlers.delete(handler);
      };
    },
    onStateChange(handler) {
      stateHandlers.add(handler);
      handler(currentState);
      return () => {
        stateHandlers.delete(handler);
      };
    },
    reconnect() {
      if (closed) return;
      if (activeConn && activeConn.open) return;
      clearReconnectTimer();
      reconnectAttempts = 0;
      peerLeft = false;
      tryPeerSignalingReconnect();
      if (role === "guest") {
        emitState({ status: "joining" });
        openGuestConnection();
      } else if (!activeConn) {
        emitState({
          status: hadConnected ? "disconnected" : "waiting",
          error: hadConnected ? "Aguardando o oponente reconectar..." : undefined,
        });
      }
    },
    close() {
      if (closed) return;
      closed = true;
      clearReconnectTimer();
      messageHandlers.clear();
      stateHandlers.clear();
      try {
        activeConn?.close();
      } catch {
        // Ignore close errors.
      }
      try {
        peer.destroy();
      } catch {
        // Ignore destroy errors.
      }
      activeConn = null;
    },
  };
}
