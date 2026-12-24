// Names from what is inside (Labs): when a photo was taken, and the small picture cameras keep beside it, read from the
// start of a JPEG. The bytes may be anything, so every offset is checked before it is used and nothing is read twice in a loop.
import type { Day, Time } from "./dates";
import { readExif } from "./exif";

export interface Taken { day?: Day; time?: Time; /** The camera's own small JPEG, and how it is turned. */ thumb?: { bytes: Uint8Array; turn: 0 | 90 | 180 | 270 } }

export function photoTaken(bytes: Uint8Array): Taken | undefined {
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
    if (marker === 0xe1 && end - start > 14 && view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) return taken(bytes.subarray(start + 6, end));
    at += 2 + length;
  }
  return undefined;
}

function taken(bytes: Uint8Array): Taken | undefined {
  const exif = readExif(bytes);
  if (!exif) return undefined;
  const shot = exif.inside(0x8769), found: Taken = { ...(exif.when(shot.get(0x9003)) ?? exif.when(shot.get(0x9004))) };
  const from = exif.number(exif.small?.get(0x0201)), length = exif.number(exif.small?.get(0x0202));
  if (from && length && length > 100 && from + length <= bytes.length && bytes[from] === 0xff && bytes[from + 1] === 0xd8) {
    const turned = exif.number(exif.main.get(0x0112));
    found.thumb = { bytes: bytes.slice(from, from + length), turn: turned === 3 ? 180 : turned === 6 ? 90 : turned === 8 ? 270 : 0 };
  }
  return found;
}
