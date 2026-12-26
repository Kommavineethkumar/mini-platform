// Is this picture a site's moving icon, and small enough to play in the sidebar? The bytes come from a page, so the answer is read
// from them and not from what the page says they are. Pure, no imports.

/**
 * The longest moving icon as a data: URL, about 36 KB of file. With its still icon a row stays below the 64 KB the host sends to the
 * sidebar in one go, so a tab that changes its title often costs no more than before. The host refuses more (sidebar.rs).
 */
export const MAX_MOVING_ICON = 48 * 1024;
/** The widest or tallest picture, in pixels: a file of a few KB can ask for a picture of many thousand. */
const MAX_SIDE = 512;

const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, i: number) => u16le(b, i) | ((b[i + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, i: number) => (u24le(b, i) | ((b[i + 3] ?? 0) << 24)) >>> 0;
const u32be = (b: Uint8Array, i: number) => (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;
const word = (b: Uint8Array, i: number) => String.fromCharCode(...b.subarray(i, i + 4));
const fits = (w: number, h: number) => w > 0 && h > 0 && w <= MAX_SIDE && h <= MAX_SIDE;

function movingGif(b: Uint8Array): boolean {
  if (!/^GIF8[79]a$/.test(word(b, 0) + word(b, 4).slice(0, 2)) || !fits(u16le(b, 6), u16le(b, 8))) return false;
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Past the data blocks that start at `i`: each says its length, and an empty one ends them. */
  const past = (i: number) => { while (i < b.length && b[i]) i += (b[i] ?? 0) + 1; return i + 1; };
  let i = 13 + colours(b[10] ?? 0), frames = 0;
  while (i < b.length) {
    if (b[i] === 0x21) i = past(i + 2);
    else if (b[i] === 0x2c) {
      if (++frames > 1) return true;
      i = past(i + 11 + colours(b[i + 9] ?? 0));
    } else return false;
  }
  return false;
}

function movingPng(b: Uint8Array): boolean {
  if (u32be(b, 0) !== 0x89504e47 || word(b, 12) !== "IHDR" || !fits(u32be(b, 16), u32be(b, 20))) return false;
  for (let i = 8; i + 12 <= b.length; i += 12 + u32be(b, i)) {
    const name = word(b, i + 4);
    if (name === "acTL") return u32be(b, i + 8) > 1;
    if (name === "IDAT" || name === "IEND") return false; // the frame count comes before the first picture, or there is none
  }
  return false;
}

function movingWebp(b: Uint8Array): boolean {
  if (word(b, 0) !== "RIFF" || word(b, 8) !== "WEBP" || word(b, 12) !== "VP8X" || !((b[20] ?? 0) & 2) || !fits(u24le(b, 24) + 1, u24le(b, 27) + 1)) return false;
  let frames = 0;
  for (let i = 12; i + 8 <= b.length; i += 8 + u32le(b, i + 4) + (u32le(b, i + 4) & 1)) if (word(b, i) === "ANMF" && ++frames > 1) return true;
  return false;
}

/** Drawn as a picture an SVG runs no script and loads nothing. One that brings a script, a page or its own entities is no icon anyway. */
function movingSvg(b: Uint8Array): boolean {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return false; }
  return /<svg[\s>]/i.test(text) && /<(?:animate|animateTransform|animateMotion|set)[\s/>]|@(?:-webkit-)?keyframes\s/i.test(text) && !/<(?:script|foreignObject|iframe)[\s/>]|<!ENTITY/i.test(text);
}

const READ: Record<string, (b: Uint8Array) => boolean> = { gif: movingGif, png: movingPng, webp: movingWebp, "svg+xml": movingSvg };

/** A base64 data: URL of a GIF, PNG, WebP or SVG that has more than one frame or an animation, within the limits above. */
export function movingIcon(u: unknown): u is string {
  if (typeof u !== "string" || u.length > MAX_MOVING_ICON) return false;
  const m = /^data:image\/(gif|png|webp|svg\+xml);base64,([A-Za-z0-9+/]+={0,2})$/.exec(u);
  if (!m?.[1] || !m[2]) return false;
  try { return !!READ[m[1]]?.(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))); } catch { return false; }
}
