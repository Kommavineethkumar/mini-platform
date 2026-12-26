// Find a file (Labs): what a file says, as text to look through. Plain text in the ways it is written, and Word, Excel and
// PowerPoint files through the readers their preview has (kinds/), held to less than a preview is, since many are read in a row.
import { kindOf } from "../kinds/kind";
import { openPack, PackError, type ReadRange } from "../kinds/pack";
import { openBook, sheetText } from "../kinds/sheet";
import { readDeck, slideText } from "../kinds/slides";
import { readWord, wordText } from "../kinds/word";

const MB = 1024 * 1024;
/** One file, unpacked: a part of it, all that is read, and the letters taken from it. */
export const OFFICE_LIMITS = { part: 8 * MB, all: 16 * MB, letters: 2 * MB };

/** A Word, Excel or PowerPoint file that Files can read: not an older one, and not one that can run macros. */
export function isOffice(path: string): boolean {
  const kind = kindOf(path);
  return !!kind && !kind.types && !kind.closed;
}

export interface Inside { text: string; /** Only its beginning was read. */ partly?: true }
export async function officeText(path: string, size: number, read: ReadRange, limits = OFFICE_LIMITS): Promise<Inside> {
  const pack = await openPack(size, read, limits), family = kindOf(path)?.family;
  let text = "", partly = false;
  if (family === "word") { const doc = await readWord(pack); text = wordText(doc); partly = doc.cut; }
  else if (family === "slides") { const deck = await readDeck(pack); text = deck.slides.map(slideText).join("\n"); partly = deck.more > 0; }
  else {
    const book = await openBook(pack);
    for (const sheet of book.sheets) {
      if (text.length > limits.letters) { partly = true; break; }
      text += `${sheet.name}\n`;
      if (!sheet.part) continue;
      try {
        const got = await book.read(sheet);
        text += `${sheetText(got)}\n`;
        if (got.moreRows || got.moreColumns) partly = true;
      } catch (e) {
        // One sheet that is too much, or damaged, does not hide the words of the others.
        if (!(e instanceof PackError)) throw e;
        partly = true;
      }
    }
  }
  if (text.length > limits.letters) { text = text.slice(0, limits.letters); partly = true; }
  return { text, ...(partly ? { partly: true as const } : {}) };
}

/** The bytes as text, or nothing when they are no text: UTF-8, UTF-16 with its mark, or what Excel on Windows saves a table in. */
export function textOf(bytes: Uint8Array): string | undefined {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : undefined;
  if (wide) return new TextDecoder(wide).decode(bytes);
  if (bytes.includes(0)) return undefined;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}
