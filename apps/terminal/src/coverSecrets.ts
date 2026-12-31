// Labs: Cover secrets on screen. Solid blocks over the values secretCover.ts finds in the rows a terminal shows now.
//
// Not xterm decorations: those are hidden in full-screen programs (`less .env`, an editor), belong to one place in the scrollback
// and need a mark for each value. Instead the rows in sight are read each time xterm has drawn them, inside the same frame, so a
// value is never painted without its cover, whatever moved it: scrolling, a resize, a redraw, either renderer. The blocks lie in
// xterm's own screen element and are placed as fractions of it. The text, the grid and what is copied are not changed.
import type { IBuffer, IMarker, Terminal } from "@xterm/xterm";
import { coverLines, goingOn, insideKey, keyRow, secretRanges, startsInKey, type Range } from "./secretCover";
import "./coverSecrets.css";

/** How long a pressed value shows. */
export const SHOW_MS = 10_000;
/** A line that began above the screen is followed up this far, and one that goes on below it down this far. */
const WRAP_ROWS = 50;
/** A private key whose first line is out of sight is looked for this far up. */
const KEY_ROWS = 200;

/** A value and where it starts: the first row of its line in the buffer, and the place in that line. */
interface Secret { row: number; from: number; text: string }
interface Shown extends Secret { mark: IMarker | undefined; buffer: string; timer: ReturnType<typeof setTimeout> }
interface Line { row: number; text: string; /** Where each of its rows starts in `text`. */ starts: number[] }

/** Is there something in the last column of this row? Then a program that breaks lines itself may go on in the next one. */
const full = (b: IBuffer, row: number, cols: number): boolean => { const c = b.getLine(row)?.getCell(cols - 1); return !!c && (c.getWidth() === 0 || !!c.getChars().trim()); };

/** One line of the program from its rows, starting at `row`. */
export function readLine(b: IBuffer, row: number, end: number): Line {
  const starts: number[] = [];
  let text = "", i = row;
  do {
    starts.push(text.length);
    const wraps = i + 1 < end && !!b.getLine(i + 1)?.isWrapped;
    text += b.getLine(i)?.translateToString(!wraps) ?? "";
    i++;
    if (!wraps) break;
  } while (i < end);
  return { row, text, starts };
}

/** The columns that hold characters `from` to `to` of a row's text: a wide character fills two, a joined one none of its own. */
export function columns(b: IBuffer, row: number, from: number, to: number, cols: number): Range | null {
  const line = b.getLine(row);
  if (!line) return null;
  let at = 0, a = -1, z = -1;
  for (let x = 0; x < cols && at < to; x++) {
    const cell = line.getCell(x), width = cell?.getWidth() ?? 1;
    if (width === 0) continue;
    const next = at + (cell?.getChars().length || 1);
    if (next > from) { if (a < 0) a = x; z = x + width; }
    at = next;
  }
  return a < 0 ? null : [a, Math.min(z, cols)];
}

