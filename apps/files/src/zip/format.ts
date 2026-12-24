// Look inside a zip (Labs): the zip format, read as if whoever made it meant harm. Only the end of the file and its list of
// contents are read first; one file's bytes are read when they are wanted, and every size and checksum is checked while they
// come, never taken from the list. Pure but for the source it is handed. (Small readers of the same format, for other jobs:
// apps/agent/src/ui/officeText.ts and ui/shell/src/pages/settings/packageRead.ts.)

export interface Source {
  size: number;
  /** Fewer bytes than asked for only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface Entry {
  /** The name as the zip has it: never a path to use (paths.ts makes that). */
  raw: string;
  folder: boolean;
  /** What the zip says it holds, unpacked and packed. */
  size: number;
  packed: number;
  crc: number;
  method: number;
  /** Where its part begins in the file. */
  offset: number;
  mtime?: number;
  /** A link, a device or anything else that is neither a file nor a folder. */
  special: boolean;
  locked: boolean;
}

export interface Zip { entries: Entry[]; /** Where the list of contents begins: no file's bytes may reach it. */ listAt: number }

export const ZIP_LIMITS = {
  /** Files and folders in one zip, and the bytes of the list that names them. */
  entries: 50_000, list: 32 * 1024 * 1024,
  /** What one file, and one unpacking, may come to. */
  file: 1024 * 1024 * 1024, total: 2 * 1024 * 1024 * 1024,
  /** Past `floor` bytes a file may not be more than `ratio` times its packed size. */
  floor: 50 * 1024 * 1024, ratio: 200,
};

