export type SoundCue =
  | "game-start"
  | "move-self"
  | "move-opponent"
  | "capture"
  | "castle"
  | "promote"
  | "move-check"
  | "illegal"
  | "game-end";

export interface MoveSoundInput {
  move: {
    color: "w" | "b";
    flags: string;
    captured?: string;
    promotion?: string;
  };
  inCheck: boolean;
  gameOver: boolean;
  mode: "local" | "bot" | "online";
  playerColor: "w" | "b";
}

export function resolveMoveSound(input: MoveSoundInput): SoundCue {
  if (input.gameOver) return "game-end";
  if (input.inCheck) return "move-check";
  if (input.move.promotion || input.move.flags.includes("p")) return "promote";
  if (input.move.flags.includes("k") || input.move.flags.includes("q")) return "castle";
  if (input.move.captured || input.move.flags.includes("c") || input.move.flags.includes("e")) {
    return "capture";
  }
  const selfColor =
    input.mode === "bot" || input.mode === "online" ? input.playerColor : "w";
  return input.move.color === selfColor ? "move-self" : "move-opponent";
}
