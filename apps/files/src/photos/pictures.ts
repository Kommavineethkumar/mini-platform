// Go through photos (Labs): the pictures themselves. A photo of twelve million dots is never put into the rows: the camera's own small
// picture shows at once, a small version made here takes its place, and only the photos being looked at closely are held whole. All of it
// lives in memory, up to a limit, and is let go when the view closes. Nothing is written to the disk.
import { mini } from "@mini/sdk";
import { DRAWN, printOf, type Print } from "../copies/alike";
import { WORKSPACE } from "../policy";
import { PictureProblem } from "../previews/bytes";
import { makeQueue, pictureMime } from "../previews/pictures";
import { sideways, uprightTransform } from "../sendready/turn";
import { makeShelf } from "./bounded";
import type { Facts } from "./facts";
import { measure, type Measured } from "./measure";
import type { Photo } from "./photo";

const MB = 1024 * 1024;
/** One read, the most Mini gives at a time; and the largest photo and video that are read whole. */
const PIECE = 8 * MB;
export const LARGEST = 80 * MB, LARGEST_VIDEO = 120 * MB;
/** Small versions are made at one of these longest sides. */
const SIDES = [420, 840] as const;
const SMALL_LIMIT = 48 * MB, WHOLE_LIMIT = 90 * MB, QUICK_LIMIT = 12 * MB;
/** What sharpness is measured on: small enough to be quick, large enough that a shaken hand still shows. */
const MEASURED = 1600;

const typeOf = (photo: Photo): string => pictureMime(photo.path) ?? (/\.hei[cf]$/i.test(photo.name) ? "image/heic" : /\.jfif$/i.test(photo.name) ? "image/jpeg"
  : /\.(mp4|m4v)$/i.test(photo.name) ? "video/mp4" : /\.mov$/i.test(photo.name) ? "video/quicktime" : /\.webm$/i.test(photo.name) ? "video/webm" : "application/octet-stream");

/** Part of a file, as it is and without the detour through text. */
export async function readPart(path: string, from: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const at = `${WORKSPACE}/${path}`;
  if (typeof mini.fs.fetchBlobRange === "function") {
    const reply = await mini.fs.fetchBlobRange(at, { start: from, end: from + length - 1 });
    if (reply.ok) return new Uint8Array(await reply.arrayBuffer());
    if (reply.status === 404) throw new PictureProblem("It is no longer in this folder.");
    if (reply.status === 416) return new Uint8Array(0);
  }
  const { data } = await mini.fs.read(at, { encoding: "base64", offset: from, length }), text = atob(data), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
async function readWhole(photo: Photo, limit: number, go: () => boolean): Promise<Blob> {
  if (photo.size > limit) throw new PictureProblem(photo.kind === "video" ? "It is too large to play here." : "It is too large to show here.");
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 0; at < photo.size;) {
    if (!go()) throw new Gone();
    const part = await readPart(photo.path, at, Math.min(PIECE, photo.size - at));
    if (!part.length) break;
    parts.push(part); at += part.length;
  }
  if (!parts.length) throw new PictureProblem("The file is empty.");
  return new Blob(parts, { type: typeOf(photo) });
}
class Gone extends Error {}

type Canvas = HTMLCanvasElement;
const canvasOf = (w: number, h: number): { canvas: Canvas; ctx: CanvasRenderingContext2D } => {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new PictureProblem("There was not enough memory to draw it.");
  return { canvas, ctx };
};
/** Given back now rather than when the browser gets to it: many pictures are drawn one after another. */
const drop = (canvas: Canvas) => { canvas.width = canvas.height = 0; };
const written = (canvas: Canvas, quality: number) => new Promise<Blob>((ok, no) => canvas.toBlob((blob) => blob ? ok(blob) : no(new PictureProblem("There was not enough memory to draw it.")), "image/jpeg", quality));

const NOT_DRAWN = "Mini can't draw this kind of photo here.";
/**
 * The photo drawn upright with its longest side at most `side`. Browsers do not agree on turning a photo they are asked to make smaller,
 * so the byte that says how it is turned is set to "upright" in what is handed over, and it is turned here.
 */
