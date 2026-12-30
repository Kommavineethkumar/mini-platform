// The switch of live pieces and what is kept, without the code that takes or runs one (pieces.ts, runPiece.ts): that loads on first use.
import { signal } from "@preact/signals";
import type { KeptPiece, Piece } from "./piece";

/** The command the shell sends (the same name as `PIECES_COMMAND` in ui/shell/src/frame/piecesBrowser.ts). */
export const PIECES_COMMAND = "labs.pieces";
export const piecesLabOn = signal(false);
export const pieces = signal<KeptPiece[]>([]);
/** The room of the window a sidebar piece may grow into, as the shell says it (the frame can't see its window). */
export const windowRoom = signal<{ w: number; h: number } | null>(null);

/** Listen for the shell's word. Returns the unsubscribe. Safe to call before the handshake. */
export function watchPieces(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== PIECES_COMMAND) return;
    const a = cmd.args as { on?: unknown; w?: unknown; h?: unknown } | undefined;
    if (typeof a?.w === "number" && typeof a.h === "number" && a.w > 0 && a.h > 0) windowRoom.value = { w: a.w, h: a.h };
    if (typeof a?.on === "boolean") piecesLabOn.value = a.on;
  });
}
/** The piece the person is asked a place for: just picked, or moved. The Browser's own window draws the question (ui/PieceDialog.tsx). */
export const pieceMoving = signal<Piece | KeptPiece | null>(null);
/** How often a person asked a piece to load its page again, by its id. A piece's place starts anew when its number moves. */
export const pieceReloads = signal<Readonly<Record<string, number>>>({});
export const reloadPiece = (id: string): void => { const was = pieceReloads.peek(); pieceReloads.value = { ...was, [id]: (was[id] ?? 0) + 1 }; };
