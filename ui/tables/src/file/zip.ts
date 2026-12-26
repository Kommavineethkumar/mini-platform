// A zip archive as a workbook uses one: read as hostile, and written back with every part that did not change as the very bytes
// it was. No zip64, no encryption, no archive in pieces: Excel writes none of these for files this size.

import { TableError } from "../types";
import { damaged } from "./limits";
import { decoding, unpacked } from "./plain";

const MAX_ENTRIES = 10_000;
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;

const packed = (): TableError => new TableError("damaged", "This file is packed in a way that can't be read here. Open it in Excel, save it again, then open that file.");
export const locked = (): TableError => new TableError("locked", "This file is protected with a password. Open it in Excel, take the password off, then open it here.");
const swollen = (): TableError => new TableError("too-big", "This file is too big to open here once it is unpacked.");

interface Entry { name: string; method: number; packed: number; size: number; /** Where its record is in the list at the end. */ record: number; local: number; data: number; /** Where the next part starts. */ next: number }

let crcs: Uint32Array | undefined;
export function crc32(bytes: Uint8Array, before = 0): number {
  if (!crcs) { crcs = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crcs[i] = c; } }
  let c = ~before;
  for (let i = 0; i < bytes.length; i++) c = crcs[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** A part written anew. */
export interface NewPart { data: Uint8Array; size: number; crc: number }

/** Pack text as it is made. Call `add` for each stretch in turn, then `done`. */
export class Packer {
  private readonly chunks: Uint8Array[] = [];
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly reading: Promise<void>;
  private readonly encoder = new TextEncoder();
  private size = 0;
  private crc = 0;
  constructor() {
    const stream = new CompressionStream("deflate-raw") as unknown as { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
    this.writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    this.reading = (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; this.chunks.push(value); } })();
    // Read below; until then a failure has someone to hear it.
    this.reading.catch(() => undefined);
  }
  async add(text: string): Promise<void> {
    if (!text) return;
    const bytes = this.encoder.encode(text);
    this.size += bytes.length; this.crc = crc32(bytes, this.crc);
    await this.writer.write(bytes);
  }
  async done(): Promise<NewPart> {
    await this.writer.close();
    await this.reading;
    return { data: join(this.chunks), size: this.size, crc: this.crc };
  }
}
export async function pack(text: string): Promise<NewPart> { const p = new Packer(); await p.add(text); return p.done(); }

function join(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/**
 * Packed bytes, handed over a little at a time. WebKit unpacks each piece it is given in one go and as one result, so a whole
 * part at once would hold the window, and a small part made to unpack to gigabytes would do so before anyone could count.
 * Nothing packs tighter than about 1,000 to 1, so a piece never becomes more than 32 MB.
 */
const PIECE_IN = 1 << 15, PIECE_OUT = 1 << 17;
function inPieces(data: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(to) {
      if (at >= data.length) { to.close(); return; }
      to.enqueue(data.slice(at, at + PIECE_IN));
      at += PIECE_IN;
    },
  });
}

export class Zip {
  private readonly view: DataView;
  private readonly entries = new Map<string, Entry>();
  private central = 0;
  private end = 0;

