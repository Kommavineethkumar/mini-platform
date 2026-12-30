// Is the file at a path another document than the one that was marked there? What is kept for a PDF goes by its path (home.ts), so a
// different PDF saved under the name of an old one shows the old one's highlights on its pages. A new version of the same document
// keeps them, as it should. So what tells documents apart is kept beside the fingerprint: the file's own id, how many pages it has, and
// a small sample of its first words, as hashes that cannot be read back. Only when the ids differ and the words do too (or, with no words
// to go by, the number of pages) is it called another. Then the person is asked: nothing is put away by a guess. Pure.
import { basename } from "../policy";

const SAMPLE = 20, RUN = 6, FEWEST = 40;
/** How many of the first pages are read for the sample: a new cover or a longer list of contents does not make another document. */
export const FIRST_PAGES = 5;
const DOC = /^[a-z0-9]{1,14}\.[a-z0-9]{1,6}\.(?:[a-z0-9]{4})*$/;
export const isDoc = (v: unknown): v is string => typeof v === "string" && v.length <= 200 && DOC.test(v);

function hash(s: string, from = 0, to = s.length): number {
  let h = 0x811c9dc5;
  for (let i = from; i < to; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3ce5); return (h ^ (h >>> 13)) >>> 0;
}
/** The smallest hashes of every run of a few letters: two texts that share most of their words share most of these. */
function sampleOf(text: string): string {
  const s = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""), all = new Set<number>();
  for (let i = 0; i + RUN <= s.length; i++) all.add(hash(s, i, i + RUN) % 1679616);
  return all.size < FEWEST ? "" : [...all].sort((a, b) => a - b).slice(0, SAMPLE).map((n) => n.toString(36).padStart(4, "0")).join("");
}
/** `id`: the file's own, as pdf.js gives it. `text`: of its first pages, or "" for a scan and for a PDF with a password. */
export const docOf = (id: string, pages: number, text: string): string => `${hash(id).toString(36)}${(hash(`${id}#`) % 46656).toString(36)}.${pages.toString(36)}.${sampleOf(text)}`;

/** Whether these are plainly two documents, and not two versions of one. */
export function another(was: string, now: string): boolean {
  const [a, b] = [was.split("."), now.split(".")] as [string[], string[]];
  if (a[0] === b[0]) return false;
  const [x, y] = [a[2] ?? "", b[2] ?? ""].map((s) => new Set(s.match(/.{4}/g) ?? [])) as [Set<string>, Set<string>];
  if (!x.size || !y.size) return a[1] !== b[1];
  const first = [...new Set([...x, ...y])].sort().slice(0, SAMPLE), both = first.filter((h) => x.has(h) && y.has(h)).length;
  return both / first.length <= 0.1;
}

// Where the marks of the document before go: to a path no file can have, as the PDF itself stands in the way of a folder of that name.
/** The `n`th place for what was kept for an earlier PDF at `path`. */
export const asidePath = (path: string, n: number): string => `${path}/${basename(path).replace(/\.pdf$/i, "")} (earlier${n > 1 ? ` ${n}` : ""}).pdf`;
/** The path of the PDF whose earlier marks these are, or null for a path of any other kind. */
export function asideOf(path: string): string | null {
  const m = /^(.+\.pdf)\/([^/]+) \(earlier(?: \d+)?\)\.pdf$/i.exec(path), at = m?.[1] ?? "";
  return m && basename(at).replace(/\.pdf$/i, "") === m[2] ? at : null;
}
