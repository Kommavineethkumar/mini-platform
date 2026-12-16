// Zip files, written and read with nothing but typed arrays: Files' worker runs where there is no CompressionStream,
// no atob and no library. Everything here is pure (bytes in, bytes out), so the worker decides what touches the disk.
//
// Reading is the careful half. A zip is somebody else's file: its list of items is checked in full (names, sizes,
// kinds) before one byte is unpacked, and unpacking stops the moment an item grows past the size the list promised.
import { formatBytes } from "./core";

const encoder = new TextEncoder(), decoder = new TextDecoder();

/** The host reads and writes at most 10 MB per file, so that is the largest zip Files can open or make. */
export const MAX_ZIP_BYTES = 10 * 1024 * 1024;
/** The most items (files and folders) one zip may hold, to extract or to make. */
export const MAX_ZIP_ITEMS = 2000;
/** The largest single file in a zip, packed or unpacked (the host's 10 MB per file again). */
export const MAX_ZIP_FILE_BYTES = 10 * 1024 * 1024;
/** The most a zip may unpack to in total. A zip bomb is refused from its list of items, before anything is written. */
export const MAX_UNZIP_TOTAL_BYTES = 50 * 1024 * 1024;
/** The most Files reads to make one zip. The finished zip must still fit in MAX_ZIP_BYTES. */
export const MAX_ZIP_INPUT_BYTES = 20 * 1024 * 1024;
// These caps are sized for the worker: a 64 MB heap and an interpreter. Run there on a busy 4-core machine, the largest
// extraction (a 9.3 MB zip to 50 MB) took about 30 s and the largest compression (20 MB to a 9.4 MB zip) about 24 s,
// which is why both actions ask for a 5 minute time limit in the manifest.
const MAX_ZIP_DEPTH = 32;

const NOTHING = "Nothing was extracted.";
const refuse = (message: string) => Object.assign(new Error(message), { code: "invalid_input" as const });
const damaged = () => refuse(`This zip is damaged or incomplete. ${NOTHING}`);
/** A name from a zip, short enough to say in a message. */
const shown = (name: string) => name.length > 80 ? `${name.slice(0, 79)}…` : name;

// ---- base64 (the only way bytes cross host.fs) ----

const B64 = encoder.encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const B64_VALUE = new Uint8Array(256).fill(255);
for (let i = 0; i < 64; i++) B64_VALUE[B64[i] as number] = i;

export function bytesToBase64(bytes: Uint8Array): string {
  const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4);
  const whole = bytes.length - (bytes.length % 3);
  let o = 0, i = 0;
  for (; i < whole; i += 3) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8) | (bytes[i + 2] as number);
    out[o++] = B64[n >>> 18] as number; out[o++] = B64[(n >>> 12) & 63] as number; out[o++] = B64[(n >>> 6) & 63] as number; out[o++] = B64[n & 63] as number;
  }
  if (bytes.length - whole === 1) {
    const n = (bytes[i] as number) << 16;
    out[o++] = B64[n >>> 18] as number; out[o++] = B64[(n >>> 12) & 63] as number; out[o++] = 61; out[o++] = 61;
  } else if (bytes.length - whole === 2) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8);
    out[o++] = B64[n >>> 18] as number; out[o++] = B64[(n >>> 12) & 63] as number; out[o++] = B64[(n >>> 6) & 63] as number; out[o++] = 61;
  }
  return decoder.decode(out);
}

export function base64ToBytes(text: string): Uint8Array {
  // Read straight from the string: a second copy of a 13 MB string would not fit beside the work in the worker's heap.
  let len = text.length;
  while (len && text.charCodeAt(len - 1) === 61) len--;
  if (len % 4 === 1) throw new Error("Files could not read this file's bytes.");
  const out = new Uint8Array(Math.floor(len * 3 / 4));
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    const v = code < 256 ? B64_VALUE[code] as number : 255;
    if (v === 255) throw new Error("Files could not read this file's bytes.");
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >>> bits) & 255; }
  }
  return out;
}