  /** Reads the list of parts and checks that each lies where it says, without unpacking anything. */
  constructor(readonly bytes: Uint8Array) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.view = v;
    let end = -1;
    for (let i = bytes.length - 22, stop = Math.max(0, i - 0xffff); i >= stop; i--) if (v.getUint32(i, true) === END && i + 22 + v.getUint16(i + 20, true) <= bytes.length) { end = i; break; }
    if (end < 0) throw damaged();
    const count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), at = v.getUint32(end + 16, true);
    if (v.getUint16(end + 4, true) || v.getUint16(end + 6, true) || v.getUint16(end + 8, true) !== count || count === 0xffff || size === 0xffffffff || at === 0xffffffff) throw packed();
    if (count > MAX_ENTRIES) throw swollen();
    if (at + size > end) throw damaged();
    this.central = at; this.end = end;
    const names = new TextDecoder();
    const byPlace: Entry[] = [];
    let p = at;
    for (let n = 0; n < count; n++) {
      if (p + 46 > end || v.getUint32(p, true) !== CENTRAL) throw damaged();
      const nameLength = v.getUint16(p + 28, true), next = p + 46 + nameLength + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      if (next > end) throw damaged();
      if (v.getUint16(p + 8, true) & 1) throw locked();
      const e: Entry = { name: names.decode(bytes.subarray(p + 46, p + 46 + nameLength)), method: v.getUint16(p + 10, true), packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), record: p, local: v.getUint32(p + 42, true), data: 0, next: at };
      if (e.packed === 0xffffffff || e.size === 0xffffffff || e.local === 0xffffffff) throw packed();
      if (e.local + 30 > at || v.getUint32(e.local, true) !== LOCAL) throw damaged();
      e.data = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
      // Two parts of one name: programs disagree about which is meant.
      if (e.data + e.packed > at || this.entries.has(e.name)) throw damaged();
      this.entries.set(e.name, e); byPlace.push(e);
      p = next;
    }
    byPlace.sort((a, b) => a.local - b.local);
    for (let i = 0; i + 1 < byPlace.length; i++) { byPlace[i].next = byPlace[i + 1].local; if (byPlace[i].data + byPlace[i].packed > byPlace[i].next) throw damaged(); }
  }

  has(name: string): boolean { return this.entries.has(name); }
  names(): string[] { return [...this.entries.keys()]; }
  /** What the archive says a part unpacks to: for showing progress, never for trust. */
  sizeOf(name: string): number { return this.entries.get(name)?.size ?? 0; }

  /** A part's text as it is unpacked, stopped as soon as it is over `cap` bytes. */
  async *text(name: string, cap: number): AsyncGenerator<string, void, void> {
    const e = this.entries.get(name);
    if (!e) throw damaged();
    const decoder = decoding("utf-8");
    const say = (b?: Uint8Array): string => { try { return b ? decoder.decode(b, { stream: true }) : decoder.decode(); } catch { throw damaged(); } };
    const data = this.bytes.subarray(e.data, e.data + e.packed);
    if (e.size > cap) throw swollen();
    if (e.method === 0) {
      if (e.packed !== e.size) throw damaged();
      for (let i = 0; i < data.length; i += PIECE_OUT) yield say(data.subarray(i, i + PIECE_OUT));
      yield say();
      return;
    }
    if (e.method !== 8) throw packed();
    if (typeof DecompressionStream === "undefined") {
      // A worker has no streams. The same limits hold for every piece that comes out.
      let size = 0;
      for (const piece of unpacked(data)) {
        size += piece.length;
        if (size > cap) throw swollen();
        if (size > e.size) throw damaged();
        yield say(piece);
      }
      if (size !== e.size) throw damaged();
      yield say();
      return;
    }
    const reader = inPieces(data).pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
    let size = 0, finished = false;
    try {
      for (;;) {
        let next: ReadableStreamReadResult<Uint8Array>;
        try { next = await reader.read(); } catch { throw damaged(); }
        if (next.done) break;
        size += next.value.length;
        // The size in the list is only a claim: a part that grows past it, or past the cap, is stopped here.
        if (size > cap) throw swollen();
        if (size > e.size) throw damaged();
        for (let i = 0; i < next.value.length; i += PIECE_OUT) yield say(next.value.subarray(i, i + PIECE_OUT));
      }
      finished = true;
    } finally { if (!finished) reader.cancel().catch(() => undefined); }
    if (size !== e.size) throw damaged();
    yield say();
  }

  /** A small part whole. */
  async whole(name: string, cap = 20 * 1024 * 1024): Promise<string> {
    const out: string[] = [];
    for await (const s of this.text(name, cap)) out.push(s);
    const text = out.join("");
    // Parts of a workbook declare nothing of their own; one that does is up to something.
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw damaged();
    return text;
  }

  /** The archive with these parts put in place of the old ones, or left out (null). All others keep their bytes, packing, order and dates. */
  with(parts: ReadonlyMap<string, NewPart | null>): Uint8Array {
    const byPlace = [...this.entries.values()].sort((a, b) => a.local - b.local), out: Uint8Array[] = [], gone: Entry[] = [];
    const list = this.bytes.slice(this.central, this.end), lv = new DataView(list.buffer);
    let at = byPlace[0]?.local ?? this.central;
    out.push(this.bytes.subarray(0, at));
    for (const e of byPlace) {
      const part = parts.get(e.name), record = e.record - this.central;
      if (part === null) { gone.push(e); continue; }
      lv.setUint32(record + 42, at, true);
      if (!part) { out.push(this.bytes.subarray(e.local, e.next)); at += e.next - e.local; continue; }
      const nameLength = this.view.getUint16(e.local + 26, true), head = new Uint8Array(30 + nameLength), hv = new DataView(head.buffer);
      head.set(this.bytes.subarray(e.local, e.local + 30 + nameLength));
      // The sizes stand in front from here on, so the flag that puts them behind the data goes.
      const flags = this.view.getUint16(e.record + 8, true) & ~8;
      hv.setUint16(6, flags, true); hv.setUint16(8, 8, true);
      hv.setUint32(14, part.crc, true); hv.setUint32(18, part.data.length, true); hv.setUint32(22, part.size, true); hv.setUint16(28, 0, true);
      lv.setUint16(record + 8, flags, true); lv.setUint16(record + 10, 8, true);
      lv.setUint32(record + 16, part.crc, true); lv.setUint32(record + 20, part.data.length, true); lv.setUint32(record + 24, part.size, true);
      out.push(head, part.data);
      at += head.length + part.data.length;
    }
    const tail = this.bytes.slice(this.end), tv = new DataView(tail.buffer);
    let from = 0, size = 0;
    for (const e of gone.sort((a, b) => a.record - b.record)) {
      const record = e.record - this.central, next = record + 46 + lv.getUint16(record + 28, true) + lv.getUint16(record + 30, true) + lv.getUint16(record + 32, true);
      out.push(list.subarray(from, record)); size += record - from; from = next;
    }
    out.push(list.subarray(from)); size += list.length - from;
    const count = this.entries.size - gone.length;
    tv.setUint16(8, count, true); tv.setUint16(10, count, true); tv.setUint32(12, size, true); tv.setUint32(16, at, true);
    out.push(tail);
    return join(out);
  }
}

