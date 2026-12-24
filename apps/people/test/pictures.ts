// Pictures made for the tests: real headers, so that what reads the bytes has something to read, and padding instead of an image.
import { toBytes } from "../src/core/photo";

const b16 = (n: number) => [n >> 8, n & 255];
const join = (...parts: (number[] | string | Uint8Array)[]): Uint8Array<ArrayBuffer> => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));

/** A JPEG as a camera writes it: a part with the place it was taken before the size. */
export const jpeg = (w: number, h = w, pad = 40, note = "GPS 0,0"): Uint8Array<ArrayBuffer> =>
  join([0xff, 0xd8, 0xff, 0xe1, ...b16(2 + 6 + note.length)], "Exif\0\0", note, [0xff, 0xc0, ...b16(17), 8, ...b16(h), ...b16(w), 3, 1, 34, 0, 2, 17, 1, 3, 17, 1], [0xff, 0xda], Array.from({ length: pad }, (_, i) => (i * 7) % 251), [0xff, 0xd9]);
export const png = (w: number, h = w): Uint8Array<ArrayBuffer> => join([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, ...b16(w), 0, 0, ...b16(h), 8, 6, 0, 0, 0]);
export const gif = (w: number, h = w): Uint8Array<ArrayBuffer> => join("GIF89a", [w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0]);
export const heic = (): Uint8Array<ArrayBuffer> => join([0, 0, 0, 24], "ftypheic", [0, 0, 0, 0], "mif1heic");
export const svg = (): Uint8Array<ArrayBuffer> => join('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>1</script></svg>');
/** The three ways a WebP says its size. */
export function webp(w: number, h = w, how: "VP8X" | "VP8L" | "VP8 " = "VP8X", pad = 40): Uint8Array<ArrayBuffer> {
  const x = w - 1, y = h - 1;
  const body = how === "VP8X" ? [0, 0, 0, 0, x & 255, x >> 8, 0, y & 255, y >> 8, 0]
    : how === "VP8L" ? [0x2f, x & 255, (x >> 8) | ((y & 3) << 6), (y >> 2) & 255, (y >> 10) & 15, 0, 0, 0, 0, 0]
      : [0, 0, 0, 0x9d, 0x01, 0x2a, w & 255, w >> 8, h & 255, h >> 8];
  return join("RIFF", [0, 0, 0, 0], "WEBP", how, [10, 0, 0, 0], body, Array.from({ length: pad }, (_, i) => (i * 11) % 253));
}

export const base64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
/** A photo as it is kept. `n` makes one unlike the others. */
export const photo = (n = 0, side = 64): string => `data:image/webp;base64,${base64(webp(side, side, "VP8X", 40 + n))}`;
export const bytesOf = (address: string): Uint8Array<ArrayBuffer> => toBytes(address.slice(address.indexOf(",") + 1)) ?? new Uint8Array();
