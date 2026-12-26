// PDFs other apps make from one in the workspace (`files.pdf.keep.v1`), such as the Reader's filled copy of a form: what may be
// kept, and under what name. Pure: no imports of the SDK, so it is tested without a host.
import { NOT_IN_NAMES, WINDOWS_DEVICE } from "./pictures/keep";

/** The host reads and writes at most this much of one file. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** A PDF says so within its first bytes. Never told from its name, which can say anything. */
export const isPdfHead = (head: readonly number[] | null): boolean => !!head && String.fromCharCode(...head).startsWith("%PDF-");

/** A file name made from what the caller asks for, always ending in .pdf; never a path. */
export function pdfName(name: string): string {
  let stem = name.normalize("NFC").replace(NOT_IN_NAMES, " ").replace(/\s+/g, " ").trim().replace(/\.pdf$/i, "");
  stem = [...stem.replace(/^[.\s]+/, "")].slice(0, 120).join("").replace(/[.\s]+$/, "") || "Document";
  return `${WINDOWS_DEVICE.test(stem) ? `${stem} document` : stem}.pdf`;
}
