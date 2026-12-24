// Names from what is inside (Labs): when a photo was taken, and the small picture cameras keep beside it, read from the
// start of a JPEG. The bytes may be anything, so every offset is checked before it is used and nothing is read twice in a loop.
import { realDay, realTime, type Day, type Time } from "./dates";

export interface Taken { day?: Day; time?: Time; /** The camera's own small JPEG, and how it is turned. */ thumb?: { bytes: Uint8Array; turn: 0 | 90 | 180 | 270 } }

/** Entries looked at in one directory; a real one holds far fewer. */
const MAX_ENTRIES = 200;

export function photoTaken(bytes: Uint8Array): Taken | undefined {
  const exif = exifOf(bytes);
  return exif && tiff(exif);
}
/** Whether a JPEG's own details say where it was taken. */
export function photoPlace(bytes: Uint8Array): boolean {
  const exif = exifOf(bytes);
  return !!exif && exifSaysPlace(exif);
}

/** The block of details in a JPEG, where every offset counts from its own start. */
function exifOf(bytes: Uint8Array): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), size = bytes.length;
  if (size < 4 || view.getUint16(0) !== 0xffd8) return undefined;
  // Walk the markers up to the picture data. Each step moves on by at least two bytes.
  for (let at = 2; at + 4 <= size;) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xda || marker === 0xd9) return undefined;
    const length = view.getUint16(at + 2);
    if (length < 2) return undefined;
    const start = at + 4, end = Math.min(size, at + 2 + length);
    if (marker === 0xe1 && end - start > 14 && view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) {
      return bytes.subarray(start + 6, end);
    }
    at += 2 + length;
  }
  return undefined;
}

type Entry = { type: number; count: number; at: number };

/** The directories of a block of details, whichever way round it writes its numbers. */
function reader(bytes: Uint8Array) {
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
  const number = (entry: Entry | undefined): number | undefined => entry?.count !== 1 ? undefined : entry.type === 4 ? view.getUint32(entry.at, little) : entry.type === 3 ? view.getUint16(entry.at, little) : undefined;
  return { view, size, little, directory, number, first: view.getUint32(4, little) };
}

/** Whether a block of details holds a place: a latitude and a longitude that were filled in. Some cameras write both as nothing over nothing. */
export function exifSaysPlace(bytes: Uint8Array): boolean {
  const read = reader(bytes);
  if (!read) return false;
  const { view, size, little, directory, number } = read;
  const at = number(directory(read.first).tags.get(0x8825)), tags = at ? directory(at).tags : undefined;
  const filled = (entry: Entry | undefined): boolean => {
    if (entry?.type !== 5 || entry.count !== 3) return false;
    const from = view.getUint32(entry.at, little);
    return from + 8 <= size && view.getUint32(from + 4, little) > 0;
  };
  return filled(tags?.get(2)) && filled(tags?.get(4));
}

function tiff(bytes: Uint8Array): Taken | undefined {
  const read = reader(bytes);
  if (!read) return undefined;
  const { view, size, little, directory, number } = read;
  const when = (entry: Entry | undefined): Pick<Taken, "day" | "time"> | undefined => {
    if (entry?.type !== 2 || entry.count < 19 || entry.count > 40) return undefined;
    const at = view.getUint32(entry.at, little);
    if (at + 19 > size) return undefined;
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(String.fromCharCode(...bytes.subarray(at, at + 19)));
    if (!m) return undefined;
    const [y = 0, mo = 0, d = 0, h = 0, min = 0, s = 0] = m.slice(1).map(Number);
    const day = realDay(y, mo, d), time = realTime(h, min, s);
    // A camera whose clock was never set says midnight on a first of January.
    return !day || y < 1990 || (mo === 1 && d === 1 && h === 0 && min === 0) ? undefined : { day, ...(time ? { time } : {}) };
  };

  const main = directory(read.first), exif = directory(number(main.tags.get(0x8769)) ?? 0).tags;
  const found: Taken = { ...(when(exif.get(0x9003)) ?? when(exif.get(0x9004))) };
  const small = main.next ? directory(main.next).tags : undefined, from = number(small?.get(0x0201)), length = number(small?.get(0x0202));
  if (from && length && length > 100 && from + length <= size && bytes[from] === 0xff && bytes[from + 1] === 0xd8) {
    const turned = number(main.tags.get(0x0112));
    found.thumb = { bytes: bytes.slice(from, from + length), turn: turned === 3 ? 180 : turned === 6 ? 90 : turned === 8 ? 270 : 0 };
  }
  return found;
}
