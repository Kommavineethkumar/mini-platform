// Pictures ready to send (Labs): a picture file taken apart into its blocks, the ones that make the picture and the ones that only
// talk about it. Leaving the second kind out gives the same picture, dot for dot. Pure, and careful: the bytes may be anything,
// so a file that is not put together as its kind should be is given back as undefined and nothing is guessed.

export type Kind = "jpeg" | "png" | "webp" | "heic" | "avif" | "bmp";
/** What a block that is left out holds. `after` is whatever follows the end of the picture. */
export type Talk = "exif" | "xmp" | "text" | "small" | "after" | "other";
export interface Block { from: number; to: number; talk?: Talk; /** Written instead of the block: the same one without the part that talks. */ instead?: Uint8Array }
export interface Taken { kind: Kind; blocks: Block[]; w?: number; h?: number; /** More than one frame: drawing it again would stop it. */ moving?: true }

/** More blocks than this is not a picture anybody made. */
const MAX_BLOCKS = 100_000;
const ascii = (b: Uint8Array, from: number, length: number) => String.fromCharCode(...b.subarray(from, from + length));
const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number) => u16(b, at) * 65536 + u16(b, at + 2);
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number) => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number) => u16le(b, at) + u16le(b, at + 2) * 65536;

/** What the first bytes say it is. Never the name, which can say anything. */
export function kindOf(b: Uint8Array): Kind | undefined {
  if (u16(b, 0) === 0xffd8 && b[2] === 0xff) return "jpeg";
  if (u32(b, 0) === 0x89504e47 && u32(b, 4) === 0x0d0a1a0a) return "png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (ascii(b, 4, 4) === "ftyp") return /^(avif|avis)/.test(ascii(b, 8, 4)) ? "avif" : /^(hei|hev|mif1|msf1)/.test(ascii(b, 8, 4)) ? "heic" : undefined;
  if (ascii(b, 0, 2) === "BM" && b.length > 54) return "bmp";
  return undefined;
}

export function takeApart(b: Uint8Array): Taken | undefined {
  const kind = kindOf(b);
  return kind === "jpeg" ? jpeg(b) : kind === "png" ? png(b) : kind === "webp" ? webp(b) : undefined;
}

export const XMP = "http://ns.adobe.com/xap/1.0/\0";
const segment = (marker: number, data: Uint8Array) => { const out = new Uint8Array(data.length + 4); out.set([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]); out.set(data, 4); return out; };

function jpeg(b: Uint8Array): Taken | undefined {
  const blocks: Block[] = [{ from: 0, to: 2 }], size = b.length;
  let w: number | undefined, h: number | undefined, drawn = false;
  for (let at = 2; at < size;) {
    if (blocks.length > MAX_BLOCKS || b[at] !== 0xff) return undefined;
    // Any number of FF may stand before a marker. They say nothing and are left out.
    while (b[at + 1] === 0xff) at++;
    const marker = b[at + 1];
    if (marker === undefined || marker === 0) return undefined;
    if (marker === 0xd9) {
      if (!drawn || !w || !h) return undefined;
      blocks.push({ from: at, to: at + 2 });
      if (at + 2 < size) blocks.push({ from: at + 2, to: size, talk: "after" });
      return { kind: "jpeg", blocks, w, h };
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) return undefined;
    const length = u16(b, at + 2), data = at + 4;
    let to = at + 2 + length;
    if (length < 2 || to > size) return undefined;
    if (marker === 0xda) {
      drawn = true;
      // The drawing itself runs to the next real marker: FF 00 and FF D0 to D7 belong to it.
      for (;;) {
        const next = b.indexOf(0xff, to), after = b[next + 1];
        if (next < 0 || after === undefined) { to = size; break; }
        if (after === 0xff) { to = next + 1; continue; }
        if (after === 0 || (after >= 0xd0 && after <= 0xd7)) { to = next + 2; continue; }
        to = next; break;
      }
      blocks.push({ from: at, to });
    } else if (marker >= 0xc0 && marker <= 0xdf) {
      if (marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) { h = u16(b, data + 1); w = u16(b, data + 3); }
      blocks.push({ from: at, to });
    } else blocks.push(jpegTalk(b, at, marker, data, to));
    at = to;
  }
  // The file was cut off. What is there still draws.
  return drawn && w && h ? { kind: "jpeg", blocks, w, h } : undefined;
}

