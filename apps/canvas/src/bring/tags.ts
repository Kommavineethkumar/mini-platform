// The tags and attributes of a piece of XML somebody else made, one after another, for a draw.io file (drawio.ts). It is only read: no
// entity is looked up beyond the characters XML and HTML name, nothing a file points to is opened, and one pass from front to back
// means a damaged or hostile file costs no more than its length. Pure.
import { unescapeHtml } from "@mini/bring/html";

export type Attrs = ReadonlyMap<string, string>;
export interface TagSink {
  open(name: string, attrs: Attrs): void;
  close(name: string): void;
  /** The words between two tags, when there are any besides spaces. */
  text?(words: string): void;
}

const NAME_END = /[\s/>=]/;
const isSpace = (c: string): boolean => c === " " || c === "\n" || c === "\t" || c === "\r";

/** Reads the attributes of the tag whose name ended at `i`. Gives back where the tag ends, or -1 when it never does. */
function readAttrs(xml: string, from: number, attrs: Map<string, string>): { end: number; empty: boolean } {
  let i = from;
  for (;;) {
    while (i < xml.length && isSpace(xml.charAt(i))) i++;
    const c = xml.charAt(i);
    if (!c) return { end: -1, empty: false };
    if (c === ">") return { end: i + 1, empty: false };
    if (c === "/") { i++; if (xml.charAt(i) === ">") return { end: i + 1, empty: true }; continue; }
    const start = i;
    while (i < xml.length && !NAME_END.test(xml.charAt(i))) i++;
    if (i === start) { i++; continue; }
    const name = xml.slice(start, i);
    while (i < xml.length && isSpace(xml.charAt(i))) i++;
    if (xml.charAt(i) !== "=") { attrs.set(name, ""); continue; }
    i++;
    while (i < xml.length && isSpace(xml.charAt(i))) i++;
    const quote = xml.charAt(i);
    if (quote !== '"' && quote !== "'") continue;
    const end = xml.indexOf(quote, i + 1);
    if (end < 0) return { end: -1, empty: false };
    attrs.set(name, unescapeHtml(xml.slice(i + 1, end)));
    i = end + 1;
  }
}

/** Hands every tag to `sink`, in order. What stands after a tag that never ends is not read. */
export function readTags(xml: string, sink: TagSink): void {
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (lt > i && sink.text) { const words = xml.slice(i, lt); if (words.trim()) sink.text(unescapeHtml(words)); }
    const next = xml.charAt(lt + 1);
    if (next === "!" || next === "?") {
      const data = xml.startsWith("<![CDATA[", lt), mark = data ? "]]>" : xml.startsWith("<!--", lt) ? "-->" : ">";
      const end = xml.indexOf(mark, lt + 2);
      if (end < 0) return;
      if (data) sink.text?.(xml.slice(lt + 9, end));
      i = end + mark.length;
      continue;
    }
    if (next === "/") {
      const end = xml.indexOf(">", lt);
      if (end < 0) return;
      sink.close(xml.slice(lt + 2, end).trim());
      i = end + 1;
      continue;
    }
    let j = lt + 1;
    while (j < xml.length && !NAME_END.test(xml.charAt(j))) j++;
    if (j === lt + 1) { i = j; continue; }
    const name = xml.slice(lt + 1, j), attrs = new Map<string, string>(), { end, empty } = readAttrs(xml, j, attrs);
    if (end < 0) return;
    sink.open(name, attrs);
    if (empty) sink.close(name);
    i = end;
  }
}
