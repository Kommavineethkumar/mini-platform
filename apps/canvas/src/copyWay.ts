// What a kind of copy has to bring to be kept in step with a board (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): how it is
// written from a frame, read back and compared, changed, and opened, and the words people read about it. A note (notesLink.ts) and a table
// (tableLink.ts) are each one of these; useCopies.tsx, the mark and the sheet know no more of them than this.
import { mini } from "@mini/sdk";
import type { BoardRead } from "./copyBoard";
import type { BoardCopy, CopyColumns, CopyLine } from "./copies";
import type { KindWords } from "./copyWords";
import { APPS_PATH } from "./handoff";
import type { InStep, Made, Picks } from "./inStep";
import type { ShapeId } from "./model";

/** The other side as it was read: `ref` is a note's id or a file's path, `stamp` what a change is guarded with. */
export interface OtherNow { ref: string; title: string; text: string; stamp: string }
export type OtherLook =
  | { is: "read"; now: OtherNow }
  | { is: "gone"; trash: boolean }
  /** It is there and cannot be compared: too large, or without what the board is known by. */
  | { is: "closed"; why: string }
  /** The app that holds it cannot be asked, which says nothing about it. */
  | { is: "away"; why: string } | { is: "unknown"; why: string };
/** `undo` puts back what was there before, only while nobody changed it since; false when it could not. */
export type OtherMade = { is: "made"; now: OtherNow } | { is: "failed"; why: string };
export type OtherWrite = { is: "written"; now: OtherNow; undo(): Promise<boolean> } | { is: "changed" } | { is: "failed"; why: string };

/** The other side next to the board: what differs, and what bringing it up to date would write. */
export interface Beside {
  step: InStep;
  /** Its first lines, for the small picture of it; a table's as rows of cells. */
  words: readonly string[]; rows?: readonly (readonly string[])[];
  edit(picks: Picks, items: BoardRead["items"]): { text: string; table?: CopyColumns };
  /** The words both have once that is done. */
  after(picks: Picks, made: Made): CopyLine[];
  /** How its words go over a shape's own, when not as a note's do. */
  over?(was: string, next: string): string;
}

export interface CopyWay {
  words: KindWords;
  /** Whether one can hold this much. */
  fits(text: string): boolean;
  write(read: BoardRead, title: string, frame: ShapeId | null): { text: string; lines: CopyLine[]; table?: CopyColumns };
  beside(copy: BoardCopy, now: OtherNow, read: BoardRead, holds: (frame: ShapeId) => number): Beside | { trouble: string };
  look(ref: string, workspace: string): Promise<OtherLook>;
  make(title: string, text: string, workspace: string): Promise<OtherMade>;
  /** Writes it only if nobody changed it since `was` was read. */
  change(was: OtherNow, text: string, workspace: string): Promise<OtherWrite>;
  /** Shows it to the person; what stopped it, or null. */
  open(ref: string): Promise<string | null>;
}

export const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** An error as one sentence. */
export const sentence = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim(); return !s ? "" : /[.?!]$/.test(s) ? s : `${s}.`; };

/** Why an app cannot be asked at all, or null when it can, or when that cannot be told. */
export async function appAway(id: string, name: string): Promise<string | null> {
  try {
    const apps = await mini.request("GET", APPS_PATH);
    if (!Array.isArray(apps)) return null;
    const app = apps.find((a) => rec(a)?.id === id) as { enabled?: unknown } | undefined;
    return !app ? `${name} is not installed here. Install it from the Library, then try again.` : app.enabled === false ? `${name} is turned off. Turn it on in the Library, then try again.` : null;
  } catch { return null; }
}
