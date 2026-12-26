// Pictures in the terminal: what a program sent, read without trusting it. No DOM here.
//
// Nothing in a sequence is ever opened: a name is a label, and only the bytes that came with it are shown. The kind and the size
// are read from the bytes' own header, before anything is decoded, so a small file that would unfold to a huge picture is refused.

/** A side longer than this, or more pixels than this, is not decoded. */
export const MAX_SIDE = 16_384;
export const MAX_PIXELS = 32_000_000;
/** The most base64 of one picture: xterm itself hands over no longer sequence, and one sent in parts is held to the same. */
export const MAX_BASE64 = 10_000_000;
/** The most rows one picture takes up. A taller one is drawn smaller. */
export const MAX_ROWS = 200;
const NAME_MAX = 80;

export type ImageType = "png" | "jpeg" | "gif" | "webp";
export interface ImageFacts { type: ImageType; width: number; height: number; /** It may move: a GIF, or a PNG or WebP that says so. */ animated: boolean }

const at = (b: Uint8Array, i: number) => b[i] ?? 0;
const be16 = (b: Uint8Array, i: number) => at(b, i) * 256 + at(b, i + 1);
const be32 = (b: Uint8Array, i: number) => be16(b, i) * 65_536 + be16(b, i + 2);
const le16 = (b: Uint8Array, i: number) => at(b, i) + at(b, i + 1) * 256;
const le24 = (b: Uint8Array, i: number) => le16(b, i) + at(b, i + 2) * 65_536;
const says = (b: Uint8Array, i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

/** Does a JPEG's EXIF part turn it on its side? The browser does turn it, so its sides swap. */
function onItsSide(b: Uint8Array, from: number, end: number): boolean {
  if (!says(b, from, "Exif\0\0")) return false;
  const t = from + 6, little = says(b, t, "II");
  const n16 = (i: number) => (little ? le16(b, i) : be16(b, i)), n32 = (i: number) => (little ? le16(b, i) + le16(b, i + 2) * 65_536 : be32(b, i));
  const dir = t + n32(t + 4);
  for (let k = 0, n = Math.min(n16(dir), 64); k < n; k++) {
    const e = dir + 2 + k * 12;
    if (e + 10 > end) return false;
    if (n16(e) === 0x0112) return n16(e + 8) >= 5 && n16(e + 8) <= 8;
  }
  return false;
}

function jpeg(b: Uint8Array): ImageFacts | null {
  let i = 2, turned = false;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = at(b, i + 1);
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null;
    const len = be16(b, i + 2);
    if (len < 2) return null;
    if (m === 0xe1) turned ||= onItsSide(b, i + 4, Math.min(b.length, i + 2 + len));
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = be16(b, i + 5), width = be16(b, i + 7);
      return { type: "jpeg", width: turned ? height : width, height: turned ? width : height, animated: false };
    }
    i += 2 + len;
  }
  return null;
}

