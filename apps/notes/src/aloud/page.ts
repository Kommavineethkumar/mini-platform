// Read aloud (aloud/): the words being spoken, in the drawn note. A sentence is looked for in the block its line drew
// (`data-block-line`), word by word and in order, so what the page shows besides (a whole address, a picture's button) is stepped
// over. The words are painted where they stand (CSS highlights); where the browser cannot, small boxes are laid over the page.
import type { Sentence, Span } from "./model";

export const PAGE_INK = { all: "note-aloud-page", here: "note-aloud-page-word" } as const;
const SKIP = ".sr-only,[aria-hidden=true],[data-not-note],script,style";
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** The block a line of the note is drawn in: the innermost one with that line, else the last one before it. */
export function blockOf(preview: HTMLElement, line: number): HTMLElement | null {
  let best: HTMLElement | null = null, at = -1;
  for (const el of preview.querySelectorAll<HTMLElement>("[data-block-line]")) { const n = Number(el.dataset.blockLine); if (n <= line && n >= at) { best = el; at = n; } }
  return best;
}

export class Drawn {
  private readonly nodes: Text[] = [];
  private readonly starts: number[] = [];
  readonly text: string;
  constructor(el: HTMLElement) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = "";
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      if (!n.data || n.parentElement?.closest(SKIP)) continue;
      this.nodes.push(n); this.starts.push(text.length); text += n.data;
    }
    this.text = text;
  }
  range(from: number, to: number): Range | null {
    const at = (pos: number, end: boolean): [Text, number] | null => {
      let k = this.starts.length - 1;
      while (k > 0 && (end ? (this.starts[k] ?? 0) >= pos : (this.starts[k] ?? 0) > pos)) k--;
      const node = this.nodes[k];
      return node ? [node, Math.min(node.length, pos - (this.starts[k] ?? 0))] : null;
    };
    const a = at(from, false), b = at(to, true);
    if (!a || !b || to <= from) return null;
    const r = document.createRange();
    r.setStart(...a); r.setEnd(...b);
    return r;
  }
}

export interface Found { sentence: Sentence; /** Each word: its place in `say` and in the drawn text. */ words: { say: Span; at: number }[] }
/** Where the words of these sentences, all of one block and in order, stand in its drawn text. */
export function align(drawn: string, list: readonly Sentence[]): Found[] {
  const low = drawn.toLowerCase();
  let from = 0;
  return list.map((sentence) => {
    const words: Found["words"] = [];
    for (const m of sentence.say.matchAll(WORD)) {
      const i = m.index, a = sentence.a[i] ?? -1;
      // Said only, or in the place of something that has other words.
      if (i < sentence.lead || a < 0 || (m[0].length > 1 && sentence.a[i + 1] === a)) continue;
      const at = low.indexOf(m[0].toLowerCase(), from);
      if (at < 0 || at - from > 600) continue;
      words.push({ say: { from: i, to: i + m[0].length }, at });
      from = at + m[0].length;
    }
    return { sentence, words };
  });
}
/** The stretch of a sentence, or of one word of it, in the drawn text. */
export function stretchOf(drawn: string, found: Found, word?: Span | null): Span | null {
  const has = word ? found.words.filter((w) => w.say.from < word.to && w.say.to > word.from) : found.words, first = has[0], last = has[has.length - 1];
  if (!first || !last) return null;
  let a = first.at, b = last.at + last.say.to - last.say.from;
  if (word) { a += Math.max(0, word.from - first.say.from); b -= Math.max(0, last.say.to - word.to); } else {
    while (a > 0 && /[\p{Ps}\p{Pi}"'¿¡]/u.test(drawn[a - 1] ?? "")) a--;
    while (b < drawn.length && /[\p{Po}\p{Pe}\p{Pf}"']/u.test(drawn[b] ?? "")) b++;
  }
  return b > a ? { from: a, to: b } : null;
}

/** The sentence and the word as the page has them now. */
export function findOnPage(preview: HTMLElement, list: readonly Sentence[], index: number, said: Span | null): { block: HTMLElement; sentence: Range | null; word: Range | null } | null {
  const s = list[index], block = s && blockOf(preview, s.line);
  if (!s || !block) return null;
  let first = index;
  while (first > 0 && list[first - 1]?.line === s.line) first--;
  const drawn = new Drawn(block), found = align(drawn.text, list.slice(first, index + 1)).at(-1), whole = found && stretchOf(drawn.text, found), word = found && said && stretchOf(drawn.text, found, said);
  return { block, sentence: whole ? drawn.range(whole.from, whole.to) : null, word: word ? drawn.range(word.from, word.to) : null };
}

/** What words chosen on the page are in the note. */
export function chosenOnPage(preview: HTMLElement, list: readonly Sentence[], picked: Range): Span | null {
  let from = -1, to = -1;
  for (let i = 0; i < list.length;) {
    const line = list[i]?.line;
    let end = i;
    while (end < list.length && list[end]?.line === line) end++;
    const block = line === undefined ? null : blockOf(preview, line);
    if (block && picked.intersectsNode(block)) {
      const drawn = new Drawn(block);
      for (const { sentence, words } of align(drawn.text, list.slice(i, end))) for (const w of words) {
        const r = drawn.range(w.at, w.at + w.say.to - w.say.from);
        if (!r || picked.compareBoundaryPoints(Range.END_TO_START, r) >= 0 || picked.compareBoundaryPoints(Range.START_TO_END, r) <= 0) continue;
        if (from < 0) from = sentence.a[w.say.from] ?? -1;
        to = Math.max(to, sentence.b[w.say.to - 1] ?? -1);
      }
    }
    i = end;
  }
  return from >= 0 && to > from ? { from, to } : null;
}

const painter = (): HighlightRegistry | null => (typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null);

/** The marks on the page. Its own elements are not touched. */
export class PageMarks {
  private layer: HTMLElement | null = null;
  private now: (Range | null)[] = [];
  constructor(private readonly preview: HTMLElement) { preview.addEventListener("scroll", this.boxes, { passive: true }); }
  draw(sentence: Range | null, word: Range | null): void {
    this.now = [sentence, word];
    const h = painter();
    if (!h) { this.boxes(); return; }
    if (sentence) h.set(PAGE_INK.all, new Highlight(sentence)); else h.delete(PAGE_INK.all);
    if (word) h.set(PAGE_INK.here, new Highlight(word)); else h.delete(PAGE_INK.here);
  }
  private readonly boxes = (): void => {
    if (painter()) return;
    const { preview } = this, host = preview.parentElement;
    if (!host) return;
    if (!this.layer) { this.layer = document.createElement("div"); this.layer.className = "aloud-page"; this.layer.setAttribute("aria-hidden", "true"); host.append(this.layer); }
    const box = preview.getBoundingClientRect();
    Object.assign(this.layer.style, { left: `${preview.offsetLeft}px`, top: `${preview.offsetTop}px`, width: `${preview.clientWidth}px`, height: `${preview.clientHeight}px` });
    this.layer.replaceChildren(...this.now.flatMap((r, k) => [...(r?.getClientRects?.() ?? [])].map((at) => {
      const i = document.createElement("i");
      if (k) i.className = "here";
      Object.assign(i.style, { left: `${at.left - box.left}px`, top: `${at.top - box.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      return i;
    })));
  };
  leave(): void { this.preview.removeEventListener("scroll", this.boxes); this.layer?.remove(); const h = painter(); h?.delete(PAGE_INK.all); h?.delete(PAGE_INK.here); }
}
