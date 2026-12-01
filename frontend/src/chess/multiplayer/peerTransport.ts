import Peer, { type DataConnection } from "peerjs";
import type {
  RoomMessage,
  RoomRole,
  RoomTransport,
  RoomTransportState,
} from "./types";

const PEER_PREFIX = "open-chess-room-";

function isRoomMessage(data: unknown): data is RoomMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    "type" in data &&
    typeof (data as { type: unknown }).type === "string"
  );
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
  let currentState: RoomTransportState = {
    status: role === "host" ? "creating" : "joining",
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
      emitState({ status: "connected" });
      if (role === "guest") {
        conn.send({ type: "hello", role: "guest" } satisfies RoomMessage);
      }
    });

    conn.on("data", (data) => {
      if (isRoomMessage(data)) {
        emitMessage(data);
      }
    });

    conn.on("close", () => {
      if (!closed && currentState.status === "connected") {
        emitState({
          status: "disconnected",
          error: "O oponente desconectou da sala.",
        });
      }
    });

    conn.on("error", () => {
      if (!closed) {
        emitState({
          status: "error",
          error: "Erro na conexão com a sala.",
        });
      }
    });
  };

  const targetPeerId = `${PEER_PREFIX}${code}`;
  const peer = role === "host" ? new Peer(targetPeerId) : new Peer();

  peer.on("open", () => {
    if (closed) return;
    if (role === "host") {
      emitState({ status: "waiting" });
    } else {
      const conn = peer.connect(targetPeerId, { reliable: true });
      attachConnection(conn);
    }
  });

  if (role === "host") {
    peer.on("connection", (conn) => {
      if (closed) {
        conn.close();
        return;
      }
      if (activeConn && activeConn.open) {
        // Room already occupied by a player.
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
    close() {
      if (closed) return;
      closed = true;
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
