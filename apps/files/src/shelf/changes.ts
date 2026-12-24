// What differs between two versions of a shared file. Texts line by line, with the comparison Compare two files has; pictures are
// for looking at; of anything else only the size and the date can be said. Pure: no SDK, no page.
import { answerText, compareLines, readText, type Answer, type Row } from "../compare/compare";
import { pictureMime } from "../previews/pictures";
import { textOf } from "./shelf";

/** So many lines are compared on the page without holding it up (as in compare/read.ts). */
const MAX_LINES = 60_000;
/** One side: what it is called in a sentence, and its facts. */
export interface Side { name: string; bytes: Uint8Array<ArrayBuffer>; at?: number }
export type Changes = { kind: "text"; answer: Answer; rows: Row[] } | { kind: "pictures" | "facts"; answer: Answer; /** Byte for byte. */ equal?: true };

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((n, i) => n === b[i]);

export function changesOf(file: string, before: Side, after: Side): Changes {
  if (same(before.bytes, after.bytes)) return { kind: "facts", answer: { line: "Nothing is different", more: "Both hold exactly the same.", places: 0 }, equal: true };
  if (pictureMime(file)) return { kind: "pictures", answer: { line: "The picture is different", more: "", places: 0 } };
  const a = textOf(before.bytes, true), b = textOf(after.bytes, true);
  if (a === undefined || b === undefined) return { kind: "facts", answer: { line: "The file is different", more: "Files can't show what is different in a file of this kind.", places: 0 } };
  const left = readText(a), right = readText(b);
  if (Math.max(left.lines.length, right.lines.length) > MAX_LINES) return { kind: "facts", answer: { line: "The file is different", more: "It has too many lines to compare here.", places: 0 } };
  const rows = compareLines(left.lines, right.lines);
  return { kind: "text", rows, answer: answerText(left, right, rows, before.name, after.name) };
}
