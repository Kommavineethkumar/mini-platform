// Text that is not UTF-8: a file from an older program, or from Windows (Excel's CSV, a .reg file). The Editor edits UTF-8 alone, so
// it offers to open a copy of such a file, read the way it was written, and never writes the file itself. Pure.

/** How many bytes of a file say whether it is such a text. An even number, so that no letter of UTF-16 is cut. */
export const LOOK_BYTES = 4096;

const utf16 = (b: Uint8Array): "utf-16le" | "utf-16be" | null => (b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : null);

/** Whether these bytes read as text in an older form. `start` alone may be there of a longer file. Anything with a character that no text has is no text. */
export function isOldText(start: Uint8Array): boolean {
  const wide = utf16(start);
  if (wide) { const text = new TextDecoder(wide).decode(start); return !/[\0-\x08\x0e-\x1a\x1c-\x1f\ufffe\uffff]/.test(text) && (text.match(/\ufffd/g)?.length ?? 0) <= 1; }
  // Without a mark it is one byte to a letter. Pictures, archives and programs have bytes that no such text has.
  let high = 0;
  for (const c of start) { if (c < 0x20 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 27) return false; if (c > 0x7f) high++; }
  return start.length > 0 && high < start.length / 2;
}

export const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** The text of such a file. */
export const oldText = (bytes: Uint8Array): string => new TextDecoder(utf16(bytes) ?? "windows-1252").decode(bytes);
