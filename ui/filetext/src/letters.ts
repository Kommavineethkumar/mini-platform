// Bytes as text without the browser's list of encodings: a worker's `TextDecoder` knows UTF-8 only.

/** What Windows has where Latin-1 has nothing (0x80 to 0x9F). */
const HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
export const windowsLetter = (c: number): string => (c >= 0x80 && c < 0xa0 ? HIGH.charAt(c - 0x80) : String.fromCharCode(c));

const CHUNK = 8192;
export function windowsText(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return out.replace(/[\x80-\x9f]/g, (c) => windowsLetter(c.charCodeAt(0)));
}
export function utf16Text(bytes: Uint8Array, bigFirst: boolean): string {
  const units: number[] = [];
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    units.push(bigFirst ? ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0) : ((bytes[i + 1] ?? 0) << 8) | (bytes[i] ?? 0));
    if (units.length === CHUNK) { out += String.fromCharCode(...units); units.length = 0; }
  }
  return out + String.fromCharCode(...units);
}

/** Bytes that no text has: control characters other than tab, line ends, form feed and escape. */
const binary = (bytes: Uint8Array): boolean => bytes.some((b) => b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x1b);

/** The bytes as text, or null when they are not text. As `decodeText` (text.ts) reads them, on any engine. */
export function lettersOf(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16Text(bytes.subarray(2), false);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16Text(bytes.subarray(2), true);
  if (binary(bytes)) return null;
  // A character cut in two at the end is left out.
  let end = bytes.length;
  for (let back = 1; back <= 3 && back <= end; back++) {
    const c = bytes[end - back] ?? 0;
    if (c < 0x80) break;
    if (c >= 0xc0) { if (back < (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2)) end -= back; break; }
  }
  const text = new TextDecoder().decode(bytes.subarray(0, end)).replace(/^\uFEFF/, "");
  // Bytes that are no UTF-8 come out as this mark. A text that already had it in it keeps it, and all its other letters.
  let marks = 0, had = 0;
  for (let i = text.indexOf("\uFFFD"); i >= 0; i = text.indexOf("\uFFFD", i + 1)) marks++;
  if (marks) for (let i = 0; i + 2 < end; i++) if (bytes[i] === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd) had++;
  return marks > had ? windowsText(bytes) : text;
}
