// Zips for the tests, honest and hostile. Every field can be set to something it should not be.
import { deflateRawSync } from "node:zlib";
import { crc32, type Source } from "../src/zip/format";

export interface Part {
  name: string | Uint8Array; data?: string | Uint8Array; store?: boolean;
  /** What the headers say in place of the truth. */
  size?: number; crc?: number; method?: number; flags?: number; packed?: Uint8Array;
  /** Unix mode with its type, as `ln -s` or `mkdir` leave it. */
  mode?: number; maker?: number; date?: number; time?: number; extra?: Uint8Array;
  /** Sizes after the bytes, zeros before them. */ late?: boolean;
  /** Sizes and place in the zip64 part. */ wide?: boolean;
  /** The place of another part's bytes. */ offsetOf?: number;
}
const bytes = (value: string | Uint8Array = "") => typeof value === "string" ? new TextEncoder().encode(value) : value;
const u16 = (...n: number[]) => n.flatMap((x) => [x & 255, (x >> 8) & 255]);
const u32 = (...n: number[]) => n.flatMap((x) => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u64 = (...n: number[]) => n.flatMap((x) => u32(x >>> 0, Math.floor(x / 2 ** 32)));
const join = (parts: (Uint8Array | number[])[]) => Uint8Array.from(Buffer.concat(parts.map((p) => Buffer.from(p))));

export function build(parts: readonly Part[], { comment = "", before = "", after = "", wide = false, count }: { comment?: string | Uint8Array; before?: string; after?: string; wide?: boolean; count?: number } = {}): Uint8Array {
  const out: (Uint8Array | number[])[] = [], list: Uint8Array[] = [], offsets: number[] = [];
  let at = 0;
  const put = (piece: Uint8Array | number[]) => { out.push(piece); at += piece.length; };
  for (const part of parts) {
    const name = bytes(part.name), data = bytes(part.data), packed = part.packed ?? (part.store ? data : new Uint8Array(deflateRawSync(data)));
    const method = part.method ?? (part.store ? 0 : 8), flags = (part.flags ?? 0x800) | (part.late ? 8 : 0), crc = part.crc ?? crc32(data), size = part.size ?? data.length, extra = part.extra ?? new Uint8Array();
    const offset = part.offsetOf === undefined ? at : offsets[part.offsetOf] as number;
    offsets.push(offset);
    if (part.offsetOf === undefined) {
      put(join([u32(0x04034b50), u16(20, flags, method, part.time ?? 0, part.date ?? 0x5c21), u32(part.late ? 0 : crc, part.late ? 0 : packed.length, part.late ? 0 : size), u16(name.length, 0), name]));
      put(packed);
      if (part.late) put(u32(0x08074b50, crc, packed.length, size));
    }
    const more = part.wide ? join([extra, u16(1, 24), u64(size, packed.length, offset)]) : extra, full = 0xffffffff;
    list.push(join([u32(0x02014b50), [20, part.maker ?? 3], u16(20, flags, method, part.time ?? 0, part.date ?? 0x5c21), u32(crc, part.wide ? full : packed.length, part.wide ? full : size), u16(name.length, more.length, 0, 0, 0),
      u32(((part.mode ?? 0) << 16) >>> 0, part.wide ? full : offset), name, more]));
  }
  const listAt = at, names = join(list), n = count ?? parts.length;
  put(names);
  if (wide) { const end = at; put(join([u32(0x06064b50), u64(44), u16(45, 45), u32(0, 0), u64(n, n, names.length, listAt), u32(0x07064b50, 0), u64(end), u32(1)])); }
  const said = bytes(comment);
  put(join([u32(0x06054b50), u16(0, 0, wide ? 0xffff : n, wide ? 0xffff : n), u32(wide ? 0xffffffff : names.length, wide ? 0xffffffff : listAt), u16(said.length), said]));
  return join([bytes(before), ...out, bytes(after)]);
}

/** The bytes as a file: it counts what was read, and gives at most `most` in one go. */
export function sourceOf(data: Uint8Array, most = Number.POSITIVE_INFINITY): Source & { read: Source["read"]; asked: number } {
  const source = { size: data.length, asked: 0, async read(offset: number, length: number) { source.asked += Math.min(length, most); return data.subarray(offset, offset + Math.min(length, most)); } };
  return source;
}
