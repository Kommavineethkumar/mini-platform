// "Text that looks like what it means" (labs): drawing the look. The text box stays as it is and keeps every job it has; only
// its own letters are not painted, and the same letters are drawn over it, a line to a row, set in the same type, as wide as its
// lines and scrolled with it. Pointer and keyboard go through to the box. The one switch between the two is `data-live` on the
// box (livemarks.css): with it off, for whatever reason, the box paints itself and nothing is drawn over it.
import { START, changedLines, lettersOf, markRange, readLine, sameOpen, type Line, type Open, type Piece } from "./model";

/** A longer note is left as plain text. */
export const MOST_LETTERS = 200_000;
const TYPE = ["font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-kerning", "font-feature-settings", "font-variation-settings", "font-optical-sizing", "font-variant", "font-synthesis",
  "line-height", "letter-spacing", "word-spacing", "white-space", "word-break", "overflow-wrap", "line-break", "-webkit-line-break", "-webkit-nbsp-mode", "hyphens", "text-indent", "text-align", "text-rendering", "text-transform", "direction", "tab-size"] as const;
const PAD = ["padding-top", "padding-right", "padding-bottom", "padding-left"] as const;
const px = (v: string): number => Number.parseFloat(v) || 0;
const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;
/** Words that would show a copy that wraps or spaces its letters another way. */
const SAMPLE = "**Tea** and [[AV Ta]] `To` #Va, *Wa* [To](https://a.example/Ty) ~~Yo~~ \tTo. supercalifragilisticexpialidocious-and-a-word-that-goes-on-longer-than-any-line-of-a-narrow-window-does-so-it-has-to-break **مرحبا** 你好，世界 👩‍👩‍👧 ".repeat(2);

interface Row {
  text: string; open: Open; line: Line; ime: string; el: HTMLElement;
  /** Its letters stand in pieces of their own, and it has not been held against the same line in one piece yet. */
  unproven: boolean;
  /** Its pieces wrapped or stood another way than the line in one piece does: drawn in one piece, with the line's own look. */
  bare: boolean;
}
/** Letters being composed: where they start and how many there are. */
interface Composed { from: number; length: number }

type Edge = [left: number, right: number];
/** Where each drawn line of `el` begins and ends, from the left of `el`. */
function edges(el: HTMLElement): Edge[] {
  const at = el.getBoundingClientRect(), all = document.createRange(), lines = new Map<number, Edge>();
  all.selectNodeContents(el);
  for (const r of all.getClientRects?.() ?? []) {
    const middle = Math.round(r.top + r.height / 2 - at.top), had = lines.get(middle) ?? lines.get(middle - 1) ?? lines.get(middle + 1);
    if (had) { had[0] = Math.min(had[0], r.left - at.left); had[1] = Math.max(had[1], r.right - at.left); }
    else lines.set(middle, [r.left - at.left, r.right - at.left]);
  }
  return [...lines.values()];
}
const alike = (a: Edge[], b: Edge[]): boolean => a.length === b.length && a.every((e, i) => { const o = b[i]; return !!o && Math.abs(e[0] - o[0]) < 1 && Math.abs(e[1] - o[1]) < 1; });

export class LiveLayer {
  private readonly sheet = document.createElement("div");
  private readonly size = document.createElement("i");
  private rows: Row[] = [];
  private lines: string[] = [];
  private text: string | null = null;
  private composed: Composed | null = null;
  /** How wide the box's lines may be; 0 until it has been measured. */
  private room = 0;
  /** This box and the copy did not agree: plain until the box is another size or shows another note. */
  private failed = false;
  private readonly seen: ResizeObserver;
  private readonly edges: ResizeObserver;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  /** Space between two letters that this browser only sets when nothing stands between them (null: it always does). */
  private kerns: Map<string, number> | null = null;
  /** From one line to the next, in the box, and how much less (or more) it is in the copy. */
  private step = { box: 1, less: 0 };
  private type = "";

  constructor(private readonly ta: HTMLTextAreaElement, private readonly layer: HTMLElement, private readonly hasNote: (title: string) => boolean) {
    this.sheet.className = "live-sheet";
    this.size.className = "live-size";
    this.size.textContent = "Mini 0123";
    layer.replaceChildren(this.sheet, this.size);
    ta.addEventListener("scroll", this.follow, { passive: true });
    ta.addEventListener("input", this.typed);
    ta.addEventListener("compositionstart", this.composing);
    ta.addEventListener("compositionupdate", this.composing);
    ta.addEventListener("compositionend", this.composing);
    // It answers before the page is first painted, with the room the lines have to the fraction of a pixel, scroll bar or not.
    this.seen = new ResizeObserver((all) => {
      for (const e of all) if (e.target === ta) this.room = e.contentRect.width;
      this.failed = false;
      this.fit();
    });
    this.seen.observe(ta);
    // The size of the text can change (Settings, a narrow pane) while the box stays as large as it was.
    this.seen.observe(this.size);
    // The lines can stay as wide while the box around them grows (the column is centred).
    this.edges = new ResizeObserver(this.fit);
    this.edges.observe(ta, { box: "border-box" });
  }