function webp(b: Uint8Array): ImageFacts | null {
  if (says(b, 12, "VP8X")) return { type: "webp", width: le24(b, 24) + 1, height: le24(b, 27) + 1, animated: (at(b, 20) & 2) !== 0 };
  if (says(b, 12, "VP8L") && b[20] === 0x2f) {
    const bits = le16(b, 21) + le16(b, 23) * 65_536;
    return { type: "webp", width: (bits % 16_384) + 1, height: (Math.floor(bits / 16_384) % 16_384) + 1, animated: false };
  }
  if (says(b, 12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: "webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff, animated: false };
  return null;
}

/** An animated PNG says so before its first picture data. */
function moves(b: Uint8Array): boolean {
  for (let i = 8; i + 12 <= b.length; i += 12 + be32(b, i)) {
    if (says(b, i + 4, "acTL")) return true;
    if (says(b, i + 4, "IDAT")) return false;
  }
  return false;
}

/** What the bytes are, from their own first bytes. Null for anything but a PNG, JPEG, GIF or WebP with a size. */
export function readHeader(b: Uint8Array): ImageFacts | null {
  let f: ImageFacts | null = null;
  if (b.length >= 24 && b[0] === 0x89 && says(b, 1, "PNG\r\n\x1a\n") && says(b, 12, "IHDR")) f = { type: "png", width: be32(b, 16), height: be32(b, 20), animated: moves(b) };
  else if (b.length >= 10 && (says(b, 0, "GIF87a") || says(b, 0, "GIF89a"))) f = { type: "gif", width: le16(b, 6), height: le16(b, 8), animated: true };
  else if (b.length >= 30 && says(b, 0, "RIFF") && says(b, 8, "WEBP")) f = webp(b);
  else if (b[0] === 0xff && b[1] === 0xd8) f = jpeg(b);
  return f && f.width > 0 && f.height > 0 ? f : null;
}

export const tooLarge = (width: number, height: number) => width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS;

export function fromBase64(text: string): Uint8Array | null {
  try { const s = atob(text), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; } catch { return null; }
}

/** A name to show: the last part of what was sent, on one line, with nothing that hides or turns letters round. */
export function label(raw: string): string {
  const last = raw.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return [...last.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim()].slice(0, NAME_MAX).join("");
}

export type Length = { unit: "auto" } | { unit: "cells" | "px" | "percent"; n: number };
export interface FileArgs { inline: boolean; name: string; width: Length; height: Length; keepShape: boolean; stay: boolean }

const AUTO: Length = { unit: "auto" };
function length(v: string | undefined): Length {
  const m = /^(\d{1,6}(?:\.\d+)?)(px|%)?$/.exec(v?.trim() ?? "");
  const n = m ? Number(m[1]) : 0;
  return n > 0 ? { unit: m![2] === "px" ? "px" : m![2] === "%" ? "percent" : "cells", n } : AUTO;
}

/** The part of `File=…` before the colon. */
export function readArgs(text: string): FileArgs {
  const a = new Map(text.slice(0, 4096).split(";").map((p) => { const i = p.indexOf("="); return [p.slice(0, i < 0 ? p.length : i).trim(), i < 0 ? "" : p.slice(i + 1)] as const; }));
  const name = fromBase64(a.get("name") ?? "");
  return {
    inline: a.get("inline") === "1", name: name ? label(new TextDecoder().decode(name)) : "",
    width: length(a.get("width")), height: length(a.get("height")), keepShape: a.get("preserveAspectRatio") !== "0", stay: a.get("doNotMoveCursor") === "1",
  };
}

export interface Grid { cellW: number; cellH: number; cols: number; rows: number; /** Columns from the cursor to the right edge. */ room: number }
/** How much of the grid a picture takes, in cells and parts of one. */
export interface Place { cols: number; rows: number }

/** Where a picture goes: its own size in pixels unless the program says otherwise, and never wider than what is left of the line. */
export function placeOf(px: { width: number; height: number }, want: Pick<FileArgs, "width" | "height" | "keepShape">, g: Grid): Place {
  const size = (l: Length, cell: number, all: number) => (l.unit === "auto" ? null : l.unit === "cells" ? l.n * cell : l.unit === "px" ? l.n : (l.n / 100) * all * cell);
  const shape = px.width / px.height;
  let w = size(want.width, g.cellW, g.cols), h = size(want.height, g.cellH, g.rows);
  if (w === null && h === null) { w = px.width; h = px.height; }
  else if (w === null) w = h! * shape;
  else if (h === null) h = w / shape;
  else if (want.keepShape) { const k = Math.min(w / px.width, h / px.height); w = px.width * k; h = px.height * k; }
  const free = want.width.unit !== "auto" && want.height.unit !== "auto" && !want.keepShape;
  const maxW = Math.max(1, g.room) * g.cellW, maxH = MAX_ROWS * g.cellH;
  if (free) { w = Math.min(w!, maxW); h = Math.min(h!, maxH); }
  else { const k = Math.min(1, maxW / w!, maxH / h!); w = w! * k; h = h! * k; }
  return { cols: Math.max(w / g.cellW, 0.1), rows: Math.max(h / g.cellH, 0.1) };
}

/** Its rows and columns as whole cells. A hair over a cell is measuring, not another cell. */
export const whole = (n: number) => Math.max(1, Math.ceil(n - 0.02));

const KINDS: Record<ImageType, [says: string, ending: string]> = { png: ["PNG", "png"], jpeg: ["JPEG", "jpg"], gif: ["GIF", "gif"], webp: ["WebP", "webp"] };
export const typeWord = (t: ImageType) => KINDS[t][0];
/** The name of the saved file: the label, with the ending its bytes call for whatever the program said. */
export function fileName(name: string, type: ImageType): string {
  const stem = name.replace(/\.[^.]*$/, "").replace(/[<>:"|?*]/g, "").replace(/^\.+/, "").trim();
  return `${stem || "picture"}.${KINDS[type][1]}`;
}
export const spoken = (p: { name: string; width: number; height: number }) => ["Picture", p.name, `${p.width} by ${p.height}`].filter(Boolean).join(", ");
export const weight = (bytes: number) => (bytes < 1024 ? `${bytes} ${bytes === 1 ? "byte" : "bytes"}` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const BEL = 7, ESC = 27, ST = 92;
/**
 * The host keeps the last megabyte a session printed, and a new window starts there. When that is in the middle of a picture (or of
 * any other sequence with text in it), its rest would be printed as thousands of letters. This takes such a rest off the start: a
 * run with no space and no line break that ends as only a sequence can end. Everything else goes through as it is.
 */
export class CutStart {
  private on = false;
  /** The next bytes are the start of a replay. */
  begin(): void { this.on = true; }
  /** How many bytes at the start of this chunk to leave out. */
  skip(b: Uint8Array): number {
    if (!this.on || !b.length) return 0;
    let i = 0;
    while (i < b.length && b[i]! > 32 && b[i]! < 127) i++;
    if (i === b.length) { // no end yet: only a run too long to be a word is taken for one
      if (this.inside || i >= 4096) { this.inside = true; return i; }
      this.on = false;
      return 0;
    }
    const inside = this.inside;
    this.on = this.inside = false;
    if (!inside && i < 64) return 0; // a word and a bell, as a program may well start with
    if (b[i] === BEL) return i + 1;
    if (b[i] === ESC && b[i + 1] === ST) return i + 2;
    return inside && b[i] === ESC && i + 1 === b.length ? i : 0;
  }
  private inside = false;
}
