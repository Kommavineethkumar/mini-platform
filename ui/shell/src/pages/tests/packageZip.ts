// A .minipkg for tests, made in memory.
import { deflateRawSync } from "node:zlib";

/** A zip with one entry per file; `deflate` packs them the way most zip tools do. */
export function zip(files: Record<string, string>, deflate = false): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), raw = enc.encode(text), data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const l = new Uint8Array(30 + n.length + data.length), lv = new DataView(l.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, deflate ? 8 : 0, true); lv.setUint32(18, data.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, n.length, true);
    l.set(n, 30); l.set(data, 30 + n.length);
    const c = new Uint8Array(46 + n.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, deflate ? 8 : 0, true); cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, n.length, true); cv.setUint32(42, off, true);
    c.set(n, 46);
    locals.push(l); central.push(c); off += l.length;
  }
  const csize = central.reduce((a, c) => a + c.length, 0);
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true); ev.setUint32(12, csize, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + csize + 22);
  let p = 0;
  for (const part of [...locals, ...central, e]) { out.set(part, p); p += part.length; }
  return out;
}
