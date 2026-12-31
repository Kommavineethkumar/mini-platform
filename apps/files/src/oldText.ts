// Text that is not UTF-8: a file from an older program, or from Windows (Excel's CSV, a .reg file). Files shows and searches it, read
// the way it was written, and never writes it: only UTF-8 is written here. The Editor opens a copy of one by the same rules. Pure.

const utf16 = (b: Uint8Array): "utf-16le" | "utf-16be" | null => (b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : null);

/** A letter no text has: a control mark that is no tab, line end, page end or escape. */
const odd = (c: number): boolean => c < 0x20 && (c < 9 || c > 13) && c !== 27;

/** What 0x80 to 0x9f are in Windows' own letters (windows-1252); the rest are as in Unicode. */
const CP1252 = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
/** Letters by their numbers, some thousand at a time: a call takes only so many. */
function letters(units: Uint16Array): string {
  let text = "";
  for (let i = 0; i < units.length; i += 4096) text += String.fromCharCode(...units.subarray(i, i + 4096));
  return text;
}
/** Two bytes to a letter, after its mark. Half a letter is U+FFFD, as a page reads it. The worker's TextDecoder knows UTF-8 only. */
function readWide(b: Uint8Array, big: boolean): string {
  const units = new Uint16Array(Math.ceil((b.length - 2) / 2));
  for (let i = 0, at = 2; i < units.length; i++, at += 2) units[i] = at + 1 >= b.length ? 0xfffd : big ? ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0) : (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
  for (let i = 0; i < units.length; i++) {
    const c = units[i] ?? 0;
    if (c < 0xd800 || c > 0xdfff) continue;
    const next = units[i + 1] ?? 0;
    if (c < 0xdc00 && next >= 0xdc00 && next <= 0xdfff) i++; else units[i] = 0xfffd;
  }
  return letters(units);
}
const readBytes = (b: Uint8Array): string => letters(Uint16Array.from(b, (c) => (c > 0x7f && c < 0xa0 ? CP1252.charCodeAt(c - 0x80) : c)));

const VALUES = new Uint8Array(128);
for (let i = 0; i < 64; i++) VALUES["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".charCodeAt(i)] = i;
/** The bytes of base64 text, which is how the host hands over a file that is no UTF-8. A worker has no atob. */
export function fromBase64(s: string): Uint8Array {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 61) end--;
  const out = new Uint8Array(Math.floor((end * 3) / 4)), value = (i: number): number => (i < end ? VALUES[s.charCodeAt(i)] ?? 0 : 0);
  for (let i = 0, at = 0; at < out.length; i += 4) {
    const v = (value(i) << 18) | (value(i + 1) << 12) | (value(i + 2) << 6) | value(i + 3);
    out[at++] = v >> 16; out[at++] = (v >> 8) & 255; out[at++] = v & 255; // past the end is dropped
  }
  return out;
}

/** The text of such a file, or null when these bytes are no text. */
export function oldText(bytes: Uint8Array): string | null {
  const wide = utf16(bytes);
  if (wide) {
    const text = readWide(bytes, wide === "utf-16be");
    let cut = 0;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (odd(c) || c >= 0xfffe) return null; if (c === 0xfffd) cut++; }
    return cut > 1 ? null : text;
  }
  // Without a mark it is one byte to a letter. Pictures, archives and programs have bytes that no such text has.
  let high = 0;
  for (const c of bytes) { if (odd(c)) return null; if (c > 0x7f) high++; }
  return bytes.length > 0 && high < bytes.length / 2 ? readBytes(bytes) : null;
}
