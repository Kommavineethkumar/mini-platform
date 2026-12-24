// Makes a small square photo of a picture, in this window: what a camera writes into a file, like the place it was taken, stays
// behind, and nothing is sent anywhere. A picture is known by its bytes, so a file that lies about its kind changes nothing, and
// an SVG, which can hold more than a picture, is never opened.
import { kindOf, PHOTO_BYTES, PHOTO_SIDE, type PictureKind, readHead, squareOf } from "../core/photo";

/** What the file button offers. */
export const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,.heic,.heif";
/** The largest picture opened, and the most of it as pixels: a phone's largest photos fit. */
const FILE_MOST = 30 * 1024 * 1024;
const PIXELS_MOST = 110_000_000;
/** Tried in order until the photo is light enough. */
const STEPS = [[PHOTO_SIDE, 0.86], [PHOTO_SIDE, 0.7], [PHOTO_SIDE, 0.5], [192, 0.6], [128, 0.6]] as const;

/** Its message is a sentence for the person. */
export class PhotoProblem extends Error {}
const TOO_LARGE = "This picture is too large to open here. Choose a smaller one.";

type Source = { image: CanvasImageSource; width: number; height: number; done: () => void };

/** The picture as this window reads it, turned the way it was taken. Of a moving one, the first frame. */
async function open(bytes: Uint8Array<ArrayBuffer>, kind: PictureKind): Promise<Source> {
  const blob = new Blob([bytes], { type: `image/${kind}` });
  try {
    const b = await createImageBitmap(blob, { imageOrientation: "from-image" });
    return { image: b, width: b.width, height: b.height, done: () => b.close() };
  } catch { /* an <img> reads some kinds that this does not, like HEIC on a Mac */ }
  const url = URL.createObjectURL(blob), img = new Image(), done = () => URL.revokeObjectURL(url);
  const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = url; });
  if (read && img.naturalWidth && img.naturalHeight) return { image: img, width: img.naturalWidth, height: img.naturalHeight, done };
  done();
  throw new PhotoProblem(kind === "heic" ? "HEIC photos cannot be opened here. Save it as a JPEG or PNG, then choose that." : "This picture cannot be opened. It may be damaged, so try another one.");
}

function draw({ image, width, height }: Source, side: number): HTMLCanvasElement {
  const from = squareOf(width, height), canvas = document.createElement("canvas"), to = Math.max(1, Math.min(side, from.side));
  canvas.width = to;
  canvas.height = to;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoProblem("Mini could not make a photo of this picture. Try again.");
  ctx.fillStyle = "white"; // the see-through parts of a cut-out picture: a JPEG has none, and they must not turn black
  ctx.fillRect(0, 0, to, to);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, from.x, from.y, from.side, from.side, 0, 0, to, to);
  return canvas;
}

/** False once this window has answered a WebP with another kind, as Safari's engine does. */
let webp = true;
async function encode(canvas: HTMLCanvasElement, quality: number, jpeg = !webp): Promise<{ kind: "webp" | "jpeg"; bytes: Uint8Array<ArrayBuffer> } | null> {
  const want = jpeg ? "jpeg" : "webp";
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, `image/${want}`, quality));
  const bytes = blob && new Uint8Array(await blob.arrayBuffer());
  if (bytes && kindOf(bytes) === want) return { kind: want, bytes };
  if (jpeg) return null;
  webp = false;
  return encode(canvas, quality, true);
}

function addressOf(kind: string, bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return `data:image/${kind};base64,${btoa(parts.join(""))}`;
}

/** The photo that is kept of a picture: a square of at most 256 pixels and 40 KB, as an <img> takes it. Throws a `PhotoProblem`. */
export async function drawPhoto(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (bytes.length > FILE_MOST) throw new PhotoProblem(TOO_LARGE);
  const kind = kindOf(bytes);
  if (!kind) throw new PhotoProblem("That is not a picture People can keep. Choose a PNG, JPEG, WebP, GIF or HEIC file.");
  const head = readHead(bytes);
  if (head && head.width * head.height > PIXELS_MOST) throw new PhotoProblem(TOO_LARGE);
  const from = await open(bytes, kind);
  try {
    for (const [side, quality] of STEPS) {
      const made = await encode(draw(from, side), quality);
      if (made && made.bytes.length <= PHOTO_BYTES) return addressOf(made.kind, made.bytes);
    }
  } finally { from.done(); }
  throw new PhotoProblem("Mini could not make a photo of this picture. Try another one.");
}

export async function photoOfFile(file: File): Promise<string> {
  // Asked before it is read, so that a film dropped by mistake is not.
  if (file.size > FILE_MOST) throw new PhotoProblem(TOO_LARGE);
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch { throw new PhotoProblem("The picture could not be opened. Check that it is still where it was, then choose it again."); }
  return drawPhoto(bytes);
}

/** A kept photo as a JPEG, the one kind that every contacts app reads. A photo that cannot be opened is null. */
export async function asJpeg(photo: string): Promise<string | null> {
  if (photo.startsWith("data:image/jpeg")) return photo;
  const img = new Image();
  const read = await new Promise<boolean>((ok) => { img.onload = () => ok(true); img.onerror = () => ok(false); img.src = photo; });
  if (!read || !img.naturalWidth) return null;
  const made = await encode(draw({ image: img, width: img.naturalWidth, height: img.naturalHeight, done: () => {} }, PHOTO_SIDE), 0.86, true);
  return made && addressOf(made.kind, made.bytes);
}

/** Files that say they are a picture, by kind or by name. What they are is asked of their bytes. */
export const saysPicture = (f: File): boolean => (f.type ? f.type.startsWith("image/") : /\.(png|jpe?g|webp|gif|hei[cf])$/i.test(f.name));
