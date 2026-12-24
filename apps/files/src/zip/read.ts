// Reads a zip file a piece at a time: the list at its end first, then only the file that is asked for. Used by "Open and make zip
// files" and by the Word, Excel and PowerPoint previews (Labs). The zip is treated as hostile: every number in it is checked
// against the file, names never become paths here (see `safeName`), and unpacking stops at the size the caller allows. Pure.

export interface ZipEntry {
  /** As the zip has it, with "/" between folders. Untrusted: `safeName` says whether it may become a path. */
  name: string;
  dir: boolean;
  /** Unpacked and packed bytes, as the zip says. */
  size: number;
  packed: number;
  crc: number;
  /** When it was last changed, as local time; absent when the zip has no real date. */
  mtime?: number;
  method: number;
  encrypted: boolean;
  /** Where its own header starts in the file. */
  at: number;
}
/** Reads `length` bytes from `offset`; fewer only at the end of the file. */
export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;
export type ZipProblem = "notZip" | "damaged" | "tooMany" | "zip64" | "split" | "password" | "packing" | "tooBig";
export const ZIP_WORDS: Record<ZipProblem, string> = {
  notZip: "This is not a zip file, or its end is missing.",
  damaged: "This zip file is damaged.",
  tooMany: "This zip file holds too many files to show here.",
  zip64: "This zip file is too large to open here.",
  split: "This is one part of a zip file in several parts.",
  password: "This file is protected with a password.",
  packing: "This file is packed in a way Files can't read.",
  tooBig: "This file is too big to open here once unpacked.",
};
export class ZipError extends Error {
  constructor(readonly problem: ZipProblem) { super(ZIP_WORDS[problem]); this.name = "ZipError"; }
}

export const MAX_ENTRIES = 20_000;
const MAX_LIST = 16 * 1024 * 1024;
const END = 22, CENTRAL = 46, LOCAL = 30;
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const textOf = (b: Uint8Array): string => { try { return utf8.decode(b); } catch { return new TextDecoder("windows-1252").decode(b); } };

function dosTime(date: number, time: number): number | undefined {
  const month = (date >> 5) & 15, day = date & 31;
  if (month < 1 || month > 12 || day < 1) return undefined;
  const t = new Date(1980 + (date >> 9), month - 1, day, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
  return Number.isFinite(t) ? t : undefined;
}

/** Everything the zip holds, in its own order. */
export async function listZip(size: number, read: ReadRange): Promise<ZipEntry[]> {
  if (size < END) throw new ZipError("notZip");
  const tailAt = Math.max(0, size - END - 0xffff), tail = await read(tailAt, size - tailAt), tv = viewOf(tail);
  let end = -1;
  for (let i = tail.length - END; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50 && i + END + tv.getUint16(i + 20, true) <= tail.length) { end = i; break; }
  if (end < 0) throw new ZipError("notZip");
  if (tv.getUint16(end + 4, true) !== 0 || tv.getUint16(end + 6, true) !== 0) throw new ZipError("split");
  const count = tv.getUint16(end + 10, true), length = tv.getUint32(end + 12, true), start = tv.getUint32(end + 16, true);
  if (count === 0xffff || length === 0xffffffff || start === 0xffffffff) throw new ZipError("zip64");
  if (count > MAX_ENTRIES || length > MAX_LIST) throw new ZipError("tooMany");
  if (start + length > tailAt + end) throw new ZipError("damaged");
  const list = start >= tailAt ? tail.subarray(start - tailAt, start - tailAt + length) : await read(start, length);
  if (list.length !== length) throw new ZipError("damaged");
  const v = viewOf(list), out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + CENTRAL > length || v.getUint32(p, true) !== 0x02014b50) throw new ZipError("damaged");
    const nameLength = v.getUint16(p + 28, true), next = p + CENTRAL + nameLength + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (next > length) throw new ZipError("damaged");
    const packed = v.getUint32(p + 20, true), unpacked = v.getUint32(p + 24, true), at = v.getUint32(p + 42, true);
    if (packed === 0xffffffff || unpacked === 0xffffffff || at === 0xffffffff) throw new ZipError("zip64");
    if (at + LOCAL + packed > start) throw new ZipError("damaged");
    const name = textOf(list.subarray(p + CENTRAL, p + CENTRAL + nameLength)).replace(/\\/g, "/");
    out.push({ name, dir: name.endsWith("/"), size: unpacked, packed, crc: v.getUint32(p + 16, true), mtime: dosTime(v.getUint16(p + 14, true), v.getUint16(p + 12, true)),
      method: v.getUint16(p + 10, true), encrypted: (v.getUint16(p + 8, true) & 1) === 1, at });
    p = next;
  }
  return out;
}

let table: Uint32Array | undefined;
/** The checksum zip files carry; pass the last answer as `from` to go on with the next piece. */
export function crc32(bytes: Uint8Array, from = 0): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = ~from >>> 0;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** One file out of the zip, whole and checked. `most` is the most unpacked bytes the caller will take. */
export async function readEntry(entry: ZipEntry, read: ReadRange, most: number): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipError("password");
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError("packing");
  if (entry.size > most) throw new ZipError("tooBig");
  const head = await read(entry.at, LOCAL);
  if (head.length !== LOCAL || viewOf(head).getUint32(0, true) !== 0x04034b50) throw new ZipError("damaged");
  const from = entry.at + LOCAL + viewOf(head).getUint16(26, true) + viewOf(head).getUint16(28, true);
  const packed = entry.packed ? await read(from, entry.packed) : new Uint8Array();
  if (packed.length !== entry.packed) throw new ZipError("damaged");
  const out = entry.method === 0 ? packed : await inflate(packed, entry.size);
  if (out.length !== entry.size || crc32(out) !== entry.crc) throw new ZipError("damaged");
  return out;
}

/** Stops as soon as more comes out than the zip said, so a small file cannot unpack without end. */
async function inflate(packed: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  const reader = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let at = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > size) throw new ZipError("damaged");
      out.set(value, at); at += value.length;
    }
  } catch { await reader.cancel().catch(() => {}); throw new ZipError("damaged"); }
  if (at !== size) throw new ZipError("damaged");
  return out;
}

/** The entry's name as a path inside a folder, or nothing when it would leave the folder or is no plain name. */
export function safeName(name: string): string | undefined {
  if (!name || name.startsWith("/") || /^[a-z]:/i.test(name) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)) return undefined;
  const parts = name.replace(/\/+$/, "").split("/");
  return parts.some((p) => !p || p === "." || p === "..") ? undefined : parts.join("/");
}
