// The block of facts cameras write into a picture (EXIF, which is a small TIFF): shared by "Names from what is inside" and
// "Pictures ready to send". The bytes may be anything, so every offset is checked before it is used and nothing is followed twice.
import { realDay, realTime, type Day, type Time } from "./dates";

/** Entries looked at in one directory; a real one holds far fewer. */
const MAX_ENTRIES = 200;
const MAX_TEXT = 500;

export type Entry = { type: number; count: number; at: number };
export type Tags = ReadonlyMap<number, Entry>;
export interface When { day: Day; time?: Time }
export interface Exif {
  /** The first directory: make, model, how the picture is turned, and where the others are. */
  main: Tags;
  /** The one after it, which describes the camera's own small picture. */
  small: Tags | undefined;
  /** The directory `tag` of the first one points to, empty when there is none. */
  inside(tag: number): Tags;
  number(entry: Entry | undefined): number | undefined;
  /** Written text, on one line and without what cannot be printed. Empty text counts as none. */
  text(entry: Entry | undefined): string | undefined;
  /** Whole numbers divided, as a place on the map is written. */
  parts(entry: Entry | undefined, count: number): number[] | undefined;
  when(entry: Entry | undefined): When | undefined;
}

export function readExif(bytes: Uint8Array): Exif | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), size = bytes.length;
  if (size < 8) return undefined;
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return undefined;
  const little = order === 0x4949;
  if (view.getUint16(2, little) !== 42) return undefined;
  const directory = (at: number): { tags: Map<number, Entry>; next: number } => {
    const tags = new Map<number, Entry>();
    if (at < 8 || at + 2 > size) return { tags, next: 0 };
    const count = view.getUint16(at, little);
    if (count > MAX_ENTRIES) return { tags, next: 0 };
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      if (entry + 12 > size) return { tags, next: 0 };
      tags.set(view.getUint16(entry, little), { type: view.getUint16(entry + 2, little), count: view.getUint32(entry + 4, little), at: entry + 8 });
    }
    const end = at + 2 + count * 12;
    return { tags, next: end + 4 <= size ? view.getUint32(end, little) : 0 };
  };
  const number: Exif["number"] = (entry) => entry?.count !== 1 ? undefined : entry.type === 4 ? view.getUint32(entry.at, little) : entry.type === 3 ? view.getUint16(entry.at, little) : undefined;
  const written = (entry: Entry | undefined): string | undefined => {
    if (entry?.type !== 2 || entry.count < 1) return undefined;
    const at = entry.count <= 4 ? entry.at : view.getUint32(entry.at, little);
    if (at + entry.count > size) return undefined;
    return new TextDecoder().decode(bytes.subarray(at, at + Math.min(entry.count, MAX_TEXT))).split("\0")[0];
  };
  const main = directory(view.getUint32(4, little));
  return {
    main: main.tags,
    small: main.next ? directory(main.next).tags : undefined,
    inside: (tag) => directory(number(main.tags.get(tag)) ?? 0).tags,
    number,
    text: (entry) => written(entry)?.replace(/[\p{C}\s]+/gu, " ").trim() || undefined,
    parts(entry, count) {
      if (entry?.type !== 5 || entry.count !== count) return undefined;
      const at = view.getUint32(entry.at, little);
      if (at + count * 8 > size) return undefined;
      const out = Array.from({ length: count }, (_, i) => view.getUint32(at + i * 8, little) / view.getUint32(at + i * 8 + 4, little));
      return out.every(Number.isFinite) ? out : undefined;
    },
    when(entry) {
      const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(written(entry)?.trim() ?? "");
      if (!m) return undefined;
      const [y = 0, mo = 0, d = 0, h = 0, min = 0, s = 0] = m.slice(1).map(Number);
      const day = realDay(y, mo, d), time = realTime(h, min, s);
      // A camera whose clock was never set says midnight on a first of January.
      return !day || y < 1990 || (mo === 1 && d === 1 && h === 0 && min === 0) ? undefined : { day, ...(time ? { time } : {}) };
    },
  };
}
