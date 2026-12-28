// A minimal ZIP writer and reader, so "Download" works with no permission.
import { deflateSync, inflateSync } from "fflate";

const te = new TextEncoder();

let table: Uint32Array | null = null;
export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** DOS date/time for 2026-01-01 00:00: a fixed stamp, so the same files always give the same bytes. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * `{ "a/b.txt": "text" }` → the bytes of a .zip with every path under `root/`. Each file is deflated where that makes it smaller, which
 * every Mini, every Portal and every unzip tool reads. A made app holds Mini's shared code as text, so it is a third of the size it
 * would be stored. Level 6: 9 is slower for one percent.
 */
export function zipFiles(files: Record<string, string>, root = ""): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: DataView, o: number, n: number) => v.setUint16(o, n, true);
  const u32 = (v: DataView, o: number, n: number) => v.setUint32(o, n >>> 0, true);
  for (const [path, text] of Object.entries(files)) {
    const name = te.encode(root ? `${root.replace(/\/+$/, "")}/${path}` : path);
    const data = te.encode(text);
    const crc = crc32(data);
    const small = deflateSync(data, { level: 6 }), packed = small.length < data.length;
    const body = packed ? small : data, method = packed ? 8 : 0;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, 0x0800); u16(lv, 8, method); u16(lv, 10, DOS_TIME); u16(lv, 12, DOS_DATE);
    u32(lv, 14, crc); u32(lv, 18, body.length); u32(lv, 22, data.length); u16(lv, 26, name.length); u16(lv, 28, 0);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, 0x0800); u16(cv, 10, method); u16(cv, 12, DOS_TIME); u16(cv, 14, DOS_DATE);
    u32(cv, 16, crc); u32(cv, 20, body.length); u32(cv, 24, data.length); u16(cv, 28, name.length); u16(cv, 30, 0); u16(cv, 32, 0);
    u16(cv, 34, 0); u16(cv, 36, 0); u32(cv, 38, 0); u32(cv, 42, offset);
    cen.set(name, 46);
    parts.push(local, body);
    central.push(cen);
    offset += local.length + body.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 8, central.length); u16(ev, 10, central.length); u32(ev, 12, centralSize); u32(ev, 16, offset);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * Read a zip that `zipFiles` made: path → text, all of it at once. Its name is from when nothing in one was deflated.
 * A package from somewhere else goes through `indexZip`, which bounds what it unpacks.
 */
export function unzipStored(bytes: Uint8Array): Record<string, string> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const td = new TextDecoder();
  const out: Record<string, string> = {};
  let o = 0;
  while (o + 30 <= bytes.length && v.getUint32(o, true) === 0x04034b50) {
    const size = v.getUint32(o + 18, true), nameLen = v.getUint16(o + 26, true), extraLen = v.getUint16(o + 28, true);
    const name = td.decode(bytes.subarray(o + 30, o + 30 + nameLen));
    const body = bytes.subarray(o + 30 + nameLen + extraLen, o + 30 + nameLen + extraLen + size);
    const data = v.getUint16(o + 8, true) === 8 ? inflateSync(body, { out: new Uint8Array(v.getUint32(o + 22, true)) }) : body;
    if (crc32(data) !== v.getUint32(o + 14, true)) throw new Error(`${name} fails its checksum`);
    out[name] = td.decode(data);
    o += 30 + nameLen + extraLen + size;
  }
  return out;
}

// Match the host's .minipkg limits.
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

interface ZipEntry {
  size: number;
  text(): Promise<string>;
}

async function inflate(compressed: Uint8Array, size: number, name: string): Promise<Uint8Array> {
  let offset = 0;
  const input = new ReadableStream<BufferSource>({
    pull(controller) {
      if (offset === compressed.length) {
        controller.close();
        return;
      }
      // Bound the output the native inflater can queue in a single write.
      const end = Math.min(offset + 4096, compressed.length);
      controller.enqueue(new Uint8Array(compressed.subarray(offset, end)));
      offset = end;
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const data = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (written + value.length > size) {
        await reader.cancel();
        throw new Error(`${name} exceeds its declared size`);
      }
      data.set(value, written);
      written += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (written !== size) throw new Error(`${name} does not match its declared size`);
  return data;
}

/** Index a Mini package. Inflate only the entries whose text the caller needs. */
export function indexZip(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.length > MAX_PACKAGE_BYTES) throw new Error("Package is larger than 50 MB");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const invalid = () => new Error("Invalid .minipkg ZIP directory");
  let end = bytes.length - 22;
  const firstEnd = Math.max(0, end - 0xffff);
  while (end >= firstEnd && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < firstEnd || u32(end + 4) !== 0 || u16(end + 8) !== u16(end + 10)) throw invalid();
  const dir = u32(end + 16), count = u16(end + 10);
  if (dir + u32(end + 12) !== end || count > MAX_ENTRIES) throw invalid();

  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let total = 0, cursor = dir;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50 || u16(cursor + 34) !== 0) throw invalid();
    const nameLength = u16(cursor + 28);
    const next = cursor + 46 + nameLength + u16(cursor + 30) + u16(cursor + 32);
    if (next > end || !nameLength) throw invalid();
    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decoder.decode(rawName);
    const flags = u16(cursor + 8), method = u16(cursor + 10);
    const crc = u32(cursor + 16), compressedSize = u32(cursor + 20), size = u32(cursor + 24);
    const local = u32(cursor + 42);
    cursor = next;
    total += size;
    if (total > MAX_UNPACKED_BYTES) throw new Error("Package unpacks to more than 200 MB");
    if (flags & 1 || (method !== 0 && method !== 8)) throw new Error(`${name} uses unsupported ZIP compression or encryption`);
    if (entries.has(name) || local + 30 > dir || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method || u16(local + 26) !== nameLength) throw invalid();
    const start = local + 30 + nameLength + u16(local + 28);
    // When bit 3 is set, the local CRC and sizes may be zero. The directory supplies them.
    const matches = (offset: number, expected: number) => u32(local + offset) === expected ||
      ((flags & 8) !== 0 && u32(local + offset) === 0);
    if (start + compressedSize > dir || !matches(14, crc) || !matches(18, compressedSize) || !matches(22, size) ||
        (method === 0 && compressedSize !== size) ||
        !rawName.every((byte, index) => bytes[local + 30 + index] === byte)) throw invalid();

    entries.set(name, {
      size,
      async text() {
        const compressed = bytes.subarray(start, start + compressedSize);
        const data = method === 0 ? compressed : await inflate(compressed, size, name);
        if (crc32(data) !== crc) throw new Error(`${name} fails its checksum`);
        return decoder.decode(data);
      },
    });
  }
  if (cursor !== end) throw invalid();
  return entries;
}
