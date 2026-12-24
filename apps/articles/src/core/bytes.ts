// Bytes of an answer that is not UTF-8 text: its letters, by the alphabets that are simple to map, and what kind of picture it is by its
// first bytes. The worker's TextDecoder reads UTF-8 only, and there is no atob. Pure.
import { CP1252 } from "./text";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUES = new Uint8Array(128);
for (let i = 0; i < 64; i++) VALUES[ALPHABET.charCodeAt(i)] = i;

/** The first `max` bytes of base64 text. */
export function fromBase64(s: string, max = Number.POSITIVE_INFINITY): Uint8Array {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 61) end--;
  const size = Math.min(max, Math.floor((end * 3) / 4)), out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; at < size; i += 4) {
    const v = ((VALUES[s.charCodeAt(i)] ?? 0) << 18) | ((VALUES[s.charCodeAt(i + 1)] ?? 0) << 12) | ((i + 2 < end ? VALUES[s.charCodeAt(i + 2)] ?? 0 : 0) << 6) | (i + 3 < end ? VALUES[s.charCodeAt(i + 3)] ?? 0 : 0);
    out[at++] = v >> 16;
    if (at < size) out[at++] = (v >> 8) & 255;
    if (at < size) out[at++] = v & 255;
  }
  return out;
}

/** How many bytes base64 text holds. */
export const base64Size = (s: string): number => Math.floor((s.replace(/=+$/, "").length * 3) / 4);

/** Windows-1251 0x80 to 0xBF; the letters from 0xC0 are in order. */
const CP1251 = "\u0402\u0403\u201a\u0453\u201e\u2026\u2020\u2021\u20ac\u2030\u0409\u2039\u040a\u040c\u040b\u040f\u0452\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u0098\u2122\u0459\u203a\u045a\u045c\u045b\u045f\u00a0\u040e\u045e\u0408\u00a4\u0490\u00a6\u00a7\u0401\u00a9\u0404\u00ab\u00ac\u00ad\u00ae\u0407\u00b0\u00b1\u0406\u0456\u0491\u00b5\u00b6\u00b7\u0451\u2116\u0454\u00bb\u0458\u0405\u0455\u0457";

function mapped(bytes: Uint8Array, high: (b: number) => number): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    const chunk = Array.from(bytes.subarray(i, i + 8192), (b) => (b < 128 ? b : high(b)));
    parts.push(String.fromCharCode(...chunk));
  }
  return parts.join("");
}

function utf16(bytes: Uint8Array, little: boolean): string {
  const parts: string[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 8192) {
    const units: number[] = [];
    for (let k = i; k < i + 8192 && k + 1 < bytes.length; k += 2) units.push(little ? (bytes[k] ?? 0) | ((bytes[k + 1] ?? 0) << 8) : ((bytes[k] ?? 0) << 8) | (bytes[k + 1] ?? 0));
    parts.push(String.fromCharCode(...units));
  }
  return parts.join("");
}

/**
 * Text that is not valid UTF-8, by the alphabet its answer or its own first lines name. Undefined for an alphabet we cannot read, such
 * as Shift JIS: a page of wrong letters helps nobody.
 */
export function decodeText(bytes: Uint8Array, contentType = ""): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16(bytes.subarray(2), true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16(bytes.subarray(2), false);
  const start = mapped(bytes.subarray(0, 4096), (b) => b);
  const named = /charset\s*=\s*["']?\s*([\w-]+)/i.exec(contentType)?.[1] ?? /<\?xml[^>]{0,200}?encoding\s*=\s*["']([\w-]+)/i.exec(start)?.[1] ?? /<meta[^>]{0,300}?charset\s*=\s*["']?\s*([\w-]+)/i.exec(start)?.[1] ?? "windows-1252";
  const name = named.toLowerCase().replace(/_/g, "-");
  if (name === "utf-8" || name === "utf8") return new TextDecoder("utf-8").decode(bytes); // a few broken letters in a UTF-8 page
  if (/^(?:iso-?8859-1|iso-?8859-15|latin-?1|windows-1252|cp-?1252|us-ascii|ascii)$/.test(name)) return mapped(bytes, (b) => (b < 160 ? CP1252.charCodeAt(b - 128) : name.endsWith("8859-15") && b === 0xa4 ? 0x20ac : b));
  if (/^(?:windows|cp)-?1251$/.test(name)) return mapped(bytes, (b) => (b >= 0xc0 ? 0x410 + b - 0xc0 : CP1251.charCodeAt(b - 128)));
  return undefined;
}

/** What picture these bytes start, whatever its server calls it. An SVG is a document, not a picture, so it is not one here. */
export function pictureType(b: Uint8Array): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif" | undefined {
  const word = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b[0] === 0x89 && word(1, 3) === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (word(0, 6) === "GIF87a" || word(0, 6) === "GIF89a") return "image/gif";
  if (word(0, 4) === "RIFF" && word(8, 4) === "WEBP") return "image/webp";
  if (word(4, 4) === "ftyp" && (word(8, 4) === "avif" || word(8, 4) === "avis")) return "image/avif";
  return undefined;
}

/** Is `src` a kept picture we may store and draw: a data: address of a picture type, whose bytes are that type, within `max` characters? */
export function isPictureData(src: unknown, max: number): src is string {
  if (typeof src !== "string" || src.length > max) return false;
  const m = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,/.exec(src);
  if (!m) return false;
  const data = src.slice(m[0].length);
  if (data.length < 16 || /[^A-Za-z0-9+/=]/.test(data) || /=[^=]/.test(data)) return false;
  return pictureType(fromBase64(data.slice(0, 32))) === m[1];
}
