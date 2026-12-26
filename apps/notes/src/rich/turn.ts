// What the format bar's "Turn into" makes of the chosen lines here: a box, a part that folds, a formula, and back. No view.
import type { Edit } from "../insert/rules";
import { wrapColumns } from "../columns/model";
import { boxAround, unwrapBox, withHead, wrapBox } from "./box";

export type RichBlock = "box" | "fold" | "columns" | "formula";
export const isRichBlock = (b: string): b is RichBlock => b === "box" || b === "fold" || b === "columns" || b === "formula";

const lineEnds = (text: string, from: number, to: number): [number, number] => {
  const end = to > from && text[to - 1] === "\n" ? to - 1 : to, stop = text.indexOf("\n", end);
  return [text.lastIndexOf("\n", from - 1) + 1, stop < 0 ? text.length : stop];
};
/** The words chosen are a formula, or all that stands between its signs: the formula with its signs. */
function formulaAround(text: string, from: number, to: number): { from: number; to: number; side: number } | null {
  const said = text.slice(from, to), m = /^(\$\$?)([^$]+)\1$/.exec(said.trim());
  if (m) { const at = from + said.indexOf("$"); return { from: at, to: at + said.trim().length, side: (m[1] ?? "").length }; }
  if (!said.trim() || said.includes("$")) return null;
  const lead = /(\$\$?)\s*$/.exec(text.slice(Math.max(0, from - 4), from)), tail = /^\s*(\$\$?)/.exec(text.slice(to, to + 4));
  return lead?.[1] && lead[1] === tail?.[1] ? { from: from - lead[0].length, to: to + tail[0].length, side: lead[1].length } : null;
}

/** What the chosen lines are of these, or null. */
export function richBlockOf(text: string, from: number, to: number): RichBlock | null {
  if (formulaAround(text, from, to)) return "formula";
  const box = boxAround(text, from, to);
  return box && kindOf(box.head.look);
}
const kindOf = (look: string): RichBlock => (look === "details" ? "fold" : look === "columns" ? "columns" : "box");

/** `want`: also "plain" and "quote", which take a box apart. Null where this has nothing to do with it. */
export function turnRich(text: string, from: number, to: number, want: RichBlock | "plain" | "quote"): Edit | null {
  const math = formulaAround(text, from, to);
  if (math && (want === "formula" || want === "plain")) {
    const words = text.slice(math.from + math.side, math.to - math.side).trim();
    return { from: math.from, to: math.to, insert: words, selFrom: math.from, selTo: math.from + words.length };
  }
  if (want === "formula") {
    const [a, b] = lineEnds(text, from, to), said = text.slice(from, to), words = said.trim();
    if (!words || words.includes("$")) return null;
    if (words.includes("\n") || text.slice(a, b).trim() === words) {
      const before = a && text[a - 2] !== "\n" ? "\n" : "", after = b < text.length && text[b + 1] !== "\n" ? "\n" : "";
      return { from: a, to: b, insert: `${before}$$\n${words}\n$$${after}`, selFrom: a + before.length + 3, selTo: a + before.length + 3 + words.length };
    }
    const at = from + said.indexOf(words);
    return { from: at, to: at + words.length, insert: `$${words}$`, selFrom: at + 1, selTo: at + 1 + words.length };
  }
  const box = boxAround(text, from, to);
  if (!box) return want === "box" ? wrapBox(text, from, to, "note") : want === "fold" ? wrapBox(text, from, to, "details", "-") : want === "columns" ? wrapColumns(text, from, to) : null;
  const is = kindOf(box.head.look);
  if (want === "plain" || want === "quote" || want === is) return unwrapBox(text, box, want === "quote" ? "quote" : "plain");
  const first = box.lines[0] ?? "", now = withHead(first, want === "fold" ? { word: "details", fold: "-" } : want === "columns" ? { word: "columns", fold: "" } : { word: "note", fold: "" }) ?? first;
  return { from: box.from, to: box.from + first.length, insert: now, selFrom: box.from, selTo: box.to + now.length - first.length };
}
