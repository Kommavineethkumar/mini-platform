// About this file (Labs): putting links right after a file moved, one text at a time, each only while it still reads as it was read
// here. Its Undo puts each text back, and only while it still holds what was written. Pure but for what it is handed.
import { howOf, mend, type Moves, type Places } from "./refs";
import type { Broken } from "./words";

export interface Held { text: string; /** What the next write names, so that nothing newer is written over. */ mark: string }
export interface MendIo {
  readFile(path: string): Promise<Held>;
  writeFile(path: string, text: string, mark: string): Promise<string>;
  readNote(id: string, word: string): Promise<Held | null>;
  writeNote(id: string, text: string, mark: string): Promise<string>;
  /** The open file has edits that are not saved. */
  holdsDraft(path: string): boolean;
  words(error: unknown): string;
}
export interface Wrote { what: Broken; before: string; mark: string }
export interface MendResult { done: Wrote[]; left: { what: Broken; why: string }[] }

const code = (error: unknown) => (error as { code?: unknown } | null)?.code;
const CHANGED = "It changed in the meantime.";
export async function mendAll(broken: readonly Broken[], places: Places, moves: Moves, io: MendIo): Promise<MendResult> {
  const out: MendResult = { done: [], left: [] };
  for (const what of broken) {
    if (!what.can) continue;
    try {
      if (what.kind === "file" && io.holdsDraft(what.path)) { out.left.push({ what, why: "It has edits that are not saved." }); continue; }
      const held = what.kind === "file" ? await io.readFile(what.path) : await io.readNote(what.id, what.word), how = what.kind === "file" ? howOf(what.path) : "markdown";
      const next = held && how ? mend(held.text, how, what.kind === "file" ? what.path : null, places, moves) : null;
      if (!held || !next?.count) { out.left.push({ what, why: CHANGED }); continue; }
      const mark = what.kind === "file" ? await io.writeFile(what.path, next.text, held.mark) : await io.writeNote(what.id, next.text, held.mark);
      out.done.push({ what: { ...what, count: next.count }, before: held.text, mark });
    } catch (error) { out.left.push({ what, why: code(error) === "conflict" ? CHANGED : io.words(error) }); }
  }
  return out;
}
/** Each text as it was before. Answers how many could not be put back. */
export async function unmend(done: readonly Wrote[], io: MendIo): Promise<{ back: number; left: number }> {
  let back = 0, left = 0;
  for (const { what, before, mark } of [...done].reverse()) {
    try {
      if (what.kind === "file") { if (io.holdsDraft(what.path)) throw new Error("edits"); await io.writeFile(what.path, before, mark); }
      else if (what.kind === "note") await io.writeNote(what.id, before, mark);
      back++;
    } catch { left++; }
  }
  return { back, left };
}