  /** Take in what the box holds now. Cheap when nothing changed. */
  readonly draw = (): void => {
    const text = this.ta.value;
    if (this.failed || !this.room) return;
    if (text.length > MOST_LETTERS || this.ta.disabled) { this.plain(); this.empty(); return; }
    if (text !== this.text) {
      try { this.take(text); } catch { this.empty(); this.fail(); return; }
      this.text = text;
      // Still before this change is painted.
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.proveSeen());
      this.later();
    }
    this.show();
  };

  /** Notes were made, renamed or removed: a link to one that is not there is drawn so. */
  notes(): void {
    for (const el of this.sheet.querySelectorAll<HTMLElement>("[data-to]")) el.classList.toggle("gone", !this.hasNote(el.dataset.to ?? ""));
  }

  leave(): void {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.seen.disconnect(); this.edges.disconnect();
    const { ta } = this;
    ta.removeEventListener("scroll", this.follow);
    ta.removeEventListener("input", this.typed);
    for (const e of ["compositionstart", "compositionupdate", "compositionend"] as const) ta.removeEventListener(e, this.composing);
    this.plain();
    this.layer.replaceChildren();
  }

  private readonly typed = (): void => { this.draw(); };

  private readonly composing = (e: CompositionEvent): void => {
    // The box underlines words still being composed in the colour of its own letters, which are not painted: the copy does it.
    if (e.type === "compositionend") this.composed = null;
    else this.composed = { from: this.composed?.from ?? this.ta.selectionStart, length: e.type === "compositionstart" ? 0 : e.data.length };
    if (e.type === "compositionend") { this.text = null; this.draw(); }
  };

  private show(): void {
    if (this.ta.dataset.live === undefined) this.ta.dataset.live = "";
    this.follow();
  }
  private empty(): void { this.rows = []; this.lines = []; this.text = null; this.sheet.replaceChildren(); }
  private plain(): void { delete this.ta.dataset.live; }
  private fail(): void { this.failed = true; this.plain(); }

  private readonly follow = (): void => {
    const { ta, layer, sheet, step } = this;
    if (ta.dataset.live === undefined) return;
    const top = step.less ? ta.scrollTop - (ta.scrollTop / step.box) * step.less : ta.scrollTop;
    if (layer.scrollTop !== top) layer.scrollTop = top;
    // Pulled past an end, where a box bounces and the copy cannot scroll to.
    const over = top - layer.scrollTop, move = Math.abs(over) >= 1 ? `translateY(${-over}px)` : "";
    if (sheet.style.transform !== move) sheet.style.transform = move;
  };

  /** Set the copy in the box's own type and measure. */
  private readonly fit = (): void => {
    if (!this.room) return;
    const { ta, layer, sheet } = this, cs = getComputedStyle(ta);
    // What a line comes to is rounded to a part of the screen's own dot.
    let type = `${window.devicePixelRatio};`;
    for (const p of TYPE) { const v = cs.getPropertyValue(p); sheet.style.setProperty(p, v); type += `${v};`; }
    if (type === this.type) sheet.style.lineHeight = this.height;
    for (const p of PAD) sheet.style.setProperty(p, cs.getPropertyValue(p));
    sheet.style.width = `${this.room}px`;
    Object.assign(layer.style, { left: `${ta.offsetLeft + ta.clientLeft}px`, top: `${ta.offsetTop + ta.clientTop}px`, width: `${ta.clientWidth}px`, height: `${ta.clientHeight}px` });
    const wide = `${type}${this.room}`;
    if (wide !== this.wide) {
      if (type !== this.type) { this.type = type; this.learn(); }
      this.wide = wide;
      for (const r of this.rows) { if (r.bare) this.set(r, r.line.pieces); r.unproven = r.el.firstElementChild !== null; }
    }
    this.draw();
    if (ta.dataset.live === undefined) return;
    if (this.sampled()) { this.proveSeen(); this.later(); } else this.fail();
  };

  /** Whether the letters of a line keep their places when some of them stand in pieces of their own, and if not, by how much each pair moves. */
  private learn(): void {
    this.kerns = null;
    if (["To", "AV", "*T", "**A", "[V"].some((t) => Math.abs(this.width([t]) - this.width([...t].map((c) => ({ k: "ime", kids: [c] })))) > 0.1)) this.kerns = new Map();
    this.empty();
    // A browser may round the height of a line another way when it is asked for in pixels, as here, than as a share of the
    // letters, as in the box. A thousand lines down that is a line's height: measure it, and take it out as the box is scrolled.
    const { ta, sheet } = this, dot = 64 * (window.devicePixelRatio || 1), box = ta.cloneNode() as HTMLTextAreaElement, row = document.createElement("div");
    box.classList.add("live-probe"); box.tabIndex = -1;
    ta.parentElement?.append(box);
    const tall = (lines: number) => { box.value = "\n".repeat(lines); return box.scrollHeight; };
    const step = (tall(1000) - tall(200)) / 800;
    box.remove();
    row.textContent = "\n";
    sheet.append(row);
    const own = () => row.getBoundingClientRect().height;
    if (Math.abs(own() - step) > 0.002 && step > 0) sheet.style.lineHeight = `${Math.round(step * dot) / dot}px`;
    const less = step - own();
    row.remove();
    this.step = { box: step || 1, less: Math.abs(less) > 0.002 ? less : 0 };
    this.height = sheet.style.lineHeight;
  }
  private height = "";
  private width(pieces: Piece[]): number {
    const at = document.createElement("span");
    at.className = "live-try";
    this.fill(at, pieces);
    this.sheet.append(at);
    const w = at.getBoundingClientRect().width;
    at.remove();
    return w;
  }
  private kern(a: string, b: string): number {
    if (!this.kerns || !a.trim() || !b.trim() || RTL.test(a + b)) return 0;
    const had = this.kerns.get(a + b);
    if (had !== undefined) return had;
    const kerns = this.kerns;
    this.kerns = null;
    const by = this.width([a + b]) - this.width([a]) - this.width([b]);
    this.kerns = kerns;
    kerns.set(a + b, by);
    return by;
  }

  /** Draw `text`: only lines that changed, and those that now mean something else, are made again. */
  private take(text: string): void {
    const { sheet } = this, lines = text.split("\n"), { from, was, now } = changedLines(this.lines, lines);
    const old = this.rows.slice(from, was);
    const fresh = lines.slice(from, now).map((line, i): Row => {
      const el = old[i]?.el ?? document.createElement("div");
      return { text: line, open: START, line: { look: "", pieces: [], next: START }, ime: "none", el, unproven: false, bare: false };
    });
    for (const gone of old.slice(fresh.length)) gone.el.remove();
    const added = fresh.slice(old.length);
    if (added.length) {
      const all = document.createDocumentFragment(), before = this.rows[was]?.el ?? null;
      for (const r of added) all.append(r.el);
      sheet.insertBefore(all, before);
    }
    if (this.rows.length === was && from === 0) this.rows = fresh;
    else this.rows.splice(from, was - from, ...fresh);
    this.lines = lines;

    // The line above the first change may only now be a table's first row, or no longer.
    // Lines that showed words being composed are drawn again as well.
    let said = from, end = now;
    this.rows.forEach((r, k) => { if (r.ime) { said = Math.min(said, k); end = Math.max(end, k + 1); } });
    let at = 0, i = Math.max(0, Math.min(from - 1, said)), open: Open = i ? (this.rows[i - 1]?.line.next ?? START) : START;
    const ime = this.composed;
    if (ime) for (let k = 0; k < i; k++) at += (lines[k]?.length ?? 0) + 1;
    for (; i < this.rows.length; i++) {
      const row = this.rows[i];
      if (!row) break;
      if (i >= end && i > from && sameOpen(row.open, open)) break;
      const line = readLine(row.text, lines[i + 1], open);
      const a = ime ? Math.max(0, ime.from - at) : 0, b = ime ? Math.min(row.text.length, ime.from + ime.length - at) : 0;
      const under = b > a ? `${a}-${b}` : "";
      if (row.ime !== under || row.line.look !== line.look || !sameOpen(row.open, open) || (i >= from && i < now)) { row.line = line; this.set(row, under ? markRange(line.pieces, a, b, "ime") : line.pieces); }
      row.open = open; row.line = line; row.ime = under;
      open = line.next;
      at += row.text.length + 1;
    }
  }

  private set(row: Row, pieces: Piece[]): void {
    const { el, text } = row;
    el.className = row.line.look;
    // Never other letters than the note's, whatever the reading made of them.
    const own = lettersOf(pieces) === text ? pieces : [text];
    row.bare = false;
    row.unproven = own.some((p) => typeof p !== "string");
    if (!row.unproven) { el.textContent = `${text}\n`; return; }
    el.replaceChildren();
    this.fill(el, own);
    el.append("\n");
  }
  private fill(el: HTMLElement, pieces: readonly Piece[]): void {
    for (const p of pieces) {
      if (typeof p === "string") el.append(p);
      else {
        const at = document.createElement("span");
        at.className = p.k;
        if (p.to !== undefined) { at.dataset.to = p.to; if (!this.hasNote(p.to)) at.classList.add("gone"); }
        this.fill(at, p.kids);
        el.append(at);
      }
    }
    if (this.kerns) this.space(el);
  }
  /** Put back the space between letters that stand in neighbouring pieces. */
  private space(el: HTMLElement): void {
    for (const k of [...el.childNodes]) {
      const next = k.nextSibling;
      if (!next) break;
      const by = this.kern([...(k.textContent ?? "").slice(-2)].at(-1) ?? "", [...(next.textContent ?? "").slice(0, 2)][0] ?? "");
      if (Math.abs(by) < 0.01) continue;
      if (next instanceof HTMLElement) next.style.marginLeft = `${by}px`;
      else if (k instanceof HTMLElement) k.style.marginRight = `${by}px`;
    }
  }

  /** The rows in sight, and a little around them. */
  private proveSeen(): void {
    const { rows, ta } = this, top = ta.scrollTop - ta.clientHeight / 2, end = ta.scrollTop + ta.clientHeight * 1.5;
    let low = 0, high = rows.length;
    while (low < high) { const mid = (low + high) >> 1, el = rows[mid]?.el; if (el && el.offsetTop + el.offsetHeight < top) low = mid + 1; else high = mid; }
    const seen: Row[] = [];
    for (let i = low; i < rows.length; i++) { const r = rows[i]; if (!r || r.el.offsetTop > end) break; if (r.unproven) seen.push(r); }
    this.prove(seen);
  }
  /** The rest, a part at a time, once the person rests. Then the whole has to be as tall as what the box holds. */
  private later(ms = 250): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const { ta, layer } = this, rest = this.rows.filter((r) => r.unproven);
      if (ta.dataset.live === undefined) return;
      if (rest.length) { this.prove(rest.slice(0, 120)); this.later(30); return; }
      const { box, less } = this.step, lines = ta.scrollHeight / box, near = 2 + lines * 0.003;
      const foot = px(getComputedStyle(ta).paddingBottom), off = layer.scrollHeight - ta.scrollHeight + (ta.scrollHeight > ta.clientHeight ? lines * less : 0);
      if (ta.clientHeight && Math.abs(off) > near && Math.abs(off - foot) > near) this.fail();
    }, ms);
  }

  /**
   * Hold rows against the same lines in one piece, which is how the box sets them: each line of a row must begin and end where
   * the other does. A row that does not (a browser rounds or spaces its pieces so that a word goes to the next line) is drawn in one piece too.
   */
  private prove(rows: readonly Row[]): void {
    // One line in pieces is one line in one piece, unless this browser spaces them another way.
    const one = px(this.sheet.style.lineHeight) * 1.5;
    const doubt = rows.filter((r) => { r.unproven = false; return this.kerns !== null || r.el.offsetHeight > one; });
    if (!doubt.length) return;
    const twin = document.createElement("div");
    twin.className = "live-twin";
    const twins = doubt.map((r) => { const d = document.createElement("div"); d.textContent = `${r.text}\n`; twin.append(d); return d; });
    this.sheet.append(twin);
    const wrong = doubt.filter((r, i) => { const t = twins[i]; return t && !alike(edges(r.el), edges(t)); });
    twin.remove();
    for (const r of wrong) { r.bare = true; r.el.textContent = `${r.text}\n`; }
  }

  private wide = "";
  private asked = "";
  private agreed = true;
  /** A few awkward lines, wrapped by a text box and by the copy at this width: a short note says little about how lines wrap. */
  private sampled(): boolean {
    if (this.wide === this.asked) return this.agreed;
    this.asked = this.wide;
    const box = document.createElement("textarea"), copy = document.createElement("div"), cs = this.sheet.style;
    box.tabIndex = -1;
    box.className = copy.className = "live-try";
    for (const el of [box, copy]) {
      for (const p of TYPE) el.style.setProperty(p, cs.getPropertyValue(p));
      el.style.width = `${this.room}px`;
    }
    box.value = SAMPLE;
    copy.textContent = SAMPLE;
    this.layer.append(box, copy);
    this.agreed = Math.abs(box.scrollHeight - copy.scrollHeight) <= 2;
    box.remove(); copy.remove();
    return this.agreed;
  }
}
