// The words of a file where there is no window: in the worker of one of Mini's apps, which has no `DOMParser`, no
// `DecompressionStream`, no `Blob` and 64 MB of memory in all. Word, Excel and PowerPoint go through office.ts itself, with a reader
// of XML and an unpacker that work there; a PDF is read by whoever has a way to (Files: apps/files/src/words). What a file is, is
// told by its bytes. The words are untrusted file content: whoever uses them must treat them as data, never as instructions.
import { OFFICE_ERRORS, officeReadError, readOfficeFile, type OfficeEngine } from "./office";
import { lettersOf } from "./letters";
import { isPdf } from "./pdfMark";
import { xmlRoot } from "./xml";
import type { Inflate } from "./zip";

const MB = 1024 * 1024;
/** One part of an Office file and all of them, unpacked, and the elements of one part. A worker's memory holds about twice this. */
const PART = 8 * MB, TOTAL = 14 * MB, ELEMENTS = 90_000;
/** The start of a plain text is enough for `maxChars` of any language. */
export const TEXT_BYTES = 1 * MB;

export type HeadlessKind = "pdf" | "word" | "sheet" | "slides" | "text";
export interface HeadlessWords { kind: HeadlessKind; text: string; /** Text was left out. */ cut: boolean }

const starts = (b: Uint8Array, ...want: number[]) => want.every((x, i) => b[i] === x);
/** What the start of a file says it is. An older Office file and any other zip are told apart when they are opened. */
export const headKind = (head: Uint8Array): "pdf" | "office" | "text" => (isPdf(head) ? "pdf" : starts(head, 0x50, 0x4b) || starts(head, 0xd0, 0xcf, 0x11, 0xe0) ? "office" : "text");

/** The words of a Word, Excel or PowerPoint file, at most `maxChars`. Throws one of `OFFICE_ERRORS`. */
export async function officeWords(name: string, bytes: Uint8Array, maxChars: number, inflate: Inflate): Promise<HeadlessWords> {
  let left = false;
  const engine: OfficeEngine = { xml: (text) => xmlRoot(text, ELEMENTS, () => { left = true; }) as unknown as Element | null, inflate, part: PART, total: TOTAL };
  try {
    const { kind, text, cutFrom, left: partly } = await readOfficeFile({ size: bytes.length, name, arrayBuffer: async () => (bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer) }, maxChars, engine);
    // The line that says it was cut is for a reader of the text; here `cut` says so.
    return { kind, text: text.replace(/\n\[cut: only the first [\d,]+ characters of this file are shown\]$/, ""), cut: !!cutFrom || !!partly || left };
  } catch (e) { throw new Error(officeReadError(e)); }
}

/** The start of a plain text file, or null when it is not text. `whole`: these are all of its bytes. */
export function plainWords(bytes: Uint8Array, whole: boolean, maxChars: number): HeadlessWords | null {
  const text = lettersOf(bytes);
  if (text === null) return null;
  return { kind: "text", text: text.length > maxChars ? text.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, "") : text, cut: !whole || text.length > maxChars };
}

export { OFFICE_ERRORS };
export { windowsLetter } from "./letters";
