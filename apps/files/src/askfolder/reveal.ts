// Ask this folder (Labs): find a passage in the open file, whatever way the file is shown, light it and bring it into sight. The text
// is not touched: the light is a CSS highlight over it as it stands.
import type { Passage } from "./find";

const NAME = "ask-here";
type Lights = Map<string, unknown>;
const lights = (): Lights | undefined => (globalThis as { CSS?: { highlights?: Lights } }).CSS?.highlights;
export const unlight = (): void => { lights()?.delete(NAME); };

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const NOT_FILE = ".line-numbers, .outline, .preview-meta, .tv-bar, tfoot, .json-kind, [aria-hidden='true']";

interface Spot { node: Text; at: number }
/** Every letter and digit on show, with its place, so that signs, spaces and how the page is built do not matter. */
function readShown(box: HTMLElement): { text: string; spots: Spot[] } {
  const spots: Spot[] = [], out: string[] = [], letters = /[\p{L}\p{N}]/u;
  const walker = box.ownerDocument.createTreeWalker(box, 4 /* text */);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest(NOT_FILE)) continue;
    const text = node.data;
    for (let i = 0; i < text.length; i++) {
      const c = text[i] ?? "";
      if (!letters.test(c)) continue;
      for (const low of c.toLowerCase()) { out.push(low); spots.push({ node, at: i }); }
    }
  }
  return { text: out.join(""), spots };
}

/** The place of `line` nearest to where it should be, so that a line written twice lights the right one. */
function nearest(text: string, line: string, want: number): number {
  let best = -1;
  for (let at = text.indexOf(line); at >= 0; at = text.indexOf(line, at + 1)) if (best < 0 || Math.abs(at - want) < Math.abs(best - want)) best = at; else break;
  return best;
}

/** The runs of the page that hold the passage, or none. */
export function rangesOf(box: HTMLElement, passage: Pick<Passage, "probe" | "from" | "lines">): Range[] {
  const { text, spots } = readShown(box);
  const want = (passage.from / Math.max(1, passage.lines)) * text.length, out: Range[] = [];
  let near = want;
  for (const line of passage.probe) {
    // A link's address and a list's number are not on a page that is laid out, so what is left is tried as well.
    for (const form of [line, line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(\d+[.)]|[-*+] \[[ xX]\])\s+/, "")]) {
      const words = bare(form);
      if (words.length < 3) continue;
      const at = nearest(text, words, near), first = spots[at], last = spots[at + words.length - 1];
      if (at < 0 || !first || !last) continue;
      const range = box.ownerDocument.createRange();
      range.setStart(first.node, first.at); range.setEnd(last.node, last.at + 1);
      out.push(range);
      near = at + words.length;
      break;
    }
  }
  return out;
}

function scrollTo(box: HTMLElement, range: Range): void {
  const spot = range.getBoundingClientRect?.();
  if (!spot) return;
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      const seen = el.getBoundingClientRect();
      if (spot.top < seen.top + 40 || spot.bottom > seen.bottom - 40) el.scrollTop += spot.top - seen.top - el.clientHeight / 3;
      return;
    }
    if (el === box) return;
  }
}

/** Light the passage. False when the way the file is shown does not hold it (a long table draws only the rows in view). */
export function reveal(box: HTMLElement, passage: Passage): boolean {
  unlight();
  let ranges = rangesOf(box, passage);
  if (!ranges.length && passage.shape === "table") {
    const table = box.querySelector<HTMLElement>(".tv-box");
    if (table) { table.scrollTop = Math.max(0, (passage.from / Math.max(1, passage.lines)) * table.scrollHeight - table.clientHeight / 3); ranges = rangesOf(box, passage); }
  }
  const first = ranges[0];
  if (!first) return false;
  // A JSON file is shown folded: the folds around the passage open.
  for (const range of ranges) for (let el = range.startContainer.parentElement?.closest("details"); el; el = el.parentElement?.closest("details")) el.open = true;
  const make = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (make) lights()?.set(NAME, new make(...ranges));
  scrollTo(box, first);
  return true;
}