// ---- CRC-32 ----

let crcTable: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  const table = crcTable;
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (table[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- DEFLATE ----

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman code as one lookup: the next `bits` bits of input → `symbol << 4 | length`, or 0 for bits no code uses. */
type Huffman = { table: Uint16Array; bits: number };

function huffman(lengths: Uint8Array, from: number, to: number): Huffman {
  const count = new Uint16Array(16);
  let max = 0;
  for (let i = from; i < to; i++) { const len = lengths[i] as number; count[len] = (count[len] as number) + 1; if (len > max) max = len; }
  if (!max) return { table: new Uint16Array(1), bits: 0 };
  count[0] = 0;
  const next = new Uint16Array(16);
  for (let len = 1, left = 1, code = 0; len <= max; len++) {
    left = left * 2 - (count[len] as number);
    if (left < 0) throw damaged(); // more codes of this length than can exist
    code = (code + (count[len - 1] as number)) << 1;
    next[len] = code;
  }
  const table = new Uint16Array(1 << max);
  for (let i = from; i < to; i++) {
    const len = lengths[i] as number;
    if (!len) continue;
    let code = next[len] as number, reversed = 0;
    next[len] = code + 1;
    for (let b = 0; b < len; b++) { reversed = (reversed << 1) | (code & 1); code >>= 1; }
    const entry = ((i - from) << 4) | len;
    for (let k = reversed; k < table.length; k += 1 << len) table[k] = entry;
  }
  return { table, bits: max };
}

let fixedCodes: { lit: Huffman; dist: Huffman } | undefined;
function fixed() {
  if (!fixedCodes) {
    const lengths = new Uint8Array(288 + 30);
    lengths.fill(8, 0, 144); lengths.fill(9, 144, 256); lengths.fill(7, 256, 280); lengths.fill(8, 280, 288); lengths.fill(5, 288);
    fixedCodes = { lit: huffman(lengths, 0, 288), dist: huffman(lengths, 288, 318) };
  }
  return fixedCodes;
}

/**
 * Unpack raw DEFLATE data from `src[pos, end)` into exactly `size` bytes. It never writes more than `size`: data that
 * would grow past it (a zip bomb whose list of items lies) is refused at that byte, with at most `size` bytes held.
 */
export function inflate(src: Uint8Array, pos: number, end: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let op = 0, buf = 0, cnt = 0, pad = 0;
  // `pad` counts the zero bytes lent past the end of the data. Using one of their bits means the data ran out.
  const fill = () => { while (cnt <= 16) { if (pos < end) buf |= (src[pos++] as number) << cnt; else pad++; cnt += 8; } };
  const take = (n: number) => {
    fill();
    const value = buf & ((1 << n) - 1);
    buf >>>= n; cnt -= n;
    if (cnt < pad * 8) throw damaged();
    return value;
  };
  const symbol = (code: Huffman) => {
    fill();
    const entry = code.table[buf & ((1 << code.bits) - 1)] as number, len = entry & 15;
    if (!len) throw damaged();
    buf >>>= len; cnt -= len;
    if (cnt < pad * 8) throw damaged();
    return entry >>> 4;
  };
  const tooBig = () => refuse(`This zip holds more than it says it does, so it was not unpacked. ${NOTHING}`);
  for (let last = 0; !last;) {
    last = take(1);
    const type = take(2);
    if (type === 0) {
      take(cnt & 7);
      const len = take(16);
      if ((len ^ take(16)) !== 0xffff) throw damaged();
      // Give back the whole bytes still buffered, then copy straight from the data.
      pos -= (cnt >> 3) - pad; buf = 0; cnt = 0; pad = 0;
      if (pos + len > end) throw damaged();
      if (op + len > size) throw tooBig();
      out.set(src.subarray(pos, pos + len), op);
      op += len; pos += len;
      continue;
    }
    if (type === 3) throw damaged();
    let lit: Huffman, dist: Huffman;
    if (type === 1) ({ lit, dist } = fixed());
    else {
      const nlit = take(5) + 257, ndist = take(5) + 1, ncode = take(4) + 4;
      if (nlit > 286 || ndist > 30) throw damaged();
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) codeLengths[CODE_ORDER[i] as number] = take(3);
      const codes = huffman(codeLengths, 0, 19);
      const lengths = new Uint8Array(nlit + ndist);
      for (let i = 0; i < lengths.length;) {
        const s = symbol(codes);
        if (s < 16) { lengths[i++] = s; continue; }
        let value = 0, repeat: number;
        if (s === 16) { if (!i) throw damaged(); value = lengths[i - 1] as number; repeat = 3 + take(2); }
        else repeat = s === 17 ? 3 + take(3) : 11 + take(7);
        if (i + repeat > lengths.length) throw damaged();
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
      if (!lengths[256]) throw damaged();
      lit = huffman(lengths, 0, nlit);
      dist = huffman(lengths, nlit, nlit + ndist);
    }
    for (;;) {
      let s = symbol(lit);
      if (s < 256) { if (op >= size) throw tooBig(); out[op++] = s; continue; }
      if (s === 256) break;
      s -= 257;
      if (s >= 29) throw damaged();
      const len = (LEN_BASE[s] as number) + take(LEN_EXTRA[s] as number);
      const d = symbol(dist);
      if (d >= 30) throw damaged();
      const back = (DIST_BASE[d] as number) + take(DIST_EXTRA[d] as number);
      if (back > op) throw damaged();
      if (op + len > size) throw tooBig();
      for (let from = op - back, stop = op + len; op < stop;) out[op++] = out[from++] as number;
    }
  }
  if (op !== size) throw damaged();
  return out;
}

let packTables: { litCode: Uint16Array; litLen: Uint8Array; lenSym: Uint8Array; distSym: Uint8Array } | undefined;
function packing() {
  if (!packTables) {
    const reverse = (code: number, len: number) => { let r = 0; for (let b = 0; b < len; b++) { r = (r << 1) | (code & 1); code >>= 1; } return r; };
    const litCode = new Uint16Array(288), litLen = new Uint8Array(288);
    for (let s = 0; s < 288; s++) {
      const [code, len] = s < 144 ? [0x30 + s, 8] : s < 256 ? [0x190 + s - 144, 9] : s < 280 ? [s - 256, 7] : [0xc0 + s - 280, 8];
      litCode[s] = reverse(code, len); litLen[s] = len;
    }
    const lenSym = new Uint8Array(259);
    for (let s = 0; s < 29; s++) for (let l = LEN_BASE[s] as number; l < (s === 28 ? 259 : (LEN_BASE[s + 1] as number)); l++) lenSym[l] = s;
    lenSym[258] = 28;
    // Distances 1..256 by value; larger ones by their top bits (they come in steps of 128 or more).
    const distSym = new Uint8Array(512);
    for (let s = 0; s < 30; s++) {
      const stop = s === 29 ? 32769 : (DIST_BASE[s + 1] as number);
      for (let d = DIST_BASE[s] as number; d < stop && d <= 256; d++) distSym[d - 1] = s;
      for (let d = Math.max(257, DIST_BASE[s] as number); d < stop; d += 128) distSym[256 + ((d - 1) >> 7)] = s;
    }
    packTables = { litCode, litLen, lenSym, distSym };
  }
  return packTables;
}

/**
 * Pack bytes as raw DEFLATE: one pass, the nearest earlier match, the fixed code table. Lighter than a desktop zip
 * tool, and small enough to run in the worker. Returns null when the result would not be smaller than the input.
 */
export function deflate(src: Uint8Array): Uint8Array | null {
  const n = src.length;
  if (n < 16) return null;
  const { litCode, litLen, lenSym, distSym } = packing();
  const out = new Uint8Array(n + (n >> 3) + 16);
  const head = new Int32Array(1 << 15).fill(-1);
  let op = 0, buf = 0, cnt = 0;
  const put = (value: number, bits: number) => {
    buf |= value << cnt; cnt += bits;
    while (cnt >= 8) { out[op++] = buf & 255; buf >>>= 8; cnt -= 8; }
  };
  put(1, 1); put(1, 2);
  let i = 0;
  for (const stop = n - 2; i < n;) {
    let len = 0, back = 0;
    if (i < stop) {
      const hash = (((src[i] as number) << 10) ^ ((src[i + 1] as number) << 5) ^ (src[i + 2] as number)) & 0x7fff;
      const at = head[hash] as number;
      head[hash] = i;
      if (at >= 0 && i - at <= 32768 && src[at] === src[i] && src[at + 1] === src[i + 1] && src[at + 2] === src[i + 2]) {
        const most = Math.min(258, n - i);
        len = 3;
        while (len < most && src[at + len] === src[i + len]) len++;
        back = i - at;
      }
    }
    if (!len) { const s = src[i++] as number; put(litCode[s] as number, litLen[s] as number); continue; }
    const ls = lenSym[len] as number;
    put(litCode[257 + ls] as number, litLen[257 + ls] as number);
    if (LEN_EXTRA[ls]) put(len - (LEN_BASE[ls] as number), LEN_EXTRA[ls] as number);
    const ds = back <= 256 ? (distSym[back - 1] as number) : (distSym[256 + ((back - 1) >> 7)] as number);
    // Distance codes are 5 plain bits, most significant first.
    put(((ds & 1) << 4) | ((ds & 2) << 2) | (ds & 4) | ((ds & 8) >> 2) | ((ds & 16) >> 4), 5);
    if (DIST_EXTRA[ds]) put(back - (DIST_BASE[ds] as number), DIST_EXTRA[ds] as number);
    i += len;
  }
  put(litCode[256] as number, litLen[256] as number);
  if (cnt) put(0, 8 - cnt);
  // A copy of just the packed bytes, so the larger working buffer is let go.
  return op < n ? out.slice(0, op) : null;
}

// ---- writing a zip ----

/** DOS date and time (what a zip stores), read from the clock as UTC. Zips cannot say anything before 1980. */
function dosStamp(ms: number | null | undefined): [time: number, date: number] {
  const d = new Date(typeof ms === "number" && Number.isFinite(ms) ? ms : Date.now());
  const year = d.getUTCFullYear();
  if (!(year >= 1980 && year <= 2107)) return [0, (1 << 5) | 1];
  return [(d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()];
}

/** Builds a zip one item at a time. `size` is what `finish()` would return now, so the caller can stop at its cap. */
export class ZipWriter {
  private parts: Uint8Array[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  private centralSize = 0;
  get size() { return this.offset + this.centralSize + 22; }
  get count() { return this.central.length; }

  /** `data` null adds a folder (the name gets its trailing slash here). */
  add(path: string, data: Uint8Array | null, mtime?: number | null) {
    const name = encoder.encode(data ? path : `${path.replace(/\/+$/, "")}/`);
    if (name.length > 0xffff) throw refuse(`“${shown(path)}” has a name too long to put in a zip. Nothing was compressed.`);
    const packed = data ? deflate(data) : null;
    const body = packed ?? data ?? new Uint8Array(0);
    const method = packed ? 8 : 0, crc = data ? crc32(data) : 0, size = data?.length ?? 0;
    const [time, date] = dosStamp(mtime);
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, method, true);
    lv.setUint16(10, time, true); lv.setUint16(12, date, true); lv.setUint32(14, crc, true); lv.setUint32(18, body.length, true);
    lv.setUint32(22, size, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length), cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true);
    cv.setUint16(12, time, true); cv.setUint16(14, date, true); cv.setUint32(16, crc, true); cv.setUint32(20, body.length, true);
    cv.setUint32(24, size, true); cv.setUint16(28, name.length, true); cv.setUint32(38, data ? 0 : 0x10, true); cv.setUint32(42, this.offset, true);
    entry.set(name, 46);
    this.parts.push(local, body);
    this.central.push(entry);
    this.offset += local.length + body.length;
    this.centralSize += entry.length;
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.size);
    let o = 0;
    for (const part of this.parts) { out.set(part, o); o += part.length; }
    for (const entry of this.central) { out.set(entry, o); o += entry.length; }
    const ev = new DataView(out.buffer, o);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, this.central.length, true); ev.setUint16(10, this.central.length, true);
    ev.setUint32(12, this.centralSize, true); ev.setUint32(16, this.offset, true);
    this.parts = []; this.central = [];
    return out;
  }
}

