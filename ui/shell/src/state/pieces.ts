// Live pieces (Labs, `labs.pieces`; docs/design/live-pieces.md): what the shell keeps of them. The pieces are the Browser's own
// (apps/browser/src/pieces); the shell only gives them room: how many the sidebar has and how tall they are, per workspace, so the
// sidebar makes room for them again without asking a Browser that isn't open.
import { signal } from "@preact/signals";

/** The Browser's view that shows pieces (apps/browser/manifest.json): the sidebar's, or one in a window. */
export const PIECES_VIEW = "pieces";
/** The sidebar's frame of it. It holds no tab, so what looks for the Browser's own views passes it by (frame/bridge.ts `framesOf`). */
export const SIDE_PIECES_ITEM = "pieces_side";

export interface SidePieces { count: number; height: number }
const NONE: SidePieces = { count: 0, height: 0 };
const key = (workspace: string) => `mini.pieces.side.${workspace}`;
const whole = (v: unknown, most: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(most, Math.round(v))) : 0);

function read(workspace: string): SidePieces {
  try {
    const v = JSON.parse(localStorage.getItem(key(workspace)) ?? "null") as Partial<SidePieces> | null;
    return v ? { count: whole(v.count, 4), height: whole(v.height, 2000) } : NONE;
  } catch { return NONE; }
}
const kept = signal<Record<string, SidePieces>>({});
/** What the sidebar of this workspace has. */
export const sidePiecesOf = (workspace: string): SidePieces => kept.value[workspace] ?? read(workspace);
/** The Browser said how many there are, and how tall. A count alone keeps the height. */
export function setSidePieces(workspace: string, said: { count: number; height?: number }): void {
  const was = kept.peek()[workspace] ?? read(workspace), next = { count: whole(said.count, 4), height: said.height === undefined ? was.height : whole(said.height, 2000) };
  if (kept.peek()[workspace] && was.count === next.count && was.height === next.height) return;
  kept.value = { ...kept.peek(), [workspace]: next };
  try { if (next.count) localStorage.setItem(key(workspace), JSON.stringify(next)); else localStorage.removeItem(key(workspace)); } catch { /* it is asked again next time */ }
}
