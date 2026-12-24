// Whether a picture's own details say where it was taken, so the editor only promises to leave a place out where there is one.
import { readExif } from "../inside/exif";

/** A latitude and a longitude that were filled in. Some cameras write both as nothing over nothing. */
export function exifSaysPlace(bytes: Uint8Array): boolean {
  const exif = readExif(bytes), gps = exif?.inside(0x8825);
  return !!exif && !!gps && !!exif.parts(gps.get(2), 3) && !!exif.parts(gps.get(4), 3);
}

/** The same of a JPEG, whose details stand in a block before the picture itself. */
export function photoPlace(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), size = bytes.length;
  if (size < 4 || view.getUint16(0) !== 0xffd8) return false;
  for (let at = 2; at + 4 <= size;) {
    if (view.getUint8(at) !== 0xff) return false;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xda || marker === 0xd9) return false;
    const length = view.getUint16(at + 2);
    if (length < 2) return false;
    const start = at + 4, end = Math.min(size, at + 2 + length);
    if (marker === 0xe1 && end - start > 14 && view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) return exifSaysPlace(bytes.subarray(start + 6, end));
    at += 2 + length;
  }
  return false;
}