// ---- reading a zip ----

/** One item of a zip, already checked: `path` is relative, has no "..", no leading slash and no backslash. */
export type ZipItem = { path: string; dir: boolean; size: number; packedSize: number; method: number; crc: number; local: number };

/** Bytes → the name they spell, or null when they are not strict UTF-8. */
function strictName(raw: Uint8Array): string | null {
  const name = decoder.decode(raw);
  const back = encoder.encode(name);
  if (back.length !== raw.length) return null;
  for (let i = 0; i < raw.length; i++) if (back[i] !== raw[i]) return null;
  return name;
}

/**
 * Where an item of a zip may be written, relative to the new folder. Refuses a name that could land anywhere else:
 * an absolute path, a drive letter, a ".." step, a backslash (a path separator on Windows) or a NUL.
 */
export function zipItemPath(name: string): { path: string; dir: boolean } {
  const outside = () => refuse(`This zip holds “${shown(name)}”, which would be written outside the new folder. ${NOTHING}`);
  if (!name || name.includes("\0")) throw damaged();
  if (name.startsWith("/") || name.includes("\\") || /^[a-z]:/i.test(name)) throw outside();
  const parts: string[] = [];
  for (const part of name.split("/")) {
    if (part === "..") throw outside();
    if (!part || part === ".") continue;
    if (part.length > 255) throw refuse(`This zip holds a name that is too long (“${shown(part)}”). ${NOTHING}`);
    parts.push(part);
  }
  if (!parts.length) throw outside();
  if (parts.length > MAX_ZIP_DEPTH) throw refuse(`This zip nests folders more than ${MAX_ZIP_DEPTH} deep, the most Files can extract. ${NOTHING}`);
  return { path: parts.join("/"), dir: name.endsWith("/") };
}