async function drawn(blob: Blob, facts: Facts, side: number): Promise<{ canvas: Canvas; ctx: CanvasRenderingContext2D; w: number; h: number }> {
  const { turn, turnAt, little } = facts, swap = sideways(turn);
  const plain = turnAt === undefined || turn === 1 ? blob : new Blob([blob.slice(0, turnAt), new Uint8Array(little ? [1, 0] : [0, 1]), blob.slice(turnAt + 2)], { type: blob.type });
  const sw = swap ? facts.h : facts.w, sh = swap ? facts.w : facts.h, less = sw && sh ? Math.min(1, side / Math.max(sw, sh)) : 1;
  let bitmap: ImageBitmap;
  try {
    bitmap = sw && sh && less < 1 ? await createImageBitmap(plain, { resizeWidth: Math.max(1, Math.round(sw * less)), resizeHeight: Math.max(1, Math.round(sh * less)), resizeQuality: "medium" }) : await createImageBitmap(plain);
  } catch { throw new PictureProblem(blob.type === "image/jpeg" ? "The file may be damaged: Mini can't draw it." : NOT_DRAWN); }
  try {
    const w = swap ? bitmap.height : bitmap.width, h = swap ? bitmap.width : bitmap.height, scale = Math.min(1, side / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale)), made = canvasOf(cw, ch);
    made.ctx.fillStyle = "white";
    made.ctx.fillRect(0, 0, cw, ch);
    made.ctx.imageSmoothingQuality = "high";
    made.ctx.setTransform(...uprightTransform(turn, cw, ch));
    made.ctx.drawImage(bitmap, 0, 0, swap ? ch : cw, swap ? cw : ch);
    return { ...made, w: facts.w ?? w, h: facts.h ?? h };
  } finally { bitmap.close(); }
}

export interface Shown { url: string; blob: Blob; w: number; h: number }
const shownOf = (blob: Blob, w: number, h: number): Shown => ({ url: URL.createObjectURL(blob), blob, w, h });
export interface Pictures {
  /** The camera's own small picture, there at once or not at all. */
  quick(photo: Photo): string | undefined;
  /** The best small version there is now. */
  ready(photo: Photo): Shown | undefined;
  /** A small version for a place `need` pixels long. The answer takes the wish back. */
  small(photo: Photo, need: number, done: (shown: Shown | PictureProblem) => void): () => void;
  /** The file itself, for the large view, ready to draw. `hold` it while it is on screen. */
  whole(photo: Photo): Promise<Shown>;
  /** Drawn at up to `side`, for comparing several at once without holding all of them whole. */
  version(photo: Photo, side: number): Promise<Shown>;
  hold(photo: Photo): () => void;
  print(photo: Photo): Promise<Print | undefined>;
  measured(photo: Photo): Promise<Measured | undefined>;
  busy(): boolean;
  held(): { small: number; whole: number; quick: number; made: number };
  dispose(): void;
}

