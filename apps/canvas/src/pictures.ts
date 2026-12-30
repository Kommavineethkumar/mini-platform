// Pictures on the board. A picture is a rectangle with a small copy of it in one optional field, `picture` (model.ts), and its caption
// as the shape's text: a build that does not know the field keeps it and draws the box with the caption. The copy is pixels only and
// small (`@mini/sdk/picture`, 24,000 characters), so a board can hold many and one shape stays well inside a room entry. The picture
// itself stays where it is, and the shape's `source` (shapeSource.ts) opens it again: the file in Files, the page, the PDF's page.
//
// Read strictly (`pictureOf`): a malformed copy is no picture, and the shape is drawn as the rectangle it is.
import { isSmallPicture, PICTURE_KEPT, pictureName, type SmallPicture } from "@mini/sdk/picture";
import type { SourceRef } from "@mini/sdk";
import { COLLAB_LIMITS } from "@mini/types";
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { isOutlined, type BoxShape, type Doc, type Rect, type Shape, type ShapeId } from "./model";

export const PICTURE_KIND = "rect";
/** The strip under a picture that holds its caption, and how large the caption is. */
export const CAPTION_H = 30;
export const CAPTION_SIZE = 13;
/** How large a picture lands, at most. The person can make it any size. */
const LANDS = { w: 360, h: 360, min: 96 };
/** The most pictures one paste or drop puts down. */
export const PICTURES_MAX = 12;
const CAPTION_MAX = 120;

const read = new WeakMap<object, SmallPicture | null>();
/** The picture a shape carries, or null. */
export function pictureOf(s: Shape | undefined): SmallPicture | null {
  if (!isOutlined(s) || !s.picture || typeof s.picture !== "object") return null;
  const known = read.get(s.picture);
  if (known !== undefined) return known;
  const p = isSmallPicture(s.picture, PICTURE_KEPT) ? s.picture : null;
  read.set(s.picture, p);
  return p;
}

/** Where the pixels go in a box: as large as fits above the caption, in the middle, never stretched. */
export function pictureRect(p: Pick<SmallPicture, "w" | "h">, box: { w: number; h: number }, caption: boolean): Rect {
  const h = Math.max(1, box.h - (caption && box.h > CAPTION_H * 2 ? CAPTION_H : 0));
  const k = Math.min(box.w / p.w, h / p.h), w = p.w * k, tall = p.h * k;
  return { x: (box.w - w) / 2, y: (h - tall) / 2, w, h: tall };
}

/** The size a picture lands at, with room for its caption. */
export function pictureSize(p: Pick<SmallPicture, "w" | "h">, caption: boolean): { w: number; h: number } {
  const k = Math.min(LANDS.w / p.w, LANDS.h / p.h, 1);
  return { w: Math.round(Math.max(LANDS.min, p.w * k)), h: Math.round(Math.max(LANDS.min, p.h * k)) + (caption ? CAPTION_H : 0) };
}

/** A caption: one line, and never a file's ending. */
export const captionOf = (title: string): string => {
  const t = pictureName(title);
  return t.length > CAPTION_MAX ? `${t.slice(0, CAPTION_MAX - 1).trimEnd()}…` : t;
};

/** The caption of a pasted or dropped file: none for the names a screenshot or a copy gets from the system. */
export const pastedCaption = (name: string): string => {
  const c = captionOf(name);
  return /^(?:image|img|photo|picture|screenshot|screen shot|pasted|clipboard|untitled|unknown|blob|dsc|pxl)(?:[\s_\-.:,]*(?:\d+|at|am|pm|copy|from|\(\d+\)))*$/i.test(c) ? "" : c;
};

/** What a picture's shape has beside its place. */
export const pictureLook = (p: SmallPicture, caption: string, source: SourceRef | null = null) => ({
  kind: PICTURE_KIND, fill: "neutral", stroke: "none", text: caption, picture: p, ...(source ? { source } : {}),
} as const);

/** Pictures pasted or dropped, side by side, made ready beside the board as a copy is (boardClipboard.ts). */
export function pictureCards(pics: readonly { picture: SmallPicture; caption: string }[]): CopiedShapes {
  const doc = new Map<ShapeId, Shape>(), top: ShapeId[] = [];
  let x = 0, pos = between(null, null);
  pics.forEach(({ picture, caption }, i) => {
    const size = pictureSize(picture, !!caption), id: ShapeId = `c:${i + 1}`;
    top.push(id);
    doc.set(id, { ...pictureLook(picture, caption), parent: { id: "root", pos }, x, y: 0, ...size, rot: 0 } satisfies BoxShape);
    x += size.w + 24; pos = between(pos, null);
  });
  return { doc, top };
}
/** Any picture is tried: a Mac opens a phone's HEIC photo and a TIFF, and another computer may not. What does not open is said by name.
 *  An SVG is a board saved by another tool (bring/read.ts). */
