// Back and forward: the places the person was before each jump (another file, a line, a definition), newest last. Kept in
// memory for as long as the Editor is open, for one workspace at a time. No imports but types, so it is unit-tested alone.
import type { Text } from "@codemirror/state";

/** A place in a file; line and column start at 1. */
export interface Spot { path: string; line: number; column: number; /** The words of its line, to find it again in a file that changed while it was not open. */ text?: string }
export interface Edit { at: number; removed: number; inserted: number }

/** How many places are kept each way. */
export const MAX_SPOTS = 50;
/** Places this many lines apart or less, left one after the other, are one place. */
const NEAR = 3;

export const samePlace = (a: Spot | null | undefined, b: Spot | null | undefined): boolean => !!a && !!b && a.path === b.path && a.line === b.line;
const near = (a: Spot | undefined, b: Spot): boolean => !!a && a.path === b.path && Math.abs(a.line - b.line) <= NEAR;

/** Where a place in `from` is in `to`, after `edits` made one into the other. */
export function movedSpot(spot: Spot, edits: readonly Edit[], from: Text, to: Text): Spot {
  if (spot.line > from.lines) return spot;
  const was = from.line(spot.line);
  let pos = Math.min(was.to, was.from + spot.column - 1), swallowed = false;
  for (const e of edits) {
    if (pos < e.at || (pos === e.at && e.removed > 0)) continue;
    if (pos >= e.at + e.removed) pos += e.inserted - e.removed;
    // Its own text was replaced (a file loaded again, or laid out again): the same line of what took its place.
    else { swallowed = true; pos = Math.min(e.at + e.inserted, to.length); }
  }
  pos = Math.max(0, Math.min(pos, to.length));
  const now = swallowed ? to.line(Math.min(spot.line, to.lineAt(pos).number)) : to.lineAt(pos);
  return { path: spot.path, line: now.number, column: swallowed ? Math.min(spot.column, now.length + 1) : pos - now.from + 1, ...(spot.text === undefined ? {} : { text: now.text.trim() }) };
}

/** Where the remembered line is in the text now: its own number if it still says the same, else the nearest line that does. */
export function lineNow(text: string, stop: Pick<Spot, "line" | "text">): number {
  const lines = text.split("\n"), is = (n: number) => lines[n - 1]?.trim() === stop.text;
  if (!stop.text || is(stop.line)) return Math.min(stop.line, lines.length);
  for (let d = 1; d < lines.length; d++) { if (is(stop.line - d)) return stop.line - d; if (is(stop.line + d)) return stop.line + d; }
  return Math.min(stop.line, lines.length);
}

export class Trail {
  private behind: Spot[] = [];
  private ahead: Spot[] = [];

  /** The person jumps away from `from` to `to` (left out when the line is not known yet). */
  leave(from: Spot, to?: Spot): boolean {
    if (to && samePlace(from, to)) return false;
    if (near(this.behind.at(-1), from)) this.behind.pop();
    this.behind.push(from);
    if (this.behind.length > MAX_SPOTS) this.behind.shift();
    this.ahead = [];
    return true;
  }

  /** The place Back (or Forward) goes to from `here`, not taken yet. `open`: whether a place can still be gone to. */
  next(dir: -1 | 1, here: Spot | null, open: (s: Spot) => boolean = () => true): Spot | null {
    const list = dir < 0 ? this.behind : this.ahead;
    for (let i = list.length - 1; i >= 0; i--) { const s = list[i]; if (s && !samePlace(s, here) && open(s)) return s; }
    return null;
  }

  /** The person went to `spot`, as `next` gave it: `here` is kept on the other side. */
  went(dir: -1 | 1, spot: Spot, here: Spot | null): void {
    const [out, back] = dir < 0 ? [this.behind, this.ahead] : [this.ahead, this.behind];
    const at = out.lastIndexOf(spot);
    if (at < 0) return;
    out.length = at;
    if (here) { back.push(here); if (back.length > MAX_SPOTS) back.shift(); }
  }

  /** A place that can't be gone to any more. */
  drop(spot: Spot): void {
    this.behind = this.behind.filter((s) => s !== spot);
    this.ahead = this.ahead.filter((s) => s !== spot);
  }

  edited(path: string, edits: readonly Edit[], from: Text, to: Text): void {
    for (const list of [this.behind, this.ahead]) list.forEach((s, i) => { if (s.path === path) list[i] = movedSpot(s, edits, from, to); });
  }

  /** Files got another name; `name` answers the path as it is now. */
  renamed(name: (path: string) => string): void {
    for (const list of [this.behind, this.ahead]) list.forEach((s, i) => { const path = name(s.path); if (path !== s.path) list[i] = { ...s, path }; });
  }

  clear(): void { this.behind = []; this.ahead = []; }
}
