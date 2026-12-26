// Where letters stand in the text box: a hidden copy, a line to a row, set in the same type and as wide. Only rows that changed are
// made again, so a long note is not laid out anew at every letter. Heights are counted in whole lines, which is why the writing
// mode sets its line height in whole pixels (calm.css): the copy and the box then agree however long the note is.
import { changedLines } from "../livemarks/model";

const TYPE = ["font-family", "font-size", "font-weight", "font-style", "font-kerning", "font-feature-settings", "line-height", "letter-spacing", "word-spacing", "tab-size", "unicode-bidi", "text-align", "direction"] as const;
/** Lines and sides of some letters, from the first line's top and the left of the text. */
export interface Place { top: number; bottom: number; left: number; right: number; /** The line's own height. */ line: number }

export class Mirror {
  private readonly sheet = document.createElement("div");
  private lines: string[] = [];
  private offsets: number[] = [0];
  private line = 1;

  constructor(private readonly ta: HTMLTextAreaElement, host: HTMLElement) {
    this.sheet.className = "calm-copy";
    host.append(this.sheet);
  }

  /** The box has another size or another type. */
  fit(): void {
    const cs = getComputedStyle(this.ta);
    for (const p of TYPE) this.sheet.style.setProperty(p, cs.getPropertyValue(p));
    this.sheet.style.width = `${this.ta.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)}px`;
    this.line = parseFloat(cs.lineHeight) || 1;
  }

  take(text: string): void {
    const lines = text.split("\n"), { from, was, now } = changedLines(this.lines, lines), rows = this.sheet.children;
    for (let i = was - 1; i >= Math.max(from, now); i--) rows[i]?.remove();
    const before = rows[Math.min(was, now)] ?? null, added = document.createDocumentFragment();
    for (let i = from; i < now; i++) {
      const el = i < was ? rows[i] : document.createElement("div");
      // An empty row still has its line.
      if (el) el.textContent = lines[i] || "\u200b";
      if (el && i >= was) added.append(el);
    }
    this.sheet.insertBefore(added, before);
    this.lines = lines;
    let at = 0;
    this.offsets = lines.map((l) => { const a = at; at += l.length + 1; return a; });
  }

  private rowOf(pos: number): number {
    let low = 0, high = this.offsets.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if ((this.offsets[mid] ?? 0) <= pos) low = mid; else high = mid - 1; }
    return low;
  }

  /** Where the letter at `pos` stands (`end`: the one before it, for the end of some words). */
  at(pos: number, end = false): Place {
    const { line } = this, r = this.rowOf(pos), row = this.sheet.children[r] as HTMLElement | undefined, words = this.lines[r] ?? "";
    const place = (top: number, left: number, right: number): Place => ({ top, bottom: top + line, left, right, line });
    if (!row) return place(0, 0, 0);
    const i = Math.min(words.length, pos - (this.offsets[r] ?? 0)), node = row.firstChild;
    if (!words || !node) return place(row.offsetTop, 0, 0);
    const from = end || i >= words.length ? Math.max(0, i - 1) : i, range = document.createRange();
    range.setStart(node, from); range.setEnd(node, Math.min(words.length, from + 1));
    const rects = range.getClientRects?.() ?? [], box = rects[rects.length - 1];
    if (!box) return place(row.offsetTop, 0, 0);
    const own = row.getBoundingClientRect(), nth = Math.max(0, Math.floor(((box.top + box.bottom) / 2 - own.top) / line));
    return place(row.offsetTop + nth * line, box.left - own.left, box.right - own.left);
  }

  /** The text's own height, in whole lines. */
  get height(): number { return this.sheet.offsetHeight; }
  leave(): void { this.sheet.remove(); }
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;
/** The outline of the lines from `a` to `b` in a cover `w` wide, as the points of a hole. Words from the right are lit by whole lines. */
export function holeOf(a: Place, b: Place, words: string, w: number, pad: number): string[] {
  const p = (x: number, y: number) => `${Math.round(x)}px ${Math.round(y)}px`;
  if (RTL.test(words)) return [p(0, a.top), p(w, a.top), p(w, b.bottom), p(0, b.bottom), p(0, a.top)];
  // The first letter of a line has the whole margin before it, so nothing of it is cut.
  const x1 = a.left <= 1 ? 0 : pad + a.left - 1, x2 = pad + b.right + 2;
  if (a.top === b.top) return [p(x1, a.top), p(x2, a.top), p(x2, a.bottom), p(x1, a.bottom), p(x1, a.top)];
  return [p(x1, a.top), p(w, a.top), p(w, b.top), p(x2, b.top), p(x2, b.bottom), p(0, b.bottom), p(0, a.bottom), p(x1, a.bottom), p(x1, a.top)];
}
/** A cover `w` by `h` with these holes. */
export const coverOf = (w: number, h: number, holes: readonly string[][]): string => {
  const out = ["0 0", `${Math.ceil(w)}px 0`, `${Math.ceil(w)}px ${Math.ceil(h)}px`, `0 ${Math.ceil(h)}px`, "0 0"];
  for (const hole of holes) out.push(...hole, "0 0");
  return `polygon(evenodd, ${out.join(", ")})`;
};
