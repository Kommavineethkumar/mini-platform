// A ZIP file to save: entries stored without packing, so it needs no library and no waiting. Every entry carries the same
// date, so the same things always give the same bytes. Read them back with unzip.ts. Pure.
const utf8 = new TextEncoder();

let table: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = (table[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 1 January 2026, as ZIP writes a date. */
const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

export type ZipItem = readonly [path: string, body: string | Uint8Array];

/** The bytes of a ZIP with these entries, in this order. Fewer than 65,535 entries and 4 GB, which is what the form can hold. */
export function zipFile(items: readonly ZipItem[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [], directory: Uint8Array[] = [];
  let at = 0;
  for (const [path, body] of items) {
    const name = utf8.encode(path), data = typeof body === "string" ? utf8.encode(body) : body, crc = crc32(data);
    // The fields a local header and a directory entry share, from "version needed" on. 0x0800 says the name is UTF-8.
    const shared = (v: DataView, o: number): void => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x0800, true);
      v.setUint16(o + 8, DATE, true);
      v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, data.length, true);
      v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    shared(lv, 4);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length), ev = new DataView(entry.buffer);
    ev.setUint32(0, 0x02014b50, true);
    ev.setUint16(4, 20, true);
    shared(ev, 6);
    ev.setUint32(42, at, true);
    entry.set(name, 46);
    parts.push(local, data);
    directory.push(entry);
    at += local.length + data.length;
  }
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, items.length, true);
  v.setUint16(10, items.length, true);
  v.setUint32(12, directory.reduce((n, d) => n + d.length, 0), true);
  v.setUint32(16, at, true);
  const all = [...parts, ...directory, end], out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