export function makePictures(factsOf: (photo: Photo) => Facts | undefined, learned: (photo: Photo, w: number, h: number) => void): Pictures {
  const revoke = (shown: Shown) => URL.revokeObjectURL(shown.url);
  const small = makeShelf<Shown>(SMALL_LIMIT, revoke), whole = makeShelf<Shown>(WHOLE_LIMIT, revoke), quick = makeShelf<Shown>(QUICK_LIMIT, revoke);
  const queue = makeQueue(3), measures = new Map<string, Promise<Measured | undefined>>(), wholes = new Map<string, Promise<Shown>>(), versions = new Map<string, Promise<Shown>>();
  let live = true, made = 0, pad: { canvas: Canvas; ctx: CanvasRenderingContext2D } | undefined;
  const go = () => live;
  const key = (photo: Photo) => `${photo.path}\n${photo.size}\n${photo.mtime}`;
  const facts = (photo: Photo): Facts => factsOf(photo) ?? { turn: 1 };
  const alive = <T>(value: T): T => { if (!live) throw new Gone(); return value; };
  const problem = (error: unknown) => error instanceof PictureProblem ? error : new PictureProblem("Files could not read it.", true);
  /** Bytes held for the large view are not read again. */
  const source = async (photo: Photo): Promise<Blob> => {
    const held = whole.get(key(photo));
    return held ? held.blob : readWhole(photo, LARGEST, go);
  };
  const putSmall = async (photo: Photo, side: number): Promise<Shown> => {
    const { canvas, w, h } = await drawn(await source(photo), facts(photo), side), blob = await written(canvas, 0.82);
    drop(canvas); alive(0); made++;
    if (w !== facts(photo).w || h !== facts(photo).h) learned(photo, w, h);
    return small.put(`${key(photo)}\n${side}`, shownOf(blob, w, h), blob.size);
  };
  const best = (photo: Photo): { shown: Shown; side: number } | undefined => {
    for (const side of [...SIDES].reverse()) { const shown = small.get(`${key(photo)}\n${side}`); if (shown) return { shown, side }; }
    return undefined;
  };
  const wants = (need: number) => SIDES.find((side) => side >= need * 0.9) ?? SIDES[1];
  return {
    quick(photo) {
      const had = quick.get(key(photo)), given = facts(photo).small;
      // One that has to be turned waits for the version drawn here.
      if (had || !given || given.turn) return had?.url;
      return quick.put(key(photo), shownOf(new Blob([given.bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }), 0, 0), given.bytes.length).url;
    },
    ready: (photo) => best(photo)?.shown,
    small(photo, need, done) {
      const side = wants(need), had = best(photo);
      if (had && had.side >= side) { done(had.shown); return () => {}; }
      let wanted = true;
      const back = queue.add(async () => {
        if (!wanted || !live) return;
        const now = best(photo);
        try { const shown = now && now.side >= side ? now.shown : await putSmall(photo, side); if (wanted) done(shown); }
        catch (error) { if (wanted && !(error instanceof Gone)) done(problem(error)); }
      });
      return () => { wanted = false; back(); };
    },
    whole(photo) {
      const id = key(photo), had = whole.get(id);
      if (had) return Promise.resolve(had);
      const under = wholes.get(id);
      if (under) return under;
      const work = (async () => {
        try {
          const blob = alive(await readWhole(photo, photo.kind === "video" ? LARGEST_VIDEO : LARGEST, go)), known = facts(photo);
          return whole.put(id, shownOf(blob, known.w ?? 0, known.h ?? 0), blob.size);
        } catch (error) { throw error instanceof Gone ? error : problem(error); }
        finally { wholes.delete(id); }
      })();
      wholes.set(id, work);
      return work;
    },
    version(photo, side) {
      const id = `${key(photo)}\n${side}`, had = whole.get(id), under = versions.get(id);
      if (had) return Promise.resolve(had);
      if (under) return under;
      const work = (async () => {
        try {
          const { canvas, w, h } = await drawn(await source(photo), facts(photo), side), blob = await written(canvas, 0.92);
          drop(canvas); alive(0);
          return whole.put(id, shownOf(blob, w, h), blob.size);
        } catch (error) { throw error instanceof Gone ? error : problem(error); }
        finally { versions.delete(id); }
      })();
      versions.set(id, work);
      return work;
    },
    hold(photo) { const id = key(photo), frees = [whole.hold(id), ...SIDES.map((side) => small.hold(`${id}\n${side}`))]; return () => { for (const free of frees) free(); }; },
    async print(photo) {
      const given = facts(photo).small, known = facts(photo);
      try {
        // As it is stored, turned or not: a print is only ever held against one of the same shape.
        const blob = given ? new Blob([given.bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }) : (best(photo)?.shown ?? await putSmall(photo, SIDES[0])).blob;
        const bitmap = await createImageBitmap(blob, { resizeWidth: DRAWN, resizeHeight: DRAWN, resizeQuality: "medium" });
        if (!live) { bitmap.close(); return undefined; }
        pad ??= canvasOf(DRAWN, DRAWN);
        pad.ctx.drawImage(bitmap, 0, 0, DRAWN, DRAWN);
        bitmap.close();
        return printOf(pad.ctx.getImageData(0, 0, DRAWN, DRAWN).data, known.w ?? 0, known.h ?? 0);
      } catch { return undefined; }
    },
    measured(photo) {
      const id = key(photo), had = measures.get(id);
      if (had) return had;
      const work = (async () => {
        try {
          const { canvas, ctx } = await drawn(await source(photo), facts(photo), MEASURED), { width, height } = canvas, found = measure(ctx.getImageData(0, 0, width, height).data, width, height);
          drop(canvas);
          return found;
        } catch { return undefined; }
      })();
      measures.set(id, work);
      return work;
    },
    busy: () => queue.running > 0 || queue.waiting > 0,
    held: () => ({ small: small.bytes, whole: whole.bytes, quick: quick.bytes, made }),
    dispose() { live = false; small.clear(); whole.clear(); quick.clear(); measures.clear(); },
  };
}
