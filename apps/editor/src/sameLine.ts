// Finding a line again in a file that changed: a short hash of how the line read, never its words. Pure.
import type { Text } from "@codemirror/state";
import { maySecret } from "./gitchanges/secrets";

/** 1-based. `hash`: how the line read (`lineHash`), when that is known. */
export interface Spot { line: number; column: number; top?: number; hash?: string }

/** How many lines up and down the same line is looked for. */
export const NEAR_LINES = 400;
/** Of a line only this much counts, so one very long line does not slow typing. */
const HASHED = 400;

/** A short hash (FNV-1a) of a line without the space around it, or undefined for one too short to tell from others. */
export function lineHash(text: string): string | undefined {
  const s = text.slice(0, HASHED).trim();
  if (s.length < 3) return undefined;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** The place of `head` in `doc`; without a hash for a file that may hold passwords or keys. */
export function spotOf(path: string, doc: Text, head: number, top?: number): Spot {
  const l = doc.lineAt(Math.min(head, doc.length)), hash = maySecret(path) ? undefined : lineHash(l.text);
  return { line: l.number, column: head - l.from + 1, ...(top ? { top } : {}), ...(hash ? { hash } : {}) };
}

/** Lines to look in: CodeMirror's `Text` fits it. */
export interface Lines { readonly lines: number; line(n: number): { readonly text: string } }

/**
 * Where `spot` is in `doc` now: the same line when it still reads the same (or nothing is known of how it read), else the nearest
 * line that does, else as far down as the file goes. The line at the top of the view moves by as much.
 */
export function spotNow<S extends Spot>(spot: S, doc: Lines): S {
  const clamp = (n: number) => Math.min(Math.max(1, n), doc.lines), at = clamp(spot.line);
  let line = at;
  if (spot.hash && lineHash(doc.line(at).text) !== spot.hash) {
    const near = Math.min(NEAR_LINES, doc.lines);
    for (let d = 1; d <= near; d++) {
      const found = [at + d, at - d].find((n) => n >= 1 && n <= doc.lines && lineHash(doc.line(n).text) === spot.hash);
      if (found) { line = found; break; }
    }
  }
  return { ...spot, line, ...(spot.top ? { top: clamp(spot.top + line - spot.line) } : {}) };
}
