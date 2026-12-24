// Reading a ZIP file somebody else made. It is untrusted: sizes and counts are capped, the unpacked size is counted while it
// streams out (never taken from what the file says), a name that climbs out of its folder is dropped, and nothing is written
// anywhere. Zip64 is read only as far as its plain fields go; a file that needs more, or a password, is refused in plain words.
// Uses DecompressionStream, so it runs in a window and not in an app's worker.
import { decodeText, FileRefusal, megabytes } from "./text";

export interface UnzipLimits {
  /** Most entries in the file, folders included. */
  entries: number;
  /** Most bytes one entry may unpack to. */
  each: number;
  /** Most bytes everything that is read may unpack to. */
  total: number;
}

export const UNZIP_LIMITS: UnzipLimits = { entries: 20_000, each: 20 * 1024 * 1024, total: 200 * 1024 * 1024 };

export interface ZipEntry {
  /** The path inside the file with "/" between folders. Never absolute, never with "..". */
  path: string;
  /** The last part of the path. */
  name: string;
  /** What the file says it unpacks to. For showing only. */
  size: number;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

export interface ZipContents {
  /** Files only, in the order the archive lists them. */
  entries: ZipEntry[];
  /** How many entries were left out for a path that is not safe. */
  unsafe: number;
}

/** Why a ZIP was not opened, in the words bigZip.ts uses too. */
export const damaged = (): FileRefusal => new FileRefusal("This file is damaged, so it could not be opened.", "damaged");
export const packing = (): FileRefusal => new FileRefusal("This file is packed in a way Mini can't read. Unpack it first, then choose the files inside.", "packing");

/** A path in the archive as a path to show and match on, or null when it is not a safe one. */
export function safePath(raw: string): string | null {
  const path = raw.replaceAll("\\", "/");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character in a path is a reason to refuse it.
  if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || /[\u0000-\u001f\u007f]/.test(path)) return null;
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  return parts.length === 0 || parts.includes("..") ? null : parts.join("/");
}

export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

async function inflate(data: Uint8Array, format: "deflate-raw" | "gzip", max: number, take: (n: number) => void): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw packing();
  const reader = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try {
      next = await reader.read();
    } catch {
      throw damaged();
    }
    if (next.done) break;
    size += next.value.length;
    try {
      if (size > max) throw new FileRefusal(`Something in this file is larger than ${megabytes(max)} once unpacked.`, "too-big");
      take(next.value.length);
    } catch (e) {
      await reader.cancel().catch(() => undefined);
      throw e;
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Unpacks one gzip file (not an archive), with the same care for its size. */
export const gunzip = (bytes: Uint8Array, max: number = UNZIP_LIMITS.each): Promise<Uint8Array> => inflate(bytes, "gzip", max, () => undefined);
/** Bytes that were deflated with nothing around them, as draw.io packs a page of a diagram. */
export const inflateRaw = (bytes: Uint8Array, max: number = UNZIP_LIMITS.each): Promise<Uint8Array> => inflate(bytes, "deflate-raw", max, () => undefined);

/** Lists what is in a ZIP. Nothing is unpacked until an entry is read. */
export function openZip(bytes: Uint8Array, limits: Partial<UnzipLimits> = {}): ZipContents {
  const cap = { ...UNZIP_LIMITS, ...limits };
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw damaged();
  const count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), start = v.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || v.getUint16(end + 4, true) !== 0) throw packing();
  if (count > cap.entries) throw new FileRefusal(`This file has more than ${cap.entries.toLocaleString("en")} things in it, so it was not opened.`, "too-many");
  if (start + size > end) throw damaged();

  let used = 0;
  const take = (n: number): void => {
    used += n;
    if (used > cap.total) throw new FileRefusal(`This file is larger than ${megabytes(cap.total)} once unpacked.`, "too-big");
  };
  const out: ZipContents = { entries: [], unsafe: 0 };
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let p = start;
  for (let n = 0; n < count; n++) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) throw damaged();
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const packed = v.getUint32(p + 20, true), unpacked = v.getUint32(p + 24, true), local = v.getUint32(p + 42, true);
    const nameLength = v.getUint16(p + 28, true), rest = v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (p + 46 + nameLength > end) throw damaged();
    const rawName = bytes.subarray(p + 46, p + 46 + nameLength);
    p += 46 + nameLength + rest;
    let raw: string;
    try {
      raw = utf8.decode(rawName);
    } catch {
      raw = new TextDecoder("windows-1252").decode(rawName);
    }
    if (/[\\/]$/.test(raw)) continue;
    const path = safePath(raw);
    if (!path) {
      out.unsafe++;
      continue;
    }
    // What macOS adds beside each file.
    if (path.startsWith("__MACOSX/") || path.endsWith(".DS_Store")) continue;
    const read = async (): Promise<Uint8Array> => {
      if (flags & 1) throw new FileRefusal("This file is protected with a password, so it can't be read. Unpack it first, then choose the files inside.", "locked");
      if (packed === 0xffffffff || local === 0xffffffff) throw packing();
      if (local + 30 > bytes.length || v.getUint32(local, true) !== 0x04034b50) throw damaged();
      const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      if (from + packed > start) throw damaged();
      const data = bytes.subarray(from, from + packed);
      if (method === 8) return inflate(data, "deflate-raw", cap.each, take);
      if (method !== 0) throw packing();
      if (data.length > cap.each) throw new FileRefusal(`Something in this file is larger than ${megabytes(cap.each)}.`, "too-big");
      take(data.length);
      return data.slice();
    };
    out.entries.push({ path, name: path.slice(path.lastIndexOf("/") + 1), size: unpacked, bytes: read, text: async () => decodeText(await read()) });
  }
  return out;
}
