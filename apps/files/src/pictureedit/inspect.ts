// Crop and resize a picture (Labs): what the bytes of a picture say before it is drawn. The bytes may be anything, so every
// step moves forward and stops at the end. Pure.
import { exifSaysPlace, photoPlace } from "../inside/photo";

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const word = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));

const isPng = (b: Uint8Array) => b.length > 8 && word(b, 0, 8) === "\x89PNG\r\n\x1a\n";
const isWebp = (b: Uint8Array) => b.length > 12 && word(b, 0, 4) === "RIFF" && word(b, 8, 4) === "WEBP";
const isGif = (b: Uint8Array) => b.length > 13 && /^GIF8[79]a$/.test(word(b, 0, 6));

/** The parts a PNG or a WebP is made of, up to the picture data unless `all`. */
function* parts(b: Uint8Array): Generator<{ name: string; data: Uint8Array }> {
  const view = viewOf(b), png = isPng(b);
  for (let at = png ? 8 : 12; at + 8 <= b.length;) {
    const length = png ? view.getUint32(at) : view.getUint32(at + 4, true), start = at + 8;
    yield { name: word(b, png ? at + 4 : at, 4), data: b.subarray(start, Math.min(b.length, start + length)) };
    at = png ? start + length + 4 : start + length + (length & 1);
  }
}

/** Whether a GIF holds a second picture. */
function gifMoves(b: Uint8Array): boolean {
  const table = (flags: number) => flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0;
  let at = 13 + table(b[10] ?? 0), pictures = 0;
  const past = (from: number) => { let i = from; while (i < b.length && b[i]) i += (b[i] ?? 0) + 1; return i + 1; };
  while (at < b.length) {
    if (b[at] === 0x21) at = past(at + 2);
    else if (b[at] === 0x2c) { if (++pictures > 1) return true; at = past(at + 11 + table(b[at + 9] ?? 0)); }
    else return false;
  }
  return false;
}

/** It plays like a short film: only its first picture can be edited here. */
export function moves(b: Uint8Array): boolean {
  if (isGif(b)) return gifMoves(b);
  if (isPng(b)) { for (const part of parts(b)) { if (part.name === "acTL") return true; if (part.name === "IDAT") return false; } return false; }
  if (isWebp(b)) { for (const part of parts(b)) return part.name === "VP8X" && ((part.data[0] ?? 0) & 2) === 2; }
  return false;
}

/** How far into a file a camera or an editor writes about the picture in plain text. */
const TEXT_BYTES = 256 * 1024;
/** Whether the file says where it was taken: in the camera's own details, or in the text an editor keeps beside them. */
export function saysPlace(b: Uint8Array): boolean {
  if (photoPlace(b)) return true;
  if (isPng(b) || isWebp(b)) for (const part of parts(b)) if ((part.name === "eXIf" || part.name === "EXIF") && exifSaysPlace(part.data)) return true;
  const start = new TextDecoder("latin1").decode(b.subarray(0, TEXT_BYTES));
  return /exif:GPSLatitude(?:=["']|>)\s*\d/.test(start);
}

/** What the file really is, whatever its name says. */
export function typeOf(b: Uint8Array): string | undefined {
  if (isPng(b)) return "image/png";
  if (isWebp(b)) return "image/webp";
  if (isGif(b)) return "image/gif";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (word(b, 0, 2) === "BM") return "image/bmp";
  if (word(b, 4, 8) === "ftypavif" || word(b, 4, 8) === "ftypavis") return "image/avif";
  return undefined;
}
