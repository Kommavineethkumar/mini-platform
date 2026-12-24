// A large file to read (LargeFile.tsx): the limits and the reading in pieces. No imports.

/** Larger than this is not shown at all: a text this long already takes the browser about a second to lay out. */
export const MAX_READ_BYTES = 20 * 1024 * 1024;
/** The host hands out at most 10 MB in one answer (docs/CONTRACT.md, `/fs/blob`). */
export const PART_BYTES = 8 * 1024 * 1024;
export const MAX_COLOURED_LINE = 20_000;

const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;
export const largeNote = (size: number): string => `${mb(size)}, too large to edit here. You can read it, find in it and copy from it.`;
export const tooLargeNote = (size: number): string => `${mb(size)} is too large to show here. The limit is ${MAX_READ_BYTES / 1048576} MB.`;

/** The whole text, read a part at a time; null when `gone` says nobody waits for it any more. A letter cut by the end of a part is put together again. */
export async function readInParts(size: number, part: (start: number, end: number) => Promise<ArrayBuffer>, gone: () => boolean, most = PART_BYTES): Promise<string | null> {
  const decoder = new TextDecoder(), out: string[] = [];
  for (let at = 0; at < size;) {
    const to = Math.min(size, at + most), bytes = await part(at, to - 1);
    if (gone()) return null;
    out.push(decoder.decode(bytes, { stream: true }));
    if (bytes.byteLength < to - at) break; // the file is shorter than it was a moment ago
    at = to;
  }
  out.push(decoder.decode());
  return out.join("");
}

export function longestLine(text: string): number {
  let most = 0, at = 0;
  for (let nl = text.indexOf("\n"); nl >= 0; nl = text.indexOf("\n", at)) { most = Math.max(most, nl - at); at = nl + 1; }
  return Math.max(most, text.length - at);
}
