// A file that is plain text: notes, tables (CSV), code, logs, mail, web pages. Told by its bytes, never by its name.

/** Only the start is read: far more than `maxChars` characters of any language. */
const HEAD_BYTES = 1024 * 1024;

/** Bytes that no text has: control characters other than tab, line ends, form feed and escape. */
const binary = (bytes: Uint8Array): boolean => bytes.some((b) => b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x1b);

/** The bytes as text, or null when they are not text. UTF-8, UTF-16 with its mark, or the older Windows letters. */
export function decodeText(bytes: Uint8Array, whole = true): string | null {
  // Only a part of the file: a character cut in two at its end is left out, not refused.
  const part = { stream: !whole };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes, part);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes, part);
  if (binary(bytes)) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes, part); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** The first `maxChars` characters, and whether there was more. Null: not a text file. */
export async function readText(file: Blob, maxChars: number): Promise<{ text: string; cut: boolean } | null> {
  const text = decodeText(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()), file.size <= HEAD_BYTES);
  if (text === null) return null;
  const cut = text.length > maxChars || file.size > HEAD_BYTES;
  return { text: text.length > maxChars ? text.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, "") : text, cut };
}
