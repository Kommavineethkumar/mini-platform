// Text that is not UTF-8: a file from an older program, or from Windows (Excel's CSV, a .reg file). Files shows and searches it, read
// the way it was written, and never writes it: only UTF-8 is written here. The Editor opens a copy of one by the same rules. Pure.

const utf16 = (b: Uint8Array): "utf-16le" | "utf-16be" | null => (b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : null);

/** A letter no text has: a control mark that is no tab, line end, page end or escape. */
const odd = (c: number): boolean => c < 0x20 && (c < 9 || c > 13) && c !== 27;

/** The text of such a file, or null when these bytes are no text. */
export function oldText(bytes: Uint8Array): string | null {
  const wide = utf16(bytes);
  if (wide) {
    const text = new TextDecoder(wide).decode(bytes);
    let cut = 0;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (odd(c) || c >= 0xfffe) return null; if (c === 0xfffd) cut++; }
    return cut > 1 ? null : text;
  }
  // Without a mark it is one byte to a letter. Pictures, archives and programs have bytes that no such text has.
  let high = 0;
  for (const c of bytes) { if (odd(c)) return null; if (c > 0x7f) high++; }
  return bytes.length > 0 && high < bytes.length / 2 ? new TextDecoder("windows-1252").decode(bytes) : null;
}
