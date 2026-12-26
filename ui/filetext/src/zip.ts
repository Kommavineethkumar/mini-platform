// Read a zip in the window, as a hostile file: Word, Excel and PowerPoint files (office.ts) and the Agent's skill packages
// (apps/agent/src/core/skillPackage.ts). Only the central directory is read up front; an entry is unpacked when it is asked for, and nothing is
// ever written anywhere. No zip64, multi-disk or password-protected files. What a header says about a size is never trusted: the
// cap is held on the bytes as they come out. It throws `ZipError` with a reason, and each caller says it in its own words.

export type ZipFault = "damaged" | "packing" | "password" | "tooMany" | "unpackedBig" | "window";

export class ZipError extends Error {
  constructor(readonly fault: ZipFault) {
    super(fault);
  }
}

export interface ZipEntry {
  method: number;
  /** Bytes as packed. */
  size: number;
  /** Bytes once unpacked, as the file claims. */
  unpacked: number;
  crc: number;
  /** Where its local header starts. */
  local: number;
  /** A symbolic link: its content is a path, not a file's text. */
  link: boolean;
}

/** The central directory, read without unpacking anything. */
export function zipIndex(bytes: Uint8Array, maxEntries: number): Map<string, ZipEntry> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory: the last 22 bytes, or up to 64 KB earlier when the archive has a comment.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new ZipError("damaged");
  const count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), at = v.getUint32(end + 16, true);
  if (v.getUint16(end + 4, true) !== 0 || v.getUint16(end + 6, true) !== 0 || v.getUint16(end + 8, true) !== count) throw new ZipError("packing");
  if (count === 0xffff || size === 0xffffffff || at === 0xffffffff) throw new ZipError("packing");
  if (count > maxEntries) throw new ZipError("tooMany");
  if (at + size > end) throw new ZipError("damaged");
  const entries = new Map<string, ZipEntry>();
  const dec = new TextDecoder();
  let p = at;
  for (let n = 0; n < count; n++) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) throw new ZipError("damaged");
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true), local = v.getUint32(p + 42, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    if (flags & 1) throw new ZipError("password");
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new ZipError("packing");
    if (p + 46 + nlen > end) throw new ZipError("damaged");
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    if (entries.has(name)) throw new ZipError("damaged");
    // The upper half of the outside attributes is the Unix file mode, when the file was packed with one.
    const link = (v.getUint16(p + 40, true) & 0xf000) === 0xa000;
    entries.set(name, { method, size: csize, unpacked: usize, crc: v.getUint32(p + 16, true), local, link });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

/** How much may come out: of this entry, and of everything read with the same `used`. */
export interface ZipCap {
  entry: number;
  total: number;
  used: { n: number };
}

/** Unpacks deflated bytes at once, and throws `ZipError` past `most`. For a worker, which has no `DecompressionStream`. */
export type Inflate = (data: Uint8Array, most: number) => Uint8Array;

/** The bytes of one entry, never more than the cap allows. */
export async function unzipEntry(bytes: Uint8Array, e: ZipEntry, cap: ZipCap, inflate?: Inflate): Promise<Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (e.local + 30 > bytes.length || v.getUint32(e.local, true) !== 0x04034b50) throw new ZipError("damaged");
  const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  if (start + e.size > bytes.length) throw new ZipError("damaged");
  const data = bytes.subarray(start, start + e.size);
  if (e.method === 0) {
    cap.used.n += data.length;
    if (data.length > cap.entry || cap.used.n > cap.total) throw new ZipError("unpackedBig");
    return data;
  }
  if (e.method !== 8) throw new ZipError("packing");
  if (inflate) {
    const out = inflate(data, Math.min(cap.entry, cap.total - cap.used.n));
    cap.used.n += out.length;
    return out;
  }
  return inflateCapped(data, cap);
}

/** Packed bytes are fed in small pieces: an engine may unpack a whole piece at once, and one byte can become a thousand. */
const FEED = 4096;

/** Inflate while it streams, and stop as soon as this entry or the whole file is over its limit. */
async function inflateCapped(data: Uint8Array, cap: ZipCap): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new ZipError("window");
  let inflate: DecompressionStream;
  // An engine can have the class and not this format.
  try { inflate = new DecompressionStream("deflate-raw"); } catch { throw new ZipError("window"); }
  let fed = 0;
  const packed = new ReadableStream<BufferSource>({
    pull(c) {
      if (fed >= data.length) return c.close();
      c.enqueue(data.slice(fed, fed + FEED));
      fed += FEED;
    },
  });
  const reader = packed.pipeThrough(inflate).getReader();
  const chunks: Uint8Array[] = [];
  let part = 0;
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try { next = await reader.read(); } catch { throw new ZipError("damaged"); }
    if (next.done) break;
    part += next.value.length;
    cap.used.n += next.value.length;
    if (part > cap.entry || cap.used.n > cap.total) {
      await reader.cancel().catch(() => undefined);
      throw new ZipError("unpackedBig");
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(part);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** The checksum a zip keeps for each entry. Small texts only: it goes bit by bit, with no table. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
