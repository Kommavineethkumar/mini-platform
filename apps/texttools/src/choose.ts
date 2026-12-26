// Two texts into one: each change is kept as the text before or as the text after has it. Pure, like the comparing itself.
import type { Part } from "./compare";

/** One place where the texts differ. Empty `was`: words came. Empty `now`: words went. */
export interface Change { /** Stays the same while the texts change elsewhere, so that a choice is not lost by a typing slip mended further on. */ key: string; was: string; now: string }
export type Side = "before" | "after";
/** The side the person chose, by the key of a change. What is not in here is not chosen yet. */
export type Choices = ReadonlyMap<string, Side>;
/** A run that both texts share, or a change. */
export type Piece = string | Change;

const BESIDE = 24;
export function piecesOf(parts: readonly Part[]): Piece[] {
  const out: Piece[] = [], seen = new Map<string, number>();
  let same = "", open: Change | null = null;
  for (const p of parts) {
    if (p.kind === "same") { same = p.text; open = null; out.push(p.text); continue; }
    if (!open) { open = { key: "", was: "", now: "" }; out.push(open); }
    if (p.kind === "removed") open.was += p.text; else open.now += p.text;
    open.key = `${same.slice(-BESIDE)}\n${open.was}\n${open.now}`;
  }
  // The same change after the same words, more than once: they are told apart by their order.
  for (const x of out) {
    if (typeof x === "string") continue;
    const n = seen.get(x.key) ?? 0;
    seen.set(x.key, n + 1);
    if (n) x.key += `\n${n}`;
  }
  return out;
}
export const changesOf = (pieces: readonly Piece[]): Change[] => pieces.filter((p): p is Change => typeof p !== "string");

/** The one text. A change nobody chose yet stands as the text after has it. */
export const chosenText = (pieces: readonly Piece[], choices: Choices): string =>
  pieces.map((p) => (typeof p === "string" ? p : choices.get(p.key) === "before" ? p.was : p.now)).join("");
export const chosenCount = (changes: readonly Change[], choices: Choices): number => changes.filter((c) => choices.has(c.key)).length;
/** The next change that is still to be chosen, from `at` on and round to the start; `at` itself when there is none. */
export function nextOpen(changes: readonly Change[], choices: Choices, at: number): number {
  for (let i = 1; i < changes.length; i++) { const n = (at + i) % changes.length; if (!choices.has(changes[n]?.key ?? "")) return n; }
  return at;
}

const SAID = 60;
/** Words on one line, for a name that is read aloud. */
const line = (t: string): string => { const s = t.replace(/\s+/g, " ").trim(), all = [...s]; return all.length > SAID ? `${all.slice(0, SAID - 1).join("")}…` : s; };
/** What a change is when it has no letter to show: a space or a new line. */
export const blankName = (t: string): string | null => (t.trim() ? null : /\n/.test(t) ? "A new line" : "A space");
export function changeName(c: Change): string {
  const was = blankName(c.was)?.toLowerCase() ?? `“${line(c.was)}”`, now = blankName(c.now)?.toLowerCase() ?? `“${line(c.now)}”`;
  return !c.was ? `${now} added` : !c.now ? `${was} taken away` : `${was} became ${now}`;
}