function jpegTalk(b: Uint8Array, from: number, marker: number, data: number, to: number): Block {
  const says = (name: string) => to - data >= name.length && ascii(b, data, name.length) === name;
  if (marker === 0xe0 && says("JFIF\0") && to - data >= 14) {
    if (to - data === 14 && b[data + 12] === 0 && b[data + 13] === 0) return { from, to };
    const plain = b.slice(data, data + 14);
    plain.set([0, 0], 12);
    return { from, to, talk: "small", instead: segment(marker, plain) };
  }
  if (marker === 0xe2 && says("ICC_PROFILE\0")) return { from, to };
  // How the colours are written. Without it some pictures come out in wrong colours.
  if (marker === 0xee && says("Adobe") && to - data >= 12) return to - data === 12 ? { from, to } : { from, to, talk: "other", instead: segment(marker, b.slice(data, data + 12)) };
  return { from, to, talk: marker === 0xe1 && says("Exif\0") ? "exif" : marker === 0xe1 && says("http://ns.adobe.com/") ? "xmp" : marker === 0xfe || marker === 0xed ? "text" : marker === 0xe0 ? "small" : "other" };
}

/** The parts of a PNG that change how it looks. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "cLLI", "bKGD", "pHYs", "acTL", "fcTL", "fdAT"]);
function png(b: Uint8Array): Taken | undefined {
  const blocks: Block[] = [{ from: 0, to: 8 }], size = b.length, w = u32(b, 16), h = u32(b, 20);
  if (ascii(b, 12, 4) !== "IHDR" || !w || !h) return undefined;
  let moving = false, drawn = false;
  for (let at = 8; at + 12 <= size;) {
    const type = ascii(b, at + 4, 4), to = at + 12 + u32(b, at);
    if (blocks.length > MAX_BLOCKS || to > size || !/^[A-Za-z]{4}$/.test(type)) return undefined;
    if (type === "acTL") moving = true;
    if (type === "IDAT") drawn = true;
    blocks.push(PNG_KEEP.has(type) ? { from: at, to } : { from: at, to, talk: type === "eXIf" ? "exif" : type === "iTXt" && ascii(b, at + 8, 17) === "XML:com.adobe.xmp" ? "xmp" : /^(tEXt|zTXt|iTXt)$/.test(type) ? "text" : "other" });
    if (type === "IEND") {
      if (to < size) blocks.push({ from: to, to: size, talk: "after" });
      return drawn ? { kind: "png", blocks, w, h, ...(moving ? { moving } : {}) } : undefined;
    }
    at = to;
  }
  return undefined;
}

const WEBP_KEEP = new Set(["VP8 ", "VP8L", "ALPH", "ANIM", "ANMF", "ICCP"]);
/** The bits of a WebP's first block that promise EXIF and XMP further on. */
const PROMISES = 0x0c;
function webp(b: Uint8Array): Taken | undefined {
  const blocks: Block[] = [], end = 8 + u32le(b, 4), size = b.length;
  if (end > size + 1) return undefined;
  let w: number | undefined, h: number | undefined, moving = false, drawn = false;
  for (let at = 12; at + 8 <= Math.min(end, size);) {
    const type = ascii(b, at, 4), length = u32le(b, at + 4), data = at + 8, to = Math.min(size, data + length + (length & 1));
    if (blocks.length > MAX_BLOCKS || data + length > size) return undefined;
    if (type === "VP8X" && length >= 10) {
      w = u24le(b, data + 4) + 1; h = u24le(b, data + 7) + 1;
      const plain = b.slice(at, to);
      plain[8] = (plain[8] ?? 0) & ~PROMISES;
      // The promise alone is no talk: what it promises is counted where it stands.
      blocks.push((b[data] ?? 0) & PROMISES ? { from: at, to, instead: plain } : { from: at, to });
    } else {
      if (type === "VP8 " && !w && u24le(b, data + 3) === 0x2a019d) { w = u16le(b, data + 6) & 0x3fff; h = u16le(b, data + 8) & 0x3fff; }
      if (type === "VP8L" && !w && b[data] === 0x2f) { const bits = u32le(b, data + 1); w = (bits & 0x3fff) + 1; h = ((bits >>> 14) & 0x3fff) + 1; }
      if (type === "ANMF") moving = true;
      if (type === "VP8 " || type === "VP8L" || type === "ANMF") drawn = true;
      blocks.push(WEBP_KEEP.has(type) ? { from: at, to } : { from: at, to, talk: type === "EXIF" ? "exif" : type === "XMP " ? "xmp" : "other" });
    }
    at = to;
  }
  if (!drawn || !w || !h) return undefined;
  if (end < size) blocks.push({ from: end, to: size, talk: "after" });
  return { kind: "webp", blocks, w, h, ...(moving ? { moving } : {}) };
}

export function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const riff = (parts: readonly Uint8Array[]) => { const body = join(parts), head = new Uint8Array(12); head.set([0x52, 0x49, 0x46, 0x46], 0); new DataView(head.buffer).setUint32(4, body.length + 4, true); head.set([0x57, 0x45, 0x42, 0x50], 8); return join([head, body]); };

/** Whether anything in it talks about the picture. */
export const talks = (taken: Taken): boolean => taken.blocks.some((block) => block.talk);

