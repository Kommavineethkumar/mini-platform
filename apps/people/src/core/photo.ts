// What a picture is, read from its own bytes and never from its name: which kind, and how large. The one check a photo passes
// before it is kept, and the square that is cut from a picture. Pure, and without `atob`, which a worker does not have.

/** The longest side of a photo that is kept, in pixels. It is drawn at 72 at most, so this is sharp on a dense screen too. */
export const PHOTO_SIDE = 256;
/** The most bytes of one kept photo. */
export const PHOTO_BYTES = 40 * 1024;
/** Photos in one call: the most of them, and the most characters together, well under what the host takes. */
export const PHOTO_BATCH = { most: 40, chars: 1_000_000 } as const;

export type PictureKind = "png" | "jpeg" | "webp" | "gif" | "heic";
export interface PictureHead { kind: PictureKind; /** 0 when the start of the file does not say (HEIC). */ width: number; height: number }

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUES = new Uint8Array(128).fill(255);
for (let i = 0; i < 64; i++) VALUES[ALPHABET.charCodeAt(i)] = i;

/** Base64 as bytes, at most `most` of them. Line breaks and spaces are passed over; null when anything else is in it. */
export function toBytes(base64: string, most = Number.POSITIVE_INFINITY): Uint8Array<ArrayBuffer> | null {
  const out = new Uint8Array(Math.min(most, Math.ceil((base64.length * 3) / 4)));
  let bits = 0, held = 0, n = 0;
  for (let i = 0; i < base64.length && n < out.length; i++) {
    const code = base64.charCodeAt(i);
    if (code === 32 || (code >= 9 && code <= 13)) continue;
    if (code === 61) break;
    const value = code < 128 ? VALUES[code] : 255;
    if (value === 255) return null;
    held = ((held << 6) | value) & 0xffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (held >> bits) & 255; }
  }
  return out.slice(0, n);
}

const text = (b: Uint8Array, from: number, length: number): string => String.fromCharCode(...b.subarray(from, from + length));
/** HEIC in the names it goes by. AVIF has the same box and is not one of them. */
const HEIC = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

/** Which kind of picture these bytes are, whatever the file is called. An SVG, or anything else, is null. */
export function kindOf(b: Uint8Array): PictureKind | null {
  if (b[0] === 0x89 && text(b, 1, 7) === "PNG\r\n\x1a\n") return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 4) === "WEBP") return "webp";
  if (/^GIF8[79]a$/.test(text(b, 0, 6))) return "gif";
  return text(b, 4, 4) === "ftyp" && HEIC.has(text(b, 8, 4)) ? "heic" : null;
}

/** The size of a JPEG stands in its frame header, after whatever a camera wrote before it. */
function jpegSize(b: Uint8Array): [number, number] | null {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const mark = b[i + 1];
    if (mark === 0xff) { i++; continue; }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]];
    const length = (b[i + 2] << 8) | b[i + 3];
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function webpSize(b: Uint8Array): [number, number] | null {
  if (b.length < 30) return null;
  const chunk = text(b, 12, 4);
  if (chunk === "VP8X") return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
  if (chunk === "VP8L") return [1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | (b[22] >> 6))];
  return chunk === "VP8 " ? [((b[27] & 0x3f) << 8) | b[26], ((b[29] & 0x3f) << 8) | b[28]] : null;
}

const word = (b: Uint8Array, at: number): number => b[at] * 0x1000000 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);

/** What the bytes say of themselves. Null when they are no picture of a kind People takes, or are cut off before their size. */
export function readHead(b: Uint8Array): PictureHead | null {
  const kind = kindOf(b);
  if (!kind) return null;
  if (kind === "heic") return { kind, width: 0, height: 0 };
  const size = kind === "png" ? (b.length < 24 ? null : [word(b, 16), word(b, 20)]) : kind === "gif" ? (b.length < 10 ? null : [b[6] | (b[7] << 8), b[8] | (b[9] << 8)]) : kind === "jpeg" ? jpegSize(b) : webpSize(b);
  return size?.[0] && size[1] ? { kind, width: size[0], height: size[1] } : null;
}

/** The square to cut from a picture: in the middle, and in an upright one a bit toward the top, where a face is. */
export function squareOf(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { x: Math.round((width - side) / 2), y: Math.round((height - side) * 0.3), side };
}

// ------------------------------------------------------------------ a photo as it is kept
/** As an <img> takes it. */
const KEPT = /^data:image\/(webp|jpeg);base64,/;
export const isKeptPhoto = (v: unknown): v is string => typeof v === "string" && KEPT.test(v);

/** Checks a photo that is to be kept, by its bytes, and answers it. Throws a sentence for the person. */
export function cleanPhoto(value: unknown): string {
  const kind = typeof value === "string" ? KEPT.exec(value)?.[1] : undefined;
  if (typeof value !== "string" || !kind) throw new Error("That is not a photo People can keep.");
  const from = value.indexOf(",") + 1;
  if (value.length - from > Math.ceil(PHOTO_BYTES / 3) * 4) throw new Error("That photo is too large to keep.");
  const base64 = value.slice(from), bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? toBytes(base64) : null, head = bytes && readHead(bytes);
  if (head?.kind !== kind) throw new Error("That is not a photo People can keep.");
  if (head.width !== head.height || head.width > PHOTO_SIDE) throw new Error(`A photo has to be a square of at most ${PHOTO_SIDE} pixels.`);
  return value;
}

// ------------------------------------------------------------------ a photo in a contacts file
/** The bytes of a picture that stands in a contacts file. Taken out of the file's text only when it is asked for. */
export type FilePicture = () => Uint8Array<ArrayBuffer> | null;

/**
 * What a PHOTO in a contacts file holds: a picture, only a link to one (never fetched), nothing, or something that is no
 * picture. `raw` is the value as it stands in the file, line breaks and all, for base64 and for a `data:` address.
 */
export function pictureIn(raw: () => string): FilePicture | "link" | "none" | "bad" {
  const start = raw().slice(0, 400), said = start.replace(/[\r\n]+[ \t]?/g, "").trim();
  if (!said) return "none";
  const data = /^data:/i.test(said);
  if (!data && /^[a-z][a-z0-9+.-]*:/i.test(said)) return "link";
  if (data && !/^data:[^,]*;base64\\?,/i.test(said)) return "bad";
  const from = data ? start.indexOf(",") + 1 : 0;
  // Enough to know its kind.
  const head = toBytes(start.slice(from, from + 80), 32);
  return head && kindOf(head) ? () => toBytes(raw().slice(from)) : "bad";
}
