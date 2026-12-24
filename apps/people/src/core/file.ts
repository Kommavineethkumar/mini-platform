// A contacts file as bytes: finds its text encoding, then which kind of file it is by what it says (its name comes second:
// a card saved as .txt is still a card). Pure: bytes in, drafts out, and a plain sentence when the file cannot be read.
import type { FileRead } from "../types";
import { readCsv } from "./csv";
import { decodeBytes, nothingRead, readVcard } from "./vcard";

/** The largest file read. Photos make up nearly all of a large one, and are not kept. */
export const FILE_BYTES = 20 * 1024 * 1024;

const starts = (bytes: Uint8Array, ...with_: number[]): boolean => with_.every((b, i) => bytes[i] === b);

/** The text of a file: UTF-16 by its mark, else UTF-8, else Latin-1 as Windows writes it. */
export function decodeText(bytes: Uint8Array): string {
  if (starts(bytes, 0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (starts(bytes, 0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  return decodeBytes(bytes);
}

export function readContactsFile(bytes: Uint8Array, fileName: string): FileRead {
  if (bytes.length > FILE_BYTES) return nothingRead("This file is larger than 20 MB. Export your contacts without photos, or split the file, and import it again.");
  // The two Excel formats: a zip, and the older compound file.
  if (starts(bytes, 0x50, 0x4b, 3, 4) || starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return nothingRead("This file is not text, so its contacts cannot be read. If it is a spreadsheet, save it as CSV and import that. If it is a zip, open it and import the file inside.");
  const text = decodeText(bytes);
  if (!text.trim()) return nothingRead("This file is empty.");
  if (/^[ \t]*BEGIN:VCARD/im.test(text)) return readVcard(text, fileName);
  const table = text.includes("\0") ? nothingRead("People cannot read this kind of file. Export your contacts as a vCard (.vcf) or CSV file.") : readCsv(text, fileName);
  return table.problem && /\.(vcf|vcard)$/i.test(fileName) ? readVcard(text, fileName) : table;
}