/** Why a zip, or one file in it, cannot be read, in words for the person. */
export class ZipProblem extends Error {}
export const PROBLEMS = {
  empty: "This file is empty.",
  cut: "The end of this zip is missing. It may have been cut off on its way here, so get it again from where it came from.",
  damaged: "This zip is damaged, so what is in it can't be listed.",
  split: "This is one part of a zip that was split over several files. Files can't put them together.",
  many: `This zip holds more than ${ZIP_LIMITS.entries.toLocaleString("en-US")} files, the most Files can show.`,
  overlap: "Parts of this zip overlap, which an ordinary zip never does. Files leaves it closed.",
  window: "This version of Mini's window can't unpack zips.",
  lying: "It holds more than the zip says it does, so Files stopped.",
  swells: "It would grow far more than ordinary files do, so Files leaves it packed.",
  broken: "It is damaged inside the zip.",
  locked: "It needs a password, which Mini can't open yet.",
  method: "It is packed in a way Mini can't open.",
};
const no = (words: string) => new ZipProblem(words);

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
/** The checksum a zip keeps of each file. Hand the last answer back to go on with the next piece. */
export function crc32(bytes: Uint8Array, before = 0): number {
  let c = ~before;
  for (let i = 0; i < bytes.length; i++) c = (TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

/** What older zip programs wrote for the letters past the plain ones. */
const CP437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";
const oldText = (bytes: Uint8Array) => Array.from(bytes, (b) => b < 128 ? String.fromCharCode(b) : CP437[b - 128]).join("");
const newText = (bytes: Uint8Array): string | undefined => { try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return undefined; } };

/** Many programs write UTF-8 without saying so, and words in the old letters are almost never valid UTF-8 by chance. */
function nameOf(bytes: Uint8Array, unicode: Uint8Array | undefined): string {
  return (unicode && newText(unicode)) ?? newText(bytes) ?? oldText(bytes);
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const big = (v: DataView, at: number): number => {
  const n = v.getBigUint64(at, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw no(PROBLEMS.damaged);
  return Number(n);
};

/** Zip keeps local time in steps of two seconds, from 1980, whose first moment programs write when they know no date. */
export function dosTime(date: number, time: number): number | undefined {
  const month = (date >> 5) & 15, day = date & 31;
  if (!month || month > 12 || !day || (date === 0x21 && time === 0)) return undefined;
  const at = new Date(1980 + (date >> 9), month - 1, day, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
  return Number.isFinite(at) ? at : undefined;
}

interface Extra { unicode?: Uint8Array; mtime?: number; wide?: DataView }
function extras(bytes: Uint8Array, name: Uint8Array): Extra {
  const out: Extra = {}, v = view(bytes);
  for (let at = 0; at + 4 <= bytes.length;) {
    const id = v.getUint16(at, true), length = v.getUint16(at + 2, true), from = at + 4;
    if (from + length > bytes.length) break;
    if (id === 1) out.wide = view(bytes.subarray(from, from + length));
    // The name again in UTF-8, good only for the name it was written beside.
    else if (id === 0x7075 && length > 5 && bytes[from] === 1 && v.getUint32(from + 1, true) === crc32(name)) out.unicode = bytes.subarray(from + 5, from + length);
    else if (id === 0x5455 && length >= 5 && (bytes[from] as number) & 1) out.mtime = v.getInt32(from + 1, true) * 1000;
    else if (id === 0x000a && length >= 32 && v.getUint16(from + 4, true) === 1) out.mtime ??= Number(v.getBigUint64(from + 8, true) / 10_000n) - 11_644_473_600_000;
    at = from + length;
  }
  return out;
}

const LIST = 0x02014b50, END = 0x06054b50, LOCAL = 0x04034b50, FULL16 = 0xffff, FULL32 = 0xffffffff;

/** Reads `length` bytes in as many turns as the source needs. Throws when the file ends first. */
async function all(src: Source, offset: number, length: number): Promise<Uint8Array> {
  if (offset < 0 || offset + length > src.size) throw no(PROBLEMS.damaged);
  const first = await src.read(offset, length);
  if (first.length === length) return first;
  const out = new Uint8Array(length);
  let at = first.length;
  out.set(first);
  while (at < length) {
    const piece = await src.read(offset + at, length - at);
    if (!piece.length) throw no(PROBLEMS.damaged);
    out.set(piece.subarray(0, length - at), at);
    at += piece.length;
  }
  return out;
}

/** Where the list of contents is: [begins, bytes, entries, how far everything is moved by bytes put in front of the zip]. */
async function findList(src: Source): Promise<[at: number, length: number, count: number, moved: number]> {
  const from = Math.max(0, src.size - (22 + FULL16 + 76)), tail = await all(src, from, src.size - from), v = view(tail);
  const ends: number[] = [];
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail[at] !== 0x50 || v.getUint32(at, true) !== END) continue;
    const rest = at + 22 + v.getUint16(at + 20, true);
    // One that ends just where the file does comes first; a file with bytes after its end is still read.
    if (rest === tail.length) ends.unshift(at); else if (rest < tail.length) ends.push(at);
    if (ends.length > 64) break;
  }
  for (const at of ends) {
    let disk = v.getUint16(at + 4, true), count = v.getUint16(at + 10, true), length = v.getUint32(at + 12, true), offset = v.getUint32(at + 16, true), end = from + at;
    if (at >= 20 && v.getUint32(at - 20, true) === 0x07064b50) {
      const said = big(v, at - 12);
      for (const place of [said, end - 20 - 56]) {
        if (place < 0 || place + 56 > src.size) continue;
        const wide = view(await all(src, place, 56));
        if (wide.getUint32(0, true) !== 0x06064b50) continue;
        disk = wide.getUint32(16, true); count = big(wide, 32); length = big(wide, 40); offset = big(wide, 48); end = place;
        break;
      }
    }
    if (disk !== 0 && disk !== FULL16) throw no(PROBLEMS.split);
    const begins = end - length, moved = begins - offset;
    if (count === 0 && length === 0) return [end, 0, 0, 0];
    if (begins < 0 || moved < 0 || length < 46) continue;
    if (view(await all(src, begins, 4)).getUint32(0, true) === LIST) return [begins, length, count, moved];
  }
  throw no(ends.length ? PROBLEMS.damaged : PROBLEMS.cut);
}

/** The list of what the zip holds. No file's bytes are read. */
export async function readZip(src: Source): Promise<Zip> {
  if (!src.size) throw no(PROBLEMS.empty);
  if (src.size < 22) throw no(PROBLEMS.cut);
  const [listAt, length, count, moved] = await findList(src);
  if (count > ZIP_LIMITS.entries || length > ZIP_LIMITS.list) throw no(PROBLEMS.many);
  const list = await all(src, listAt, length), v = view(list), entries: Entry[] = [];
  const parts: [from: number, to: number][] = [];
  let at = 0;
  while (at + 46 <= length && v.getUint32(at, true) === LIST) {
    if (entries.length >= ZIP_LIMITS.entries) throw no(PROBLEMS.many);
    const nameLength = v.getUint16(at + 28, true), extraLength = v.getUint16(at + 30, true), next = at + 46 + nameLength + extraLength + v.getUint16(at + 32, true);
    if (next > length) throw no(PROBLEMS.damaged);
    const name = list.subarray(at + 46, at + 46 + nameLength), extra = extras(list.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength), name);
    let packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true), offset = v.getUint32(at + 42, true);
    // Sizes too long for their place are in the extra part, in this order, and only the ones that are.
    let wide = 0;
    const longer = () => { if (!extra.wide || wide + 8 > extra.wide.byteLength) throw no(PROBLEMS.damaged); wide += 8; return big(extra.wide, wide - 8); };
    if (size === FULL32) size = longer();
    if (packed === FULL32) packed = longer();
    if (offset === FULL32) offset = longer();
    const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), maker = v.getUint8(at + 5), marks = v.getUint32(at + 38, true);
    const raw = nameOf(name, extra.unicode);
    // Made on Linux, a Mac or alike: what kind of thing it is.
    const type = maker === 3 || maker === 19 ? (marks >>> 28) & 15 : 0;
    entries.push({
      raw, size, packed, method, offset: offset + moved, crc: v.getUint32(at + 16, true),
      folder: type === 4 || (type === 0 && (/[\\/]$/.test(raw) || (maker !== 3 && size === 0 && packed === 0 && (marks & 0x10) !== 0))),
      special: type !== 0 && type !== 4 && type !== 8,
      locked: (flags & 0x41) !== 0 || method === 99,
      mtime: extra.mtime ?? dosTime(v.getUint16(at + 14, true), v.getUint16(at + 12, true)),
    });
    parts.push([offset + moved, offset + moved + 30 + nameLength + packed]);
    at = next;
  }
  if (entries.length % 0x10000 !== count % 0x10000) throw no(PROBLEMS.damaged);
  parts.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < parts.length; i++) {
    const [, to] = parts[i] as [number, number];
    // The same bytes said to be many files: how a small zip is made to fill a disk.
    if (to > (parts[i + 1]?.[0] ?? listAt)) throw no(i + 1 < parts.length ? PROBLEMS.overlap : PROBLEMS.damaged);
  }
  return { entries, listAt };
}