/** The same picture with only the blocks that make it. */
export function strip(b: Uint8Array, taken: Taken): Uint8Array<ArrayBuffer> {
  const parts = taken.blocks.flatMap((block) => block.instead ? [block.instead] : block.talk ? [] : [b.subarray(block.from, block.to)]);
  return taken.kind === "webp" ? riff(parts) : join(parts);
}

/** How the talk that must not be in a copy begins, wherever it stands. */
const TELLTALES = ["Exif\0\0", "http://ns.adobe.com/", "<x:xmpmeta", "<?xpacket", "Photoshop 3.0", "ftypmp4", "ftypqt", "GPSLatitude"];
function holds(b: Uint8Array, words: string): boolean {
  const want = [...words].map((c) => c.charCodeAt(0)), first = want[0] ?? 0;
  for (let at = b.indexOf(first); at >= 0; at = b.indexOf(first, at + 1)) if (want.every((code, i) => b[at + i] === code)) return true;
  return false;
}

/**
 * Whether a finished copy says nothing about where it comes from: taken apart again there is nothing to leave out, and none of the
 * usual beginnings stands anywhere in its bytes. `date` is the one block the person asked to keep.
 */
export function saysNothing(copy: Uint8Array, date?: Uint8Array): boolean {
  const taken = takeApart(copy);
  if (!taken) return false;
  const rest = date ? withoutDate(copy, taken, date) : copy;
  if (!rest) return false;
  const again = takeApart(rest);
  return !!again && !talks(again) && !TELLTALES.some((words) => holds(rest, words));
}
function withoutDate(copy: Uint8Array, taken: Taken, date: Uint8Array): Uint8Array | undefined {
  const said = taken.blocks.filter((block) => block.talk), [one] = said;
  const lead = taken.kind === "jpeg" ? 10 : 8, tail = taken.kind === "png" ? 4 : 0;
  if (said.length !== 1 || one?.talk !== "exif" || one.to - one.from !== lead + date.length + tail || !date.every((byte, i) => copy[one.from + lead + i] === byte)) return undefined;
  return strip(copy, taken);
}

/** An EXIF block that says when, and nothing else. `at` is written as cameras do: "2026:05:03 17:42:10". */
export function dateBlock(at: string): Uint8Array {
  const out = new Uint8Array(64), view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0, 8]);
  const entry = (from: number, tag: number, type: number, count: number, value: number) => { view.setUint16(from, 1, true); view.setUint16(from + 2, tag, true); view.setUint16(from + 4, type, true); view.setUint32(from + 6, count, true); view.setUint32(from + 10, value, true); };
  entry(8, 0x8769, 4, 1, 26);
  entry(26, 0x9003, 2, 20, 44);
  out.set(new TextEncoder().encode(at.slice(0, 19)), 44);
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const byte of b) c = (crcTable[(c ^ byte) & 255] ?? 0) ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Puts the date block into a copy that says nothing yet, where its kind keeps it. */
export function withDate(copy: Uint8Array, date: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const taken = takeApart(copy);
  if (!taken) return undefined;
  const parts = taken.blocks.map((block) => copy.subarray(block.from, block.to));
  if (taken.kind === "jpeg") {
    const jfif = u16(copy, 2) === 0xffe0 ? 2 : 1;
    return join([...parts.slice(0, jfif), segment(0xe1, join([new TextEncoder().encode("Exif\0\0"), date])), ...parts.slice(jfif)]);
  }
  if (taken.kind === "png") {
    const body = join([new TextEncoder().encode("eXIf"), date]), chunk = new Uint8Array(body.length + 8), view = new DataView(chunk.buffer);
    view.setUint32(0, date.length); chunk.set(body, 4); view.setUint32(chunk.length - 4, crc(body));
    return join([...parts.slice(0, 2), chunk, ...parts.slice(2)]);
  }
  const { w = 1, h = 1 } = taken, block = join([new TextEncoder().encode("EXIF"), new Uint8Array([date.length, 0, 0, 0]), date]);
  const first = parts[0];
  if (first && ascii(first, 0, 4) === "VP8X") { const head = first.slice(); head[8] = (head[8] ?? 0) | 0x08; return riff([head, ...parts.slice(1), block]); }
  const head = new Uint8Array(18), clear = first && ascii(first, 0, 4) === "VP8L" && ((first[12] ?? 0) & 0x10) !== 0;
  head.set(new TextEncoder().encode("VP8X")); head[4] = 10; head[8] = 0x08 | (clear ? 0x10 : 0);
  head.set([(w - 1) & 255, ((w - 1) >> 8) & 255, (w - 1) >> 16, (h - 1) & 255, ((h - 1) >> 8) & 255, (h - 1) >> 16], 12);
  return riff([head, ...parts, block]);
}
