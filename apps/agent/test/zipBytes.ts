// Real zip bytes for the skill package tests: local headers, a central directory and the end record, stored or deflated with
// node:zlib. Each entry can lie the way a hostile file does.
import { deflateRawSync } from "node:zlib";
import { crc32 } from "../src/core/zipRead";

export interface ZipPart {
  name: string;
  body?: string | Uint8Array;
  stored?: boolean;
  /** The unpacked size both headers claim, when it is not the real one. */
  claims?: number;
  encrypted?: boolean;
  /** A packing method other than stored (0) and deflated (8). */
  method?: number;
  /** Marked as a symbolic link. */
  link?: boolean;
  /** The checksum of some other text. */
  badCrc?: boolean;
}

const te = new TextEncoder();

export function zipBytes(parts: readonly ZipPart[]): Uint8Array {
  const files: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const p of parts) {
    const name = te.encode(p.name);
    const raw = typeof p.body === "string" ? te.encode(p.body) : (p.body ?? new Uint8Array(0));
    const data: Uint8Array = p.stored ? raw : deflateRawSync(raw);
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 0x0800 | (p.encrypted ? 1 : 0), true);
      v.setUint16(at + 2, p.method ?? (p.stored ? 0 : 8), true);
      v.setUint32(at + 8, (crc32(raw) + (p.badCrc ? 1 : 0)) >>> 0, true);
      v.setUint32(at + 12, data.length, true);
      v.setUint32(at + 16, p.claims ?? raw.length, true);
      v.setUint16(at + 20, name.length, true);
    };
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    common(l, 6);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, (3 << 8) | 20, true);
    c.setUint16(6, 20, true);
    common(c, 8);
    c.setUint32(38, ((p.link ? 0o120777 : 0o100644) << 16) >>> 0, true);
    c.setUint32(42, offset, true);
    entry.set(name, 46);
    files.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, parts.length, true);
  e.setUint16(10, parts.length, true);
  e.setUint32(12, central.reduce((n, x) => n + x.length, 0), true);
  e.setUint32(16, offset, true);
  const all = [...files, ...central, end];
  const out = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of all) { out.set(x, at); at += x.length; }
  return out;
}

export const zipFile = (name: string, parts: readonly ZipPart[]): File => new File([zipBytes(parts) as unknown as BlobPart], name);
