// Back and forward through the places a person jumped from, across files. A place is remembered with its line's words, so an
// edit above it since does not lead to the wrong line.
export interface Stop { path: string; name: string; line: number; col: number; text: string }
const MAX = 100;
const near = (a: Stop, b: Stop): boolean => a.path === b.path && Math.abs(a.line - b.line) < 2;

export class Trail {
  private back: Stop[] = [];
  private ahead: Stop[] = [];
  /** A jump leaves `from`. What was ahead is let go, as in a browser. */
  leave(from: Stop): void { const last = this.back.at(-1); if (last && near(last, from)) this.back.pop(); this.back.push(from); if (this.back.length > MAX) this.back.shift(); this.ahead = []; }
  /** The place before `here`, which is then ahead; or after it. Null at the end. */
  step(dir: -1 | 1, here: Stop | null): Stop | null {
    const [from, to] = dir < 0 ? [this.back, this.ahead] : [this.ahead, this.back];
    let next = from.pop();
    // Already there: the one before it is what is meant.
    while (next && here && near(next, here) && from.length) next = from.pop();
    if (!next) return null;
    if (here) to.push(here);
    return next;
  }
  /** The file is not there any more. */
  drop(path: string): void { this.back = this.back.filter((s) => s.path !== path); this.ahead = this.ahead.filter((s) => s.path !== path); }
  renamed(from: string, to: string): void { for (const s of [...this.back, ...this.ahead]) if (s.path === from) { s.path = to; } }
  peek(): Stop | null { return this.back.at(-1) ?? null; }
  clear(): void { this.back = []; this.ahead = []; }
}

/** Where the remembered line is in the text now: its own number if it still says the same, else the nearest line that does. */
export function lineNow(text: string, stop: Pick<Stop, "line" | "text">): number {
  const lines = text.split("\n"), is = (n: number) => lines[n - 1]?.trim() === stop.text;
  if (!stop.text || is(stop.line)) return Math.min(stop.line, lines.length);
  for (let d = 1; d < lines.length; d++) { if (is(stop.line - d)) return stop.line - d; if (is(stop.line + d)) return stop.line + d; }
  return Math.min(stop.line, lines.length);
}