const PICTURE = /^image\/(?!svg)/;
/** Pictures some systems give no type. */
const PICTURE_NAME = /\.(?:heic|heif|tiff?|avif|jxl)$/i;
const isPicture = (f: { type: string; name?: string }): boolean => (f.type ? PICTURE.test(f.type) : PICTURE_NAME.test(f.name ?? ""));
/**
 * Whether a drag can hold picture files, asked while it is still over the board. Its files name their type then in some engines;
 * WebKit says only "Files" and nothing else, so that drag is taken and looked at when it lands. A file with an address beside it,
 * or one that is known to be something else, is left alone.
 */
export function mayHoldPictures(d: { types: readonly string[]; items?: ArrayLike<{ kind: string; type: string }> | null; files?: ArrayLike<File> | null }): boolean {
  if (!d.types.includes("Files")) return false;
  const known = [...Array.from(d.items ?? []).filter((i) => i.kind === "file"), ...Array.from(d.files ?? [])];
  return known.length ? known.some(isPicture) : d.types.length === 1;
}
/** The picture files a paste or a drop carries. */
export const pictureFiles = (d: { files?: ArrayLike<File> | null } | null | undefined): File[] => (d?.files ? Array.from(d.files).filter(isPicture) : []);
/** What is said when `missed` of the `all` pictures did not open, and what to do about it. */
export function missedWords(missed: readonly string[], all: number): string {
  const [first = "", ...rest] = missed.map((n) => (n.length > 40 ? `${n.slice(0, 39).trimEnd()}…` : n) || "The picture");
  if (all === 1) return `${first} could not be opened. Save it as a PNG or JPEG, then add it again.`;
  const names = !rest.length ? first : rest.length === 1 ? `${first} and ${rest[0]}` : `${first} and ${rest.length} more`;
  return `${missed.length === all ? "None of the pictures" : `${missed.length} of ${all} pictures`} could ${missed.length === all ? "" : "not "}be opened: ${names}. Save ${rest.length ? "them as PNG or JPEG, then add them" : "it as a PNG or JPEG, then add it"} again.`;
}
export const picturesWords = (n: number): string => (n === 1 ? "The picture is on the board." : `${n} pictures are on the board.`);

// ------------------------------------------------------------------ drawing

/**
 * Pictures opened for drawing, by their address: null while one opens, false when it cannot be. The oldest go past the limit, which is
 * as many as a board can hold: with fewer, a board showing more than that opened them again and again, each in place of another.
 */
const opened = new Map<string, HTMLImageElement | null | false>();
const OPENED_MAX = COLLAB_LIMITS.roomEntries;
const waiting = new Set<() => void>();
/** Runs `draw` whenever a picture has become ready to draw. Returns what stops it. */
export function onPicture(draw: () => void): () => void { waiting.add(draw); return () => { waiting.delete(draw); }; }

function open(src: string): Promise<void> {
  if (typeof Image !== "function") { opened.set(src, false); return Promise.resolve(); }
  opened.set(src, null);
  while (opened.size > OPENED_MAX) { const [first] = opened.keys(); if (first === undefined || first === src) break; opened.delete(first); }
  const img = new Image();
  return new Promise((done) => {
    const end = (ok: boolean) => { opened.set(src, ok && img.naturalWidth > 0 ? img : false); for (const f of waiting) f(); done(); };
    img.onload = () => end(true);
    img.onerror = () => end(false);
    img.src = src;
  });
}
/** Waits until every picture of these shapes can be drawn, for an export: one that cannot be opened keeps its box. */
export async function openPictures(doc: Doc): Promise<void> {
  const srcs = new Set([...doc.values()].flatMap((s) => { const p = pictureOf(s); return p && !opened.get(p.src) ? [p.src] : []; }));
  await Promise.all([...srcs].map(open));
}

/** The picture in its box, at the origin: its own colour until it is open. Always draws something. */
export function drawPicture(g: CanvasRenderingContext2D, p: SmallPicture, box: { w: number; h: number }, caption: boolean): void {
  const r = pictureRect(p, box, caption), img = opened.get(p.src);
  if (img === undefined) void open(p.src);
  if (img) { g.imageSmoothingQuality = "high"; g.drawImage(img, r.x, r.y, r.w, r.h); return; }
  // style-ok: the picture's own colour, not the interface's.
  g.fillStyle = p.tone ?? "#8886";
  g.fillRect(r.x, r.y, r.w, r.h);
}