/** A new archive of these parts, in this order. */
export async function archive(parts: readonly (readonly [name: string, text: string])[]): Promise<Uint8Array> {
  const out: Uint8Array[] = [], list: Uint8Array[] = [], encoder = new TextEncoder();
  let at = 0;
  for (const [title, text] of parts) {
    const part = await pack(text), name = encoder.encode(title), head = new Uint8Array(30 + name.length), entry = new Uint8Array(46 + name.length), hv = new DataView(head.buffer), ev = new DataView(entry.buffer);
    // Both records say the same from the version on: packed, on the first day an archive can name, its sum and its sizes.
    const same = (v: DataView, i: number): void => { v.setUint16(i, 20, true); v.setUint16(i + 4, 8, true); v.setUint16(i + 8, 0x21, true); v.setUint32(i + 10, part.crc, true); v.setUint32(i + 14, part.data.length, true); v.setUint32(i + 18, part.size, true); v.setUint16(i + 22, name.length, true); };
    hv.setUint32(0, LOCAL, true); same(hv, 4); head.set(name, 30);
    ev.setUint32(0, CENTRAL, true); ev.setUint16(4, 20, true); same(ev, 6); ev.setUint32(42, at, true); entry.set(name, 46);
    out.push(head, part.data); list.push(entry);
    at += head.length + part.data.length;
  }
  const all = join(list), end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, END, true); v.setUint16(8, parts.length, true); v.setUint16(10, parts.length, true); v.setUint32(12, all.length, true); v.setUint32(16, at, true);
  return join([...out, all, end]);
}
