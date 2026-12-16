// Zips built by hand for the tests, including ones no honest tool would write (a path that climbs out, a link, a size
// that lies, many names for the same few bytes).
import { deflateRawSync } from "node:zlib";
import { crc32 } from "../src/zip";

export type FixtureItem = {
  name?: string; rawName?: Uint8Array;
  /** The file's real bytes. Leave out for a folder (the name then ends in "/"). */
  data?: Uint8Array;
  /** Pack `data` with zlib (method 8). */
  deflate?: boolean;
  /** Already-packed DEFLATE bytes to store as method 8, with `claimSize` as the size the zip promises. */
  packed?: Uint8Array;
  claimSize?: number; crc?: number; method?: number; flags?: number;
  /** A Unix file mode, e.g. 0o120777 for a symbolic link. */
  unixMode?: number;
  /** Point this item at the first item's bytes instead of storing its own (an overlapping-entries bomb). */
  shareFirst?: boolean;
};

export function buildZip(items: FixtureItem[], end: { claimCount?: number; zip64Count?: number; disk?: number } = {}): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [index, item] of items.entries()) {
    const name = item.rawName ?? new TextEncoder().encode(item.name ?? "");
    const data = item.data ?? new Uint8Array(0);
    const body = item.packed ?? (item.deflate ? new Uint8Array(deflateRawSync(data)) : data);
    const method = item.method ?? (item.packed || item.deflate ? 8 : 0);
    const size = item.claimSize ?? data.length, crc = item.crc ?? crc32(data);
    const shared = !!item.shareFirst && index > 0;
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, item.flags ?? 0x0800, true); lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, body.length, true); lv.setUint32(22, size, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length), cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, item.unixMode === undefined ? 20 : (3 << 8) | 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, item.flags ?? 0x0800, true); cv.setUint16(10, method, true); cv.setUint32(16, crc, true); cv.setUint32(20, body.length, true);
    cv.setUint32(24, size, true); cv.setUint16(28, name.length, true); cv.setUint32(38, ((item.unixMode ?? 0) << 16) >>> 0, true); cv.setUint32(42, shared ? 0 : offset, true);
    entry.set(name, 46);
    central.push(entry);
    if (!shared) { parts.push(local, body); offset += local.length + body.length; }
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const tail: Uint8Array[] = [];
  if (end.zip64Count !== undefined) {
    const record = new Uint8Array(56), rv = new DataView(record.buffer);
    rv.setUint32(0, 0x06064b50, true); rv.setBigUint64(4, 44n, true); rv.setBigUint64(24, BigInt(end.zip64Count), true); rv.setBigUint64(32, BigInt(end.zip64Count), true);
    rv.setBigUint64(40, BigInt(centralSize), true); rv.setBigUint64(48, BigInt(offset), true);
    const locator = new Uint8Array(20), ov = new DataView(locator.buffer);
    ov.setUint32(0, 0x07064b50, true); ov.setBigUint64(8, BigInt(offset + centralSize), true); ov.setUint32(16, 1, true);
    tail.push(record, locator);
  }
  const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
  const count = end.claimCount ?? (end.zip64Count !== undefined ? 0xffff : items.length);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, end.disk ?? 0, true); ev.setUint16(8, count, true); ev.setUint16(10, count, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, ...tail, eocd];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const part of all) { out.set(part, o); o += part.length; }
  return out;
}
