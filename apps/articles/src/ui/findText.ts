// Finding words in the open article: its text read off the page as one string, the places the words stand in, and marks over them. The
// article's own nodes are never changed: the engine paints the marks over ranges (CSS highlights), or small boxes lie over the text.

export interface Match { from: number; to: number }

/** Ends every paragraph, cell and list item, so that nothing is found across two of them. No text holds it. */
export const END = "\ufffc";
const BLOCK = "p,li,h1,h2,h3,h4,th,td,pre,blockquote,figcaption";
const NOT_TEXT = ".pic-none,.sr-only,[aria-hidden=true]";

/** Curly quotes and spaces that do not break are found by the ones on the keyboard. One character for one: places stay the same. */
const plain = (s: string): string => s.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d\u201e]/g, '"').replace(/[\u00a0\u202f]/g, " ").replace(/[\u2010\u2011]/g, "-");

/** Every place `query` stands in, whatever the case, front to back and never overlapping. Any white space is one space. */
export function findAll(text: string, query: string): Match[] {
  const words = plain(query).trim();
  if (!words) return [];
  // An accented letter can be written in one piece or in two; both read the same, so both are found.
  const ways = [...new Set([words, words.normalize("NFC"), words.normalize("NFD")])].map((q) => q.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace(/\s+/g, "\\s+"));
  let look: RegExp;
  // The pattern folds case one character for one, so a place is the text's own ("İ" in lower case is two characters).
  try { look = new RegExp(ways.join("|"), "giu"); } catch { return []; }
  return Array.from(plain(text).matchAll(look), (m) => ({ from: m.index, to: m.index + m[0].length }));
}

/** The first match at or after `at`, or the first one again; -1 with none. */
export function matchFrom(matches: readonly Match[], at: number): number {
  const i = matches.findIndex((m) => m.from >= at);
  return i >= 0 ? i : matches.length ? 0 : -1;
}

export interface PageText { text: string; rangeOf: (m: Match) => Range | null; /** The place in the text where what is on screen begins. */ placeAt: (top: number) => number; /** The place in the text of a point on the page, such as the end of a selection. */ placeOf: (node: Node, offset: number) => number }

/** The words inside `roots`, and the way back from a place in them to the page. */
export function readText(roots: readonly Element[]): PageText {
  const nodes: Text[] = [], starts: number[] = [];
  let text = "", block: Element | null = null;
  for (const root of roots) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      if (!n.data || n.parentElement?.closest(NOT_TEXT)) continue;
      const now = n.parentElement?.closest(BLOCK) ?? root;
      if (block && now !== block) text += END;
      block = now;
      nodes.push(n);
      starts.push(text.length);
      text += n.data;
    }
  }
  /** The first index in `starts` for which `is` holds. */
  const first = (is: (i: number) => boolean): number => { let low = 0, high = nodes.length; while (low < high) { const mid = (low + high) >> 1; if (is(mid)) high = mid; else low = mid + 1; } return low; };
  const rangeOf = ({ from, to }: Match): Range | null => {
    const a = first((i) => (starts[i] ?? 0) > from) - 1, b = first((i) => (starts[i] ?? 0) >= to) - 1;
    const start = nodes[a], end = nodes[b];
    if (!start?.isConnected || !end?.isConnected) return null;
    const r = document.createRange();
    try { r.setStart(start, from - (starts[a] ?? 0)); r.setEnd(end, to - (starts[b] ?? 0)); } catch { return null; }
    return r;
  };
  const bottom = (i: number): number => { const r = document.createRange(); const n = nodes[i]; if (!n) return 0; r.selectNodeContents(n); return r.getBoundingClientRect?.().bottom ?? 0; };
  const placeOf = (node: Node, offset: number): number => {
    const point = document.createRange();
    try { point.setStart(node, offset); } catch { return 0; }
    const i = first((k) => { const n = nodes[k]; return !!n && point.comparePoint(n, n.length) >= 0; }), n = nodes[i];
    return !n ? text.length : (starts[i] ?? 0) + (n === node ? offset : 0);
  };
  return { text, rangeOf, placeOf, placeAt: (top) => { const i = first((k) => bottom(k) > top); return i < nodes.length ? starts[i] ?? 0 : 0; } };
}

// ------------------------------------------------------------------ marks

const ALL = "article-found", HERE = "article-found-here";
/** Marked at once, around the one the person is at: a letter that is everywhere must not slow the page down. */
const MOST = 1000;
const painter = (): HighlightRegistry | null => (typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null);

export class Marks {
  private ranges: Range[] = [];
  private here: Range | null = null;
  private layer: HTMLElement | null = null;
  private readonly seen: ResizeObserver | null;
  constructor(private readonly scroller: HTMLElement) {
    // Boxes, unlike painted ranges, do not move when the text is laid out anew.
    this.seen = !painter() && typeof ResizeObserver === "function" ? new ResizeObserver(() => this.boxes()) : null;
    const inside = scroller.firstElementChild;
    if (inside) this.seen?.observe(inside);
  }

  draw(page: PageText, matches: readonly Match[], index: number): void {
    const from = Math.max(0, Math.min(index - MOST / 2, matches.length - MOST));
    const near = matches.slice(from, from + MOST).map((m) => page.rangeOf(m));
    this.here = near[index - from] ?? null;
    this.ranges = near.filter((r): r is Range => !!r && r !== this.here);
    const paint = painter();
    if (!paint) { this.boxes(); return; }
    paint.set(ALL, new Highlight(...this.ranges));
    if (this.here) paint.set(HERE, new Highlight(this.here)); else paint.delete(HERE);
  }

  private boxes(): void {
    if (!this.layer) {
      this.layer = document.createElement("div");
      this.layer.className = "found-boxes";
      this.layer.setAttribute("aria-hidden", "true");
      this.scroller.append(this.layer);
    }
    const from = this.layer.getBoundingClientRect();
    const box = (r: Range, here: boolean) => [...(r.getClientRects?.() ?? [])].map((at) => {
      const b = document.createElement("i");
      b.className = here ? "found found-here" : "found";
      Object.assign(b.style, { left: `${at.left - from.left}px`, top: `${at.top - from.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      return b;
    });
    this.layer.replaceChildren(...this.ranges.flatMap((r) => box(r, false)), ...(this.here ? box(this.here, true) : []));
  }

  /** Brings the match into sight, in the page and in a wide table or a long line of code around it. */
  show(): void {
    const { here, scroller } = this;
    for (let el = here?.startContainer.parentElement; here && el; el = el === scroller ? null : el.parentElement) {
      const at = here.getBoundingClientRect?.(), box = el.getBoundingClientRect();
      if (!at) return;
      if (el === scroller) { if (at.top < box.top + 24 || at.bottom > box.bottom - 24) el.scrollTop += at.top - box.top - el.clientHeight / 3; }
      else if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += at.left - box.left - (el.clientWidth - at.width) / 2;
    }
  }

  leave(): void {
    this.seen?.disconnect();
    this.layer?.remove();
    const paint = painter();
    paint?.delete(ALL); paint?.delete(HERE);
  }
}
