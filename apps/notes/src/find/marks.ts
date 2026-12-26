// "Find and replace in a note" (labs): drawing the matches. A text box cannot mark its own words, so a copy of its text, set
// in the same type and scrolled with it, lies behind it with only the marks showing. The preview is marked where it stands.
// Nothing here changes the note's own elements.
import { openAround } from "../rich/open";
import { differs, type Match } from "./matches";

/** One kind of mark: the names its two strengths are painted under, and a class of its own for the copy behind the box. */
export interface Ink { all: string; here: string; layer?: string }
const FIND: Ink = { all: "note-find", here: "note-find-here" };
/** Marks drawn at once, around the one the person is at: a letter that is everywhere must not slow the note down. */
const MOST = 1000;
const TYPE = ["font-family", "font-size", "font-weight", "font-style", "font-kerning", "font-feature-settings", "font-variant-ligatures", "line-height", "letter-spacing", "word-spacing", "word-break", "line-break", "text-indent", "text-align", "text-rendering", "direction", "unicode-bidi", "tab-size", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const;

/** Whether the page can paint ranges of text itself (older WebKit cannot). */
const painted = (): HighlightRegistry | null => (typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null);

export function clearMarks(ink: Ink = FIND): void { const h = painted(); h?.delete(ink.all); h?.delete(ink.here); }

/** Mark `matches`, the one at `index` more strongly. `rangeOf` finds a match on the page. */
function paint(matches: readonly Match[], index: number, rangeOf: (m: Match) => Range | null, ink: Ink): { all: Range[]; here: Range | null } {
  const from = Math.max(0, Math.min(index - MOST / 2, matches.length - MOST));
  const all: Range[] = [];
  let here: Range | null = null;
  for (let i = from; i < Math.min(matches.length, from + MOST); i++) {
    const m = matches[i], r = m ? rangeOf(m) : null;
    if (r && i === index) here = r;
    else if (r) all.push(r);
  }
  const h = painted();
  if (h) { h.set(ink.all, new Highlight(...all)); if (here) h.set(ink.here, new Highlight(here)); else h.delete(ink.here); }
  return { all, here };
}

/** Bring what `r` covers a third of the way down `box`, when it is not in sight already. */
function bringIn(box: HTMLElement, top: number, bottom: number): void {
  const edge = Math.min(24, box.clientHeight / 6);
  if (top < edge || bottom > box.clientHeight - edge) box.scrollTop += top - box.clientHeight / 3;
}

export class BoxMarks {
  private readonly layer = document.createElement("div");
  private readonly sheet = document.createElement("div");
  private readonly words = document.createTextNode("");
  private boxes: HTMLElement[] = [];
  private drawn: { all: Range[]; here: Range | null } = { all: [], here: null };
  private readonly seen: ResizeObserver;

  constructor(private readonly ta: HTMLTextAreaElement, private readonly ink: Ink = FIND) {
    this.layer.className = `find-layer${ink.layer ? ` ${ink.layer}` : ""}`;
    this.layer.setAttribute("aria-hidden", "true");
    this.sheet.className = "find-sheet";
    this.sheet.append(this.words);
    this.layer.append(this.sheet);
    ta.parentElement?.append(this.layer);
    this.set(ta.value);
    this.fit();
    ta.addEventListener("scroll", this.follow, { passive: true });
    this.seen = new ResizeObserver(this.fit);
    this.seen.observe(ta);
  }

  get text(): string { return this.words.data; }

  /** Take the box's text in. Only what changed is touched, so the marks move with their words as the person types. */
  set(text: string): ReturnType<typeof differs> {
    const change = differs(this.words.data, text);
    if (change.removed || change.added) this.words.replaceData(change.from, change.removed, change.added);
    return change;
  }

  private readonly fit = (): void => {
    const { ta, layer, sheet } = this, cs = getComputedStyle(ta);
    for (const p of TYPE) sheet.style.setProperty(p, cs.getPropertyValue(p));
    // The box's own scroll bar takes room from its lines, so the copy is as wide as what the bar leaves.
    Object.assign(layer.style, { left: `${ta.offsetLeft + ta.clientLeft}px`, top: `${ta.offsetTop + ta.clientTop}px`, width: `${ta.clientWidth}px`, height: `${ta.clientHeight}px` });
    this.follow();
    this.box();
  };
  private readonly follow = (): void => { this.sheet.style.transform = `translateY(${-this.ta.scrollTop}px)`; };

  private rangeOf(m: Match): Range | null {
    if (m.to > this.words.length) return null;
    const r = document.createRange();
    r.setStart(this.words, m.from);
    r.setEnd(this.words, m.to);
    return r;
  }

  draw(matches: readonly Match[], index: number): void { this.drawn = paint(matches, index, (m) => this.rangeOf(m), this.ink); this.box(); }

  /** Without the page's own painting, each mark is a small box behind its words. */
  private box(): void {
    if (painted()) return;
    for (const b of this.boxes) b.remove();
    const from = this.sheet.getBoundingClientRect();
    const put = (r: Range, here: boolean) => [...r.getClientRects()].map((at) => {
      const b = document.createElement("i");
      b.className = here ? "here" : "";
      Object.assign(b.style, { left: `${at.left - from.left}px`, top: `${at.top - from.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      return b;
    });
    this.boxes = [...this.drawn.all.flatMap((r) => put(r, false)), ...(this.drawn.here ? put(this.drawn.here, true) : [])];
    this.sheet.append(...this.boxes);
  }

  /** Where the first line of `m` stands in all of the text, from its top; null while the box is not drawn. */
  place(m: Match): { top: number; bottom: number } | null {
    const r = this.rangeOf(m)?.getClientRects?.()[0], from = this.sheet.getBoundingClientRect();
    return r ? { top: r.top - from.top, bottom: r.bottom - from.top } : null;
  }

  show(m: Match): void {
    const at = this.place(m);
    if (at) bringIn(this.ta, at.top - this.ta.scrollTop, at.bottom - this.ta.scrollTop);
  }

  leave(): void {
    this.seen.disconnect();
    this.ta.removeEventListener("scroll", this.follow);
    this.layer.remove();
    clearMarks(this.ink);
  }
}

/** The preview's words as one text, a line for each block, and the way back from a place in it to the page. */
export interface PageText { text: string; rangeOf: (m: Match) => Range | null; draw: (matches: readonly Match[], index: number, ink?: Ink) => void; show: (m: Match) => void }

const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,td,th,pre,blockquote,div";

export function readPage(preview: HTMLElement): PageText {
  const nodes: Text[] = [], starts: number[] = [];
  const walk = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
  let text = "", block: Element | null = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text, on = t.parentElement;
    if (!on || !t.data || on.closest(".sr-only,[aria-hidden=true],[data-not-note]")) continue;
    const now = on.closest(BLOCK);
    if (block && now !== block) text += "\n";
    block = now;
    nodes.push(t);
    starts.push(text.length);
    text += t.data;
  }
  /** The piece of text that holds `pos`: the last one that starts at or before it (for an end, before it). */
  const at = (pos: number, end: boolean): [Text, number] | null => {
    let low = 0, high = starts.length;
    while (low < high) { const mid = (low + high) >> 1; const s = starts[mid] ?? 0; if (end ? s < pos : s <= pos) low = mid + 1; else high = mid; }
    const node = nodes[low - 1], start = starts[low - 1];
    return node && start !== undefined && pos - start <= node.length ? [node, pos - start] : null;
  };
  const rangeOf = (m: Match): Range | null => {
    const a = at(m.from, false), b = at(m.to, true);
    if (!a || !b) return null;
    const r = document.createRange();
    r.setStart(...a);
    r.setEnd(...b);
    return r;
  };
  return {
    text: text.replace(/\u00a0/g, " "), rangeOf,
    draw: (matches, index, ink = FIND) => { paint(matches, index, rangeOf, ink); },
    show: (m) => {
      const range = rangeOf(m);
      openAround(range?.startContainer ?? null);
      const r = range?.getClientRects?.()[0], box = preview.getBoundingClientRect();
      if (r) bringIn(preview, r.top - box.top, r.bottom - box.top);
    },
  };
}
