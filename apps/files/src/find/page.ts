// Find in the open file: the words on the page. It reads the text the preview shows, whatever draws it (a page, code, a
// table, a tree), and answers with ranges over it. The marks are painted by the browser (CSS highlights), so the page is not changed.
import { findSpans, MAX_FOUND } from "./match";

/** Words run on across these. Anything else (a table cell, a paragraph, a name in a tree) ends what can match. */
const INLINE = new Set(["A", "ABBR", "B", "CODE", "DEL", "EM", "I", "INS", "KBD", "MARK", "S", "STRONG", "SUB", "SUP", "U"]);
const SKIP = '[aria-hidden="true"], .preview-meta, .kd-note, .kd-foot, .sr-only, .outline, textarea, input, button, script, style';

const holder = (node: Node): Element | null => {
  let el = node.parentElement;
  while (el && INLINE.has(el.tagName)) el = el.parentElement;
  return el;
};

export function findOnPage(root: HTMLElement, query: string): Range[] {
  if (!query.trim()) return [];
  const doc = root.ownerDocument, walker = doc.createTreeWalker(root, 4 /* text */);
  const ranges: Range[] = [];
  let run: { node: Text; at: number }[] = [], text = "", block: Element | null = null;
  const settle = () => {
    let piece = 0;
    const place = (offset: number, end: boolean) => {
      for (;;) {
        const next = run[piece + 1];
        if (!next || (end ? next.at >= offset : next.at > offset)) break;
        piece++;
      }
      return run[piece];
    };
    for (const [start, end] of findSpans(text, query, MAX_FOUND - ranges.length)) {
      const from = place(start, false), to = place(end, true);
      if (!from || !to) continue;
      const range = doc.createRange();
      range.setStart(from.node, start - from.at);
      range.setEnd(to.node, end - to.at);
      ranges.push(range);
    }
    run = []; text = "";
  };
  for (let node = walker.nextNode() as Text | null; node && ranges.length < MAX_FOUND; node = walker.nextNode() as Text | null) {
    if (!node.data || node.parentElement?.closest(SKIP)) continue;
    const owner = holder(node);
    if (owner !== block) { settle(); block = owner; }
    run.push({ node, at: text.length });
    text += node.data;
  }
  settle();
  return ranges;
}

type Highlights = Map<string, unknown>;
const highlights = (): { set: Highlights; make: new (...ranges: Range[]) => unknown } | undefined => {
  const set = (globalThis as { CSS?: { highlights?: Highlights } }).CSS?.highlights;
  const make = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  return set && make ? { set, make } : undefined;
};

const ALL = "files-found", NOW = "files-found-now";
/** Mark them all, and the one stood on more strongly. Where the browser cannot, that one is selected instead. */
export function mark(ranges: readonly Range[], at: number): void {
  const paint = highlights(), now = ranges[at];
  if (paint) {
    if (!now) { paint.set.delete(ALL); paint.set.delete(NOW); return; }
    paint.set.set(ALL, new paint.make(...ranges.filter((_, i) => i !== at)));
    paint.set.set(NOW, new paint.make(now));
  } else if (now) {
    const selection = now.startContainer.ownerDocument?.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(now);
  }
}

/** Bring one into sight: folded parts around it open, and each box that scrolls puts it in its middle unless it is in view. */
export function reveal(range: Range, root: HTMLElement): void {
  for (let el = range.startContainer.parentElement; el && el !== root; el = el.parentElement) if (el.tagName === "DETAILS") (el as HTMLDetailsElement).open = true;
  const rect = () => range.getBoundingClientRect?.();
  for (let el = range.startContainer.parentElement; el; el = el === root ? null : el.parentElement) {
    if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue;
    const style = getComputedStyle(el), at = rect(), box = el.getBoundingClientRect();
    if (!at) return;
    if (/auto|scroll/.test(style.overflowY) && (at.top < box.top + 40 || at.bottom > box.bottom - 24)) el.scrollTop += at.top - box.top - (el.clientHeight - at.height) / 2;
    if (/auto|scroll/.test(style.overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += at.left - box.left - (el.clientWidth - at.width) / 2;
  }
}