export class SecretCovers {
  private box: HTMLDivElement | null = null;
  private readonly covers = new Map<string, HTMLButtonElement>();
  private readonly at = new WeakMap<HTMLButtonElement, Secret>();
  private readonly cells = new WeakMap<HTMLButtonElement, readonly [y: number, x: number, w: number]>();
  /** What was found in the lines of the last drawing, so a still screen is not searched again. */
  private known = new Map<string, Range[]>();
  private shown: Shown[] = [];
  private offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal) {
    // A resize is drawn a frame later. Until then the old rows are still on screen, and their blocks stay on them.
    this.offs = [term.onRender(() => this.draw()), term.onResize(() => { for (const el of this.covers.values()) this.fit(el); })];
    host.classList.add("has-covers");
    this.draw();
  }

  private draw(): void {
    const b = this.term.buffer.active, { rows, cols } = this.term, top = b.viewportY, bottom = Math.min(b.length, top + rows);
    let first = top;
    while (first > 0 && top - first < WRAP_ROWS && (b.getLine(first)?.isWrapped || full(b, first - 1, cols))) first--;
    const lines: Line[] = [];
    for (let row = first; row < bottom;) {
      const line = readLine(b, row, Math.min(b.length, bottom + WRAP_ROWS));
      lines.push(line);
      row += line.starts.length;
    }
    const next = new Map<string, Range[]>();
    const find = (text: string) => { const r = this.known.get(text) ?? secretRanges(text); next.set(text, r); return r; };
    const texts = lines.map((l) => l.text);
    const found = this.goOn(b, lines, coverLines(texts, this.inKey(b, first, texts), find), cols);
    this.known = next;

    const seen = new Set<string>();
    found.forEach((ranges, i) => {
      const line = lines[i];
      if (!line) return;
      for (const [from, to] of ranges) {
        const secret = { row: line.row, from, text: line.text.slice(from, to) };
        if (this.isShown(secret, b.type)) continue;
        line.starts.forEach((start, k) => {
          const y = line.row + k - top, stop = line.starts[k + 1] ?? line.text.length;
          if (y < 0 || y >= rows || to <= start || from >= stop) return;
          const c = columns(b, line.row + k, Math.max(from, start) - start, Math.min(to, stop) - start, cols);
          if (!c) return;
          const id = `${y}:${c[0]}`;
          seen.add(id);
          this.place(id, secret, [y, c[0], c[1] - c[0]]);
        });
      }
    });
    for (const [id, el] of this.covers) if (!seen.has(id)) { el.remove(); this.covers.delete(id); }
  }

  /** Does the first line in sight belong to a private key that began above it? */
  private inKey(b: IBuffer, first: number, texts: readonly string[]): boolean {
    if (!keyRow(texts[0] ?? "")) return false;
    for (let i = first - 1; i >= 0 && first - i <= KEY_ROWS; i--) {
      const above = b.getLine(i)?.translateToString(true) ?? "";
      if (insideKey(above, false)) return true;
      if (!keyRow(above)) return false;
    }
    return startsInKey(texts);
  }

  /** A value that fills its row to the edge goes on at the start of the next one: tmux, editors and agents break long lines themselves. */
  private goOn(b: IBuffer, lines: readonly Line[], found: readonly Range[][], cols: number): readonly Range[][] {
    const out = [...found];
    lines.forEach((line, i) => {
      const last = out[i]?.at(-1), below = lines[i + 1];
      if (!last || !below || last[1] < line.text.length || !full(b, below.row - 1, cols)) return;
      out[i + 1] = goingOn(below.text, out[i + 1] ?? []);
    });
    return out;
  }

  private place(id: string, secret: Secret, cells: readonly [y: number, x: number, w: number]): void {
    let el = this.covers.get(id);
    if (!el) {
      const made = document.createElement("button");
      made.type = "button";
      made.className = "secret-cover";
      // Tab belongs to the shell; with the keyboard, More switches the covers off.
      made.tabIndex = -1;
      made.title = "Press to show it for 10 seconds";
      made.setAttribute("aria-label", "Covered value. Press to show it for 10 seconds");
      // Not the start of a selection, and the keyboard stays with the shell.
      made.addEventListener("mousedown", (e) => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); } });
      made.addEventListener("click", () => { const s = this.at.get(made); if (s) this.show(s); });
      if (!this.box) {
        this.box = document.createElement("div");
        this.box.className = "secret-covers";
      }
      const screen = this.host.querySelector(".xterm-screen");
      if (screen && this.box.parentElement !== screen) screen.appendChild(this.box);
      this.box.appendChild(made);
      this.covers.set(id, made);
      el = made;
    }
    this.at.set(el, secret);
    this.cells.set(el, cells);
    this.fit(el);
  }

  /** Lay a block on its cells, as fractions of the screen as large as it is now. */
  private fit(el: HTMLButtonElement): void {
    const [y, x, w] = this.cells.get(el) ?? [0, 0, 0], { rows, cols } = this.term, st = el.style, pc = (n: number) => `${n * 100}%`;
    st.top = pc(y / rows); st.height = pc(1 / rows); st.left = pc(x / cols); st.width = pc(w / cols);
  }

  private isShown(s: Secret, buffer: string): boolean {
    return this.shown.some((x) => x.buffer === buffer && x.from === s.from && x.text === s.text && (x.mark ? x.mark.line : x.row) === s.row);
  }

  /** Show one value for a while. It is known by its place and its text, so another value printed there later is covered. */
  private show(s: Secret): void {
    const b = this.term.buffer.active;
    const mark = b.type === "alternate" ? undefined : this.term.registerMarker(s.row - (b.baseY + b.cursorY));
    const x: Shown = { ...s, mark, buffer: b.type, timer: setTimeout(() => { this.shown = this.shown.filter((y) => y !== x); mark?.dispose(); this.draw(); }, SHOW_MS) };
    this.shown.push(x);
    this.draw();
  }

  dispose(): void {
    for (const o of this.offs) o.dispose();
    this.offs = [];
    for (const x of this.shown) { clearTimeout(x.timer); x.mark?.dispose(); }
    this.shown = [];
    this.known.clear();
    this.covers.clear();
    this.box?.remove();
    this.box = null;
    this.host.classList.remove("has-covers");
  }
}
