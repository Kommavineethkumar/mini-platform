// Compare two files (Labs): read both sides, once, and only read. Texts are read whole up to 2 MB each; anything else is
// compared piece by piece, so no more than two pieces are held at a time.
import { mini } from "@mini/sdk";
import { formatBytes, isImage, parseDelimited, separatorOf } from "../core";
import { pathSafety, WORKSPACE } from "../policy";
import { answerTable, answerText, compareLines, compareTables, readText, sameHead, shortNames, type Answer, type Row, type Side, type TableDiff } from "./compare";

export const LIMITS = { text: 2 * 1024 * 1024, lines: 60_000, rows: 20_000, piece: 4 * 1024 * 1024, bytes: 200 * 1024 * 1024 };

export type Compared =
  | { kind: "text"; answer: Answer; rows: Row[]; table?: undefined }
  | { kind: "table"; answer: Answer; table: TableDiff; text: { answer: Answer; rows: Row[] } }
  | { kind: "pictures" | "bytes"; answer: Answer; rows?: undefined };

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Size and changed time of one file, or why it cannot be read, in words. */
export async function readSide(path: string): Promise<Side> {
  const { blocked, reason } = pathSafety(path);
  if (blocked) throw new Error(reason);
  let stat: Awaited<ReturnType<typeof mini.fs.stat>>;
  try { stat = await mini.fs.stat(`${WORKSPACE}/${path}`); }
  catch (e) { throw (e as { code?: string })?.code === "not_found" ? new Error(`${nameOf(path)} is no longer there.`) : e; }
  if (stat.exists === false) throw new Error(`${nameOf(path)} is no longer there.`);
  if (stat.kind !== "file") throw new Error(`${nameOf(path)} is not a file Files can read.`);
  return { path, name: nameOf(path), size: stat.size, mtime: stat.mtime };
}

export const bytesOf = (base64: string) => { const bin = atob(base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
/** The bytes as text, or nothing when they are not text. */
export const textOf = (bytes: Uint8Array): string | undefined => {
  try { const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); return text.includes("\0") ? undefined : text; } catch { return undefined; }
};

async function sameBytes(a: Side, b: Side, go: () => boolean): Promise<boolean> {
  if (a.size !== b.size) return false;
  for (let offset = 0; offset < a.size && go(); offset += LIMITS.piece) {
    const [x, y] = await Promise.all([a, b].map((side) => mini.fs.read(`${WORKSPACE}/${side.path}`, { encoding: "base64", offset, length: LIMITS.piece })));
    if (x?.data !== y?.data) return false;
  }
  return true;
}

const TABLE = /\.(csv|tsv)$/i;
const rowsOf = (path: string, text: string) => parseDelimited(text, separatorOf(path, text), LIMITS.rows + 1);

/** Compare the two. `go` turns false when nobody waits for the answer any more. */
export async function compareFiles(a: Side, b: Side, go: () => boolean): Promise<Compared> {
  const pictures = isImage(a.path) && isImage(b.path);
  const bytesOnly = (more: string) => async (): Promise<Compared> => {
    if (a.size === b.size && a.size > LIMITS.bytes) {
      return { kind: "bytes", answer: { line: "Too big to compare", more: `Both are ${formatBytes(a.size)}, and Files compares files up to ${formatBytes(LIMITS.bytes)}.`, places: 0 } };
    }
    const same = await sameBytes(a, b, go);
    const answer = same ? { line: "The same", more: "Every byte is equal.", places: 0 }
      : { line: pictures ? "Not the same picture file" : "Not the same", more: [a.size === b.size ? "They are the same size, but what is in them differs." : "", more].filter(Boolean).join(" "), places: 0 };
    return { kind: pictures ? "pictures" : "bytes", answer };
  };
  if (pictures) return bytesOnly("Two pictures can look alike and still be saved differently.")();
  if (a.size > LIMITS.text || b.size > LIMITS.text) return bytesOnly(`Files shows what is different in files up to ${formatBytes(LIMITS.text)}.`)();

  const [x, y] = (await Promise.all([a, b].map((side) => mini.fs.read(`${WORKSPACE}/${side.path}`, { encoding: "base64" })))).map(bytesOf);
  const before = x && textOf(x), after = y && textOf(y);
  if (before === undefined || after === undefined) {
    return bytesOnly(before === undefined && after === undefined ? "These are not text files, so Files can only say whether they are the same." : `${before === undefined ? a.name : b.name} is not a text file, so Files can only say whether they are the same.`)();
  }
  const [left, right] = shortNames(a.path, b.path);
  const one = readText(before), two = readText(after);
  if (one.lines.length > LIMITS.lines || two.lines.length > LIMITS.lines) {
    return bytesOnly(`Files shows what is different in files of up to ${LIMITS.lines.toLocaleString("en-US")} lines.`)();
  }
  const rows = compareLines(one.lines, two.lines);
  const text = { answer: before === after ? { line: "The same", more: "Every byte is equal.", places: 0 } : answerText(one, two, rows, left, right), rows };
  if (TABLE.test(a.path) && TABLE.test(b.path) && before !== after) {
    const p = rowsOf(a.path, before), q = rowsOf(b.path, after);
    if (p.length <= LIMITS.rows && q.length <= LIMITS.rows && sameHead(p, q)) {
      const table = compareTables(p, q);
      return { kind: "table", table, answer: text.answer.places ? answerTable(table, left, right) : text.answer, text };
    }
  }
  return { kind: "text", ...text };
}