/** Why this file cannot be unpacked, known before its bytes are read, or nothing. */
export function closedWhy(entry: Entry): string | undefined {
  if (entry.locked) return PROBLEMS.locked;
  if (entry.method !== 0 && entry.method !== 8) return PROBLEMS.method;
  if (entry.size > ZIP_LIMITS.floor && entry.size > entry.packed * ZIP_LIMITS.ratio) return PROBLEMS.swells;
  if (entry.size > ZIP_LIMITS.file) return "It is larger than 1 GB, the most Files can unpack.";
  return undefined;
}

export const canInflate = (): boolean => { try { return typeof DecompressionStream === "function" && !!new DecompressionStream("deflate-raw"); } catch { return false; } };

const READ = 1024 * 1024;
/** The packed bytes go in this much at a time, so little comes out before it is counted: at most about 16 MB. */
const SIP = 16 * 1024;

function inflated(src: Source, from: number, packed: number): ReadableStream<Uint8Array> {
  let done = 0, held = new Uint8Array(0);
  const input = new ReadableStream<BufferSource>({
    async pull(control) {
      if (!held.length) {
        if (done >= packed) { control.close(); return; }
        held = new Uint8Array(await all(src, from + done, Math.min(READ, packed - done)));
        done += held.length;
      }
      control.enqueue(held.slice(0, SIP));
      held = held.subarray(SIP);
    },
  });
  return input.pipeThrough(new DecompressionStream("deflate-raw"));
}

/** One file's bytes, piece by piece. The last step checks its size and checksum, so nothing counts as whole before this has ended by itself. */
export async function* contents(src: Source, zip: Zip, entry: Entry): AsyncGenerator<Uint8Array, void> {
  const closed = closedWhy(entry);
  if (closed) throw no(closed);
  if (entry.method === 8 && !canInflate()) throw no(PROBLEMS.window);
  const head = view(await all(src, entry.offset, 30).catch(() => { throw no(PROBLEMS.broken); }));
  const from = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  if (head.getUint32(0, true) !== LOCAL || from + entry.packed > zip.listAt || (entry.method === 0 && entry.packed !== entry.size)) throw no(PROBLEMS.broken);
  let count = 0, crc = 0;
  const check = (piece: Uint8Array) => {
    count += piece.length;
    // The limits were set on what the zip says (closedWhy), so holding it to that holds it to them.
    if (count > entry.size) throw no(PROBLEMS.lying);
    crc = crc32(piece, crc);
  };
  if (entry.method === 0) {
    for (let at = 0; at < entry.size;) {
      const piece = await all(src, from + at, Math.min(READ, entry.size - at));
      at += piece.length;
      check(piece);
      yield piece;
    }
  } else {
    const reader = inflated(src, from, entry.packed).getReader();
    try {
      for (;;) {
        const got = await reader.read().catch((e) => { throw e instanceof TypeError || e instanceof ZipProblem ? no(PROBLEMS.broken) : e; });
        if (got.done) break;
        check(got.value);
        yield got.value;
      }
    } finally { void reader.cancel().catch(() => {}); }
  }
  if (count !== entry.size || crc !== entry.crc) throw no(PROBLEMS.broken);
}

/** The whole of one small file. */
export async function wholeOf(src: Source, zip: Zip, entry: Entry, most: number): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.size > most) throw no("It is too large to show here.");
  const out = new Uint8Array(entry.size);
  let at = 0;
  for await (const piece of contents(src, zip, entry)) { out.set(piece, at); at += piece.length; }
  return out;
}

/** Many small files lie side by side: reading a longer stretch once saves a call for each. A few are held, for files read at the same time. */
export function readAhead(src: Source, stretch = 2 * 1024 * 1024, hold = 3): Source {
  let held: { at: number; to: number; bytes: Promise<Uint8Array> }[] = [];
  return {
    size: src.size,
    async read(offset, want) {
      if (want >= stretch) return src.read(offset, want);
      let part = held.find((one) => offset >= one.at && offset + want <= one.to);
      if (!part) {
        const to = Math.min(offset + stretch, src.size), bytes = src.read(offset, to - offset), next = { at: offset, to, bytes };
        part = next;
        held = [next, ...held].slice(0, hold);
        bytes.catch(() => { held = held.filter((one) => one !== next); });
      }
      return (await part.bytes).subarray(offset - part.at, offset - part.at + want);
    },
  };
}
