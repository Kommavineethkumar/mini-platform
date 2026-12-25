// Files of highlights: whether what was chosen is that, all of them read, and what a file that is not one is told. Runs in the
// window; the reading itself is pure (kindle.ts, tables.ts, hypothesis.ts).
import type { BroughtFile } from "@mini/bring/drop";
import { HIGHLIGHTS_TOGETHER, kindOfText } from "@mini/bring/kinds";
import { decodeText, FileRefusal, megabytes, readBytes, refusalWords } from "@mini/bring/text";
import { readHypothesis } from "./hypothesis";
import { isClippings, readKindle } from "./kindle";
import { worksOf, type Left, type Read, type Work } from "./model";
import { readHighlightTable } from "./tables";
import type { Tool } from "../bring/model";

export const HIGHLIGHT_BYTES = 40 * 1024 * 1024;
/** Files looked at to tell which window they are for: a folder of notes is no pile of highlights. */
const FEW = 12, HEAD = 256 * 1024;
export const ACCEPT_HIGHLIGHTS = ".txt,.csv,.json";

/** Whether every file here is highlights from another tool: Notes then opens this import and not the one for notes. */
export async function areHighlights(files: readonly BroughtFile[]): Promise<boolean> {
  if (!files.length || files.length > FEW || files.some((f) => !/\.(txt|csv|json)$/i.test(f.file.name))) return false;
  try {
    for (const { file } of files) {
      const whole = file.size <= HIGHLIGHT_BYTES, bytes = new Uint8Array(await (whole ? file : file.slice(0, HEAD)).arrayBuffer());
      const kind = kindOfText(file.name, decodeText(bytes), whole);
      if (kind.together !== HIGHLIGHTS_TOGETHER && !(kind.to.includes("notes") && kind.to[0] === "browser" && /highlights/.test(kind.what))) return false;
    }
    return true;
  } catch { return false; }
}

export interface Shelf { tool: Tool; works: Work[]; left: Left[]; again: number }

export const readText = (text: string): Read | null => (isClippings(text) ? readKindle(text) : /^[\ufeff\s]*[[{]/.test(text.slice(0, 200)) ? readHypothesis(text) : readHighlightTable(text));

/** Every highlight of these files, by book or page. Throws a `FileRefusal` when there is none of a kind that is known. */
export async function readHighlights(files: readonly BroughtFile[]): Promise<Shelf> {
  const reads: Read[] = [], left: Left[] = [];
  for (const { file } of files) {
    let read: Read | null;
    try {
      if (file.size > HIGHLIGHT_BYTES) throw new FileRefusal(`This file is larger than ${megabytes(HIGHLIGHT_BYTES)}.`, "too-big");
      read = readText(decodeText(await readBytes(file, HIGHLIGHT_BYTES)));
      if (!read) throw new FileRefusal("There are no highlights in this file that Notes can read. It reads “My Clippings.txt” from a Kindle, and exports from Readwise, Instapaper and Hypothesis.", "damaged");
    } catch (e) {
      if (files.length === 1) throw e instanceof FileRefusal ? e : new FileRefusal(refusalWords(e), "damaged");
      left.push({ text: file.name, reason: "broken" });
      continue;
    }
    reads.push(read);
  }
  const tools = new Set(reads.map((r) => r.tool)), [only] = tools, { works, again } = worksOf(reads.flatMap((r) => r.rows));
  return { tool: tools.size === 1 && only ? only : "files", works, left: [...left, ...reads.flatMap((r) => r.left)], again: again + reads.reduce((n, r) => n + r.again, 0) };
}
