// A note's pictures through Mini: kept and read by the Files app (`files.picture.keep.v1`, `files.picture.read.v1`), which
// alone touches the disk. Notes only ever names a path; Files checks it.
import { mini } from "@mini/sdk";
import { labSwitchOn } from "../labSwitch";
import { isDrawing, picturesOf, pictureTypeOf, type PictureType } from "./model";

/** Why a picture was not kept or cannot be shown, in words for the person as they are. */
export class PictureProblem extends Error {
  /** `here: false`: the picture is not on this device, which is no fault. `retry`: another try may do. `every`: no other picture would be kept either. */
  constructor(message: string, readonly retry = true, readonly here = true, readonly every = false) { super(message); }
}

const NO_FILES = "Pictures are kept by the Files app, which is not installed or is switched off here. Add it in the Library, then try again.";
const TOO_LARGE = "It is larger than 10 MB, the most a picture in a note can be.";
/** The most Files keeps (its own rule, asked for here so that a larger one is not sent at all). */
const MOST = 10 * 1024 * 1024;

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: { code?: string; message?: string } };

function problem(e: unknown, reading: boolean): PictureProblem {
  if (e instanceof PictureProblem) return e;
  const { code, message = "", detail } = (e ?? {}) as { code?: string; message?: string; detail?: { reason?: string } };
  // Two things are "not found": the action (no Files) and the picture.
  if (code === "not_found" && /installed app/i.test(message)) return new PictureProblem(NO_FILES, true, true, true);
  if (reading && (code === "not_found" || detail?.reason === "no_workspace_folder")) return new PictureProblem("This picture is not on this device", false, false);
  if (detail?.reason === "no_workspace_folder") return new PictureProblem("This workspace has no folder on this computer to keep pictures in. Choose one in Settings › Accounts › Workspaces.", true, true, true);
  if (code === "denied_by_rule") return new PictureProblem("One of your rules blocks this. You can change it in Settings, under Trust.", true, true, true);
  if (code === "request_denied") return new PictureProblem("You said no, so nothing was kept.", true, true, true);
  if (code === "request_expired" || code === "timeout") return new PictureProblem("Nobody answered in time. Try again.", true, true, true);
  const said = message.replace(/^(Error|worker_error):\s*/i, "").trim();
  return new PictureProblem(said || "Something went wrong. Try again.");
}

/**
 * One call to Files, waiting for the person's OK when their own rules ask for one. It goes through the capability route, as
 * `mini.call` takes at most 2 MB and a screenshot is often more.
 */
export async function files(action: string, input: unknown): Promise<unknown> {
  for (;;) {
    const r = await mini.cap<Answer>("actions.invoke", "invoke", { action, input, waitMs: 0 });
    if (r.status === "ok") return r.output;
    if (r.status === "denied" || !r.request) throw Object.assign(new Error(r.status === "denied" ? r.error?.message : ""), { code: r.status === "denied" ? r.error?.code : "timeout" });
    let state = "pending";
    while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw Object.assign(new Error(""), { code: state === "denied" ? "request_denied" : "request_expired" });
  }
}

export const base64Of = (blob: Blob): Promise<string> => new Promise((ok, no) => {
  const reader = new FileReader();
  reader.onload = () => { const url = String(reader.result); ok(url.slice(url.indexOf(",") + 1)); };
  reader.onerror = () => no(new PictureProblem("Mini could not read this picture."));
  reader.readAsDataURL(blob);
});

/** A picture of a kind Files does not keep (a phone's HEIC, an AVIF), drawn again as a JPEG where this window can draw it. */
async function redrawn(file: Blob): Promise<Blob | null> {
  if (file.type === "image/svg+xml" || typeof createImageBitmap !== "function") return null;
  try {
    const full = await createImageBitmap(file), canvas = document.createElement("canvas");
    canvas.width = full.width; canvas.height = full.height;
    canvas.getContext("2d")?.drawImage(full, 0, 0);
    full.close();
    return await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
  } catch { return null; }
}

/** Whether this window can make a kind Files keeps out of `file`. */
export const canRedraw = async (file: Blob): Promise<boolean> => !!await redrawn(file);

/** Keep `file` in the workspace's Pictures folder as `name`. Answers its path there, and what was kept. Throws a `PictureProblem`. */
export async function keepPicture(file: Blob, name: string): Promise<{ path: string; blob: Blob }> {
  try {
    const typeOf = async (b: Blob): Promise<PictureType | null> => pictureTypeOf(new Uint8Array(await b.slice(0, 12).arrayBuffer()));
    let blob = file, mediaType = await typeOf(file);
    if (!mediaType) {
      const again = await redrawn(file);
      mediaType = again && await typeOf(again);
      if (!again || !mediaType) throw new PictureProblem("Notes can keep PNG, JPEG, WebP and GIF pictures. This is another kind.", false);
      blob = again;
    }
    if (blob.size > MOST) throw new PictureProblem(TOO_LARGE, false);
    const out = await files("files.picture.keep.v1", { name, mediaType, data: await base64Of(blob) }) as { path?: unknown } | null;
    if (typeof out?.path !== "string") throw new PictureProblem("Files answered something Notes cannot read.");
    return { path: out.path, blob: blob.type === mediaType ? blob : new Blob([blob], { type: mediaType }) };
  } catch (e) { throw problem(e, false); }
}

/** The bytes of the picture at `path`. Throws a `PictureProblem`. */
export async function readPicture(path: string): Promise<{ data: string; mediaType: PictureType }> {
  try {
    const out = await files("files.picture.read.v1", { path }) as { data?: unknown; mediaType?: unknown } | null;
    if (typeof out?.data !== "string" || typeof out.mediaType !== "string" || !/^image\/(png|jpeg|webp|gif)$/.test(out.mediaType)) throw new PictureProblem("Files answered something Notes cannot read.");
    return { data: out.data, mediaType: out.mediaType as PictureType };
  } catch (e) { throw problem(e, true); }
}

/** What an exported web page may hold of pictures, together: it is one file, to be mailed or opened anywhere. */
const PAGE_MOST = 25 * 1024 * 1024;
/** The pictures a note shows (its drawings; all of them with "Pictures in notes") as `data:` addresses by path, for a web page that stands alone. Those that cannot be read, or do not fit, are left out. */
export async function picturesForPage(text: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let size = 0;
  const all = labSwitchOn("labsPictures");
  for (const { path } of picturesOf(text)) {
    if (!all && !isDrawing(path)) continue;
    const read = await readPicture(path).catch(() => null);
    if (!read || size + read.data.length > PAGE_MOST) continue;
    size += read.data.length;
    out.set(path, `data:${read.mediaType};base64,${read.data}`);
  }
  return out;
}