/**
 * The checked list of what a zip holds. Throws, in plain words, on anything Files will not extract: a zip that is
 * damaged, too large, password-protected or split, more than MAX_ZIP_ITEMS items, a file over MAX_ZIP_FILE_BYTES, a
 * total over MAX_UNZIP_TOTAL_BYTES, a path that leaves the folder, a link or device, or two items with one name.
 * Only the list at the end of the zip is read here: no item is unpacked.
 */
export function readZip(bytes: Uint8Array): ZipItem[] {
  if (bytes.length > MAX_ZIP_BYTES) throw refuse(`This zip is larger than ${formatBytes(MAX_ZIP_BYTES)}, the most Files can extract. ${NOTHING}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, true), u32 = (o: number) => view.getUint32(o, true);
  let end = bytes.length - 22;
  for (const first = Math.max(0, end - 0xffff); end >= first && u32(end) !== 0x06054b50; end--);
  if (end < 0 || u32(end) !== 0x06054b50) throw refuse(`This is not a zip file Files can read. ${NOTHING}`);
  const tooMany = () => refuse(`This zip holds more than ${MAX_ZIP_ITEMS} items, the most Files can extract at once. ${NOTHING}`);
  const count = u16(end + 10), dirSize = u32(end + 12), dirStart = u32(end + 16);
  // 0xFFFF and 0xFFFFFFFF mean "see the Zip64 record": a zip with more than 65,534 items or 4 GB inside.
  if (count === 0xffff || (end >= 20 && u32(end - 20) === 0x07064b50)) throw tooMany();
  if (dirSize === 0xffffffff || dirStart === 0xffffffff) throw refuse(`This zip is too large for Files to extract. ${NOTHING}`);
  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== count) throw refuse(`This zip is one part of a split archive, which Files cannot extract. ${NOTHING}`);
  if (count > MAX_ZIP_ITEMS) throw tooMany();
  if (dirStart + dirSize > end) throw damaged();

  const items: ZipItem[] = [];
  const seen = new Map<string, boolean>();
  let total = 0, cursor = dirStart;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) throw damaged();
    const flags = u16(cursor + 8), method = u16(cursor + 10), crc = u32(cursor + 16);
    const packedSize = u32(cursor + 20), size = u32(cursor + 24), nameLength = u16(cursor + 28);
    const madeBy = u16(cursor + 4) >> 8, attrs = u32(cursor + 38), local = u32(cursor + 42);
    const next = cursor + 46 + nameLength + u16(cursor + 30) + u16(cursor + 32);
    if (next > end) throw damaged();
    const name = strictName(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor = next;
    if (name === null) throw refuse(`This zip holds a name Files cannot read as text. ${NOTHING}`);
    if (flags & 0x41) throw refuse(`This zip is protected with a password, which Files cannot open. ${NOTHING}`);
    const named = zipItemPath(name), path = named.path;
    // Unix zips keep the file type in the top bits of the attributes: only plain files and folders are extracted.
    const kind = madeBy === 3 ? (attrs >>> 28) & 0xf : 0;
    if (kind === 0xa) throw refuse(`This zip holds a link (“${shown(name)}”), which Files does not extract. ${NOTHING}`);
    if (kind !== 0 && kind !== 0x8 && kind !== 0x4) throw refuse(`This zip holds “${shown(name)}”, which is not a file or a folder. ${NOTHING}`);
    const dir = named.dir || kind === 0x4;
    if (packedSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw refuse(`This zip is too large for Files to extract. ${NOTHING}`);
    if (!dir) {
      if (method !== 0 && method !== 8) throw refuse(`This zip uses a kind of compression Files cannot read. ${NOTHING}`);
      if (size > MAX_ZIP_FILE_BYTES) throw refuse(`“${shown(path)}” in this zip is larger than ${formatBytes(MAX_ZIP_FILE_BYTES)}, the most Files can extract. ${NOTHING}`);
      total += size;
      if (total > MAX_UNZIP_TOTAL_BYTES) throw refuse(`This zip unpacks to more than ${formatBytes(MAX_UNZIP_TOTAL_BYTES)}, the most Files can extract at once. ${NOTHING}`);
      if ((method === 0 && packedSize !== size) || local + 30 > dirStart || packedSize > dirStart) throw damaged();
    } else if (size) throw damaged();
    // Names that differ only by case are one name on the default macOS and Windows disks.
    const key = path.toLowerCase(), was = seen.get(key);
    if (was !== undefined && !(was && dir)) throw refuse(`This zip holds two items named “${shown(path)}”. ${NOTHING}`);
    seen.set(key, dir);
    if (was === undefined) items.push({ path, dir, size, packedSize, method, crc, local });
  }
  // A file cannot also be a folder that other items sit in.
  for (const item of items) {
    for (let cut = item.path.lastIndexOf("/"); cut > 0; cut = item.path.lastIndexOf("/", cut - 1)) {
      if (seen.get(item.path.slice(0, cut).toLowerCase()) === false) throw refuse(`This zip holds two items named “${shown(item.path.slice(0, cut))}”. ${NOTHING}`);
    }
  }
  return items;
}

/** The bytes of one file from `readZip`, unpacked and checked against the zip's own checksum. */
export function unzipItem(bytes: Uint8Array, item: ZipItem): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (item.local + 30 > bytes.length || view.getUint32(item.local, true) !== 0x04034b50) throw damaged();
  const start = item.local + 30 + view.getUint16(item.local + 26, true) + view.getUint16(item.local + 28, true);
  const stop = start + item.packedSize;
  if (stop > bytes.length) throw damaged();
  // A copy, not a view: the zip's own bytes can then be let go while this file is written.
  const data = item.method === 0 ? bytes.slice(start, stop) : inflate(bytes, start, stop, item.size);
  if (crc32(data) !== item.crc) throw damaged();
  return data;
}
