// Crop and resize a picture (Labs): the whole picture, read through Mini in pieces, and what has to be known about it first.
import { mini } from "@mini/sdk";
import { formatBytes } from "../core";
import { pathSafety, WORKSPACE } from "../policy";
import { PictureProblem } from "../previews/bytes";
import { pictureMime } from "../previews/pictures";
import { moves, saysPlace, typeOf } from "./inspect";
import { MOST_BYTES, tooManyPixels, type Dims } from "./model";

const PIECE = 8 * 1024 * 1024;

export interface Loaded {
  /** Drawn the way the camera held it: the browser turns it by the camera's own note. */
  image: HTMLImageElement; dims: Dims; bytes: number; type: string;
  place: boolean; moves: boolean;
  letGo: () => void;
}

async function readAll(path: string, workspace: string | undefined, live: () => boolean, progress: (part: number) => void): Promise<Uint8Array<ArrayBuffer>[]> {
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  for (let at = 0, size: number | undefined; ;) {
    const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset: at, length: PIECE });
    if (!live()) return [];
    if (workspace !== mini.context?.workspace) throw new PictureProblem("The workspace changed. Open the picture again.");
    if (got.size > MOST_BYTES) throw new PictureProblem(`It is ${formatBytes(got.size)}. Files can edit pictures of up to ${MOST_BYTES / 1024 / 1024} MB.`);
    if (size !== undefined && size !== got.size) throw new PictureProblem("It changed while Files was reading it.", true);
    size = got.size;
    const text = atob(got.data), bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    pieces.push(bytes);
    at += bytes.length;
    progress(size ? at / size : 1);
    if (at >= size) return pieces;
    // It ended before its size: half a picture would open, and its copy would be cut short.
    if (got.eof || !bytes.length) throw new PictureProblem("It changed while Files was reading it.", true);
  }
}

/** Read and open the picture at `path`. Nothing comes back once `live` says it is no longer wanted. */
export async function loadPicture(path: string, live: () => boolean, progress: (part: number) => void): Promise<Loaded | undefined> {
  const safety = pathSafety(path), workspace = mini.context?.workspace;
  if (safety.blocked) throw new PictureProblem(safety.reason ?? "This path is blocked.");
  let pieces: Uint8Array<ArrayBuffer>[];
  try { pieces = await readAll(path, workspace, live, progress); }
  catch (e) {
    if (e instanceof PictureProblem) throw e;
    const { code, message } = (e ?? {}) as { code?: string; message?: string };
    throw new PictureProblem(code === "not_found" ? "It is no longer in this folder." : message ? `Mini could not read it: ${message}` : "Mini could not read it.", code !== "not_found");
  }
  if (!live()) return undefined;
  const whole = new Blob(pieces), bytes = whole.size;
  if (!bytes) throw new PictureProblem("The file is empty.");
  const all = pieces.length === 1 && pieces[0] ? pieces[0] : new Uint8Array(await whole.arrayBuffer());
  const type = typeOf(all) ?? pictureMime(path) ?? "", url = URL.createObjectURL(whole.slice(0, bytes, type));
  const image = new Image();
  const letGo = () => { image.removeAttribute("src"); URL.revokeObjectURL(url); };
  try {
    // Its size is known before its pixels are taken into memory, so one that is too large is refused first.
    await new Promise<void>((ok, no) => { image.onload = () => ok(); image.onerror = no; image.src = url; }).catch(() => { throw new PictureProblem("The file may be damaged, or in a format Mini can't draw."); });
    const dims = { w: image.naturalWidth, h: image.naturalHeight };
    if (!dims.w || !dims.h) throw new PictureProblem("Files could not tell how large this picture is.");
    const large = tooManyPixels(dims);
    if (large) throw new PictureProblem(large);
    if (!live()) { letGo(); return undefined; }
    return { image, dims, bytes, type, place: saysPlace(all), moves: moves(all), letGo };
  } catch (e) { letGo(); throw e; }
}
