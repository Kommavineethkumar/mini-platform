// The words of a file a person added to a message: PDF, Word, Excel, PowerPoint and plain text. What a file is, is told by its bytes,
// so a wrong name or no type changes nothing. Runs in the window, on bytes already in hand; nothing is uploaded or fetched. The words
// are untrusted file content: whoever uses them must treat them as data, never as instructions.
import { OFFICE_ERRORS, officeReadError, readOfficeFile } from "./office";
import { isPdf, type OpenPdf, PDF_ERRORS, PDF_MAX_BYTES, readPdf } from "./pdf";
import { readText } from "./text";

export const FILE_ERRORS = {
  empty: OFFICE_ERRORS.empty,
  kind: "Mini can't read this kind of file here. Pictures, PDFs, Word, Excel, PowerPoint and text files work.",
  unreadable: "This file could not be opened.",
  blank: "There is no text in this file.",
} as const;

export interface FileWords {
  kind: "pdf" | "word" | "sheet" | "slides" | "text";
  text: string;
  /** Text was left out. */
  cut: boolean;
  /** A PDF only: its pages, and the last one read. */
  pages?: number; upTo?: number;
}

/** Every sentence these readers refuse a file with. All of them are for the person to read. */
export const FILE_WORDS: ReadonlySet<string> = new Set<string>([...Object.values(FILE_ERRORS), ...Object.values(OFFICE_ERRORS), ...Object.values(PDF_ERRORS)]);

const starts = (b: Uint8Array, ...want: number[]) => want.every((x, i) => b[i] === x);

/** The words of `file`, at most `maxChars` characters. Throws one of `FILE_WORDS`. */
export async function readFileWords(file: Blob & { name?: string }, maxChars: number, openPdf?: OpenPdf): Promise<FileWords> {
  const refuse = (m: string) => new Error(m);
  const bytesOf = async (b: Blob) => { try { return new Uint8Array(await b.arrayBuffer()); } catch { throw refuse(FILE_ERRORS.unreadable); } };
  if (!file.size) throw refuse(FILE_ERRORS.empty);
  const head = await bytesOf(file.slice(0, 1100));
  if (isPdf(head)) {
    if (file.size > PDF_MAX_BYTES) throw refuse(PDF_ERRORS.tooBig);
    return { kind: "pdf", ...(await readPdf(await bytesOf(file), maxChars, openPdf ? { open: openPdf } : {})) };
  }
  // A zip (what Office writes today) or an older Office file.
  if (starts(head, 0x50, 0x4b) || starts(head, 0xd0, 0xcf, 0x11, 0xe0)) {
    try {
      const { kind, text, cutFrom, left } = await readOfficeFile(file, maxChars);
      return { kind, text, cut: !!cutFrom || !!left };
    } catch (e) {
      const said = officeReadError(e);
      throw refuse(said === OFFICE_ERRORS.type ? FILE_ERRORS.kind : said);
    }
  }
  const t = await readText(file, maxChars).catch(() => { throw refuse(FILE_ERRORS.unreadable); });
  if (!t) throw refuse(FILE_ERRORS.kind);
  if (!t.text.trim()) throw refuse(FILE_ERRORS.blank);
  return { kind: "text", ...t };
}
