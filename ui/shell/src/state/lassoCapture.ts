// Lasso region capture (docs/superpowers/specs/2026-11-26-lasso-design.md, part 5): the person drags a rectangle over the window,
// the app frame under it is asked for a picture of that area (`lasso.capture`, answered with `mini.ui.onCaptureArea`), and the Lasso
// panel opens on the picture. The maths and the checks on what an app answers are pure; the side effects go through `CaptureDeps`.
import { signal } from "@preact/signals";
import { callFrame, frameById } from "../frame/bridge";
import { visibleFrames } from "./frames";
import { appById, toast } from "./store";
import { closeLasso, lassoPrefs, openLassoWith, type Box } from "./lasso";

/** Smallest area worth a picture, in CSS pixels per side; a click or a twitch is not a drag. */
export const MIN_SIDE = 12;
/** The biggest picture taken, decoded. Below what the Agent takes (apps/agent/src/ui/images.ts MAX_IMAGE_BYTES, 4 MiB) with room for the intent's JSON. */
export const MAX_CAPTURE_BYTES = 3 * 1024 * 1024;
/** How long an app has to answer. A screenshot of a page takes a moment, not half a minute. */
export const CAPTURE_TIMEOUT_MS = 10_000;
export const CAPTURE_COMMAND = "lasso.capture";
const IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface Point { x: number; y: number }
export interface Size { w: number; h: number }

/** The rectangle between two corners, whichever way it was dragged. */
export function normalizeRect(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** The part of `r` inside the viewport (empty at the edge when it is all outside). */
export function clampRect(r: Box, vp: Size): Box {
  const x0 = Math.min(Math.max(r.x, 0), vp.w), y0 = Math.min(Math.max(r.y, 0), vp.h);
  const x1 = Math.min(Math.max(r.x + r.w, 0), vp.w), y1 = Math.min(Math.max(r.y + r.h, 0), vp.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const bigEnough = (r: Box, min = MIN_SIDE): boolean => r.w >= min && r.h >= min;

// The same choice from the keyboard: a box to start from, then the arrow keys. The area could only be dragged before.

/** How far one press of an arrow key moves or sizes the box, CSS pixels. */
export const KEY_STEP = 16;

/** Where the keyboard starts: the middle half of `area` (the app in front, or the window when there is none). */
export function startBox(area: Box, vp: Size): Box {
  const seen = clampRect(area, vp), in_ = bigEnough(seen) ? seen : { x: 0, y: 0, ...vp };
  return { x: Math.round(in_.x + in_.w / 4), y: Math.round(in_.y + in_.h / 4), w: Math.round(in_.w / 2), h: Math.round(in_.h / 2) };
}

/** The box after an arrow key: moved, or with `size` its right and bottom edges are. Always inside the window and worth a picture; null for any other key. */
export function nudgeBox(r: Box, key: string, size: boolean, vp: Size): Box | null {
  const dx = key === "ArrowLeft" ? -KEY_STEP : key === "ArrowRight" ? KEY_STEP : 0, dy = key === "ArrowUp" ? -KEY_STEP : key === "ArrowDown" ? KEY_STEP : 0;
  if (!dx && !dy) return null;
  const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
  return size ? { ...r, w: within(r.w + dx, MIN_SIDE, vp.w - r.x), h: within(r.h + dy, MIN_SIDE, vp.h - r.y) }
    : { ...r, x: within(r.x + dx, 0, vp.w - r.w), y: within(r.y + dy, 0, vp.h - r.h) };
}

export interface FrameBox { id: string; box: Box }

/** The frame holding the rectangle's centre; where frames overlap (a pane over a pane) the smaller one, which is the one on top. */
export function frameUnder(r: Box, frames: readonly FrameBox[]): FrameBox | undefined {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  let best: FrameBox | undefined;
  for (const f of frames) {
    const b = f.box;
    if (cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h) continue;
    if (!best || b.w * b.h < best.box.w * best.box.h) best = f;
  }
  return best;
}

/**
 * A shell rectangle in the frame's own viewport: the inverse of `toShellRect` (state/lasso.ts). `frame` is the iframe's bounding box,
 * `layout` its layout size (their ratio is any zoom the shell puts on it). Cut to the frame, so a drag past its edge asks for what shows.
 */
export function toFrameRect(frame: { left: number; top: number; width: number; height: number }, layout: Size, r: Box): Box {
  const sx = layout.w > 0 && frame.width > 0 ? frame.width / layout.w : 1, sy = layout.h > 0 && frame.height > 0 ? frame.height / layout.h : 1;
  const x0 = Math.min(Math.max(r.x, frame.left), frame.left + frame.width), y0 = Math.min(Math.max(r.y, frame.top), frame.top + frame.height);
  const x1 = Math.min(Math.max(r.x + r.w, frame.left), frame.left + frame.width), y1 = Math.min(Math.max(r.y + r.h, frame.top), frame.top + frame.height);
  return { x: (x0 - frame.left) / sx, y: (y0 - frame.top) / sy, w: (x1 - x0) / sx, h: (y1 - y0) / sy };
}

export interface CapturedImage { mediaType: string; data: string }
export type CaptureCheck = { ok: true; image: CapturedImage } | { ok: false; reason: "none" | "invalid" | "toolarge" };

/** Decoded size of a base64 payload. */
export const base64Size = (b64: string): number => Math.max(0, Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0));

/** What an app answered, as untrusted input: a media type we take, base64 that is well-formed (no `data:` prefix), and a size the Agent accepts. */
export function checkCapture(out: unknown): CaptureCheck {
  if (out === null || out === undefined) return { ok: false, reason: "none" };
  if (typeof out !== "object" || Array.isArray(out)) return { ok: false, reason: "invalid" };
  const { mediaType, data } = out as { mediaType?: unknown; data?: unknown };
  if (typeof mediaType !== "string" || !IMAGE_TYPE.test(mediaType) || typeof data !== "string") return { ok: false, reason: "invalid" };
  if (data.length === 0 || data.length % 4 !== 0 || !B64.test(data)) return { ok: false, reason: "invalid" };
  if (base64Size(data) > MAX_CAPTURE_BYTES) return { ok: false, reason: "toolarge" };
  return { ok: true, image: { mediaType, data } };
}

// ---------------------------------------------------------------- running

export interface CaptureFrame { id: string; app: string; appName: string; box: Box; layout: Size }
export interface CaptureDeps {
  /** The frames showing now, in shell viewport pixels. */
  frames(): CaptureFrame[];
  /** Ask a frame for a picture; resolves with its answer or its error. */
  ask(id: string, rect: Box): Promise<{ output?: unknown; error?: { code?: string; message?: string } }>;
  toast(text: string, opts?: { icon?: string }): void;
  open: typeof openLassoWith;
}

const CANT = "This app can't share a picture of that area yet.";

/** The area was dragged: find the frame under it, ask it for the picture, and open the panel on it. Whatever goes wrong is a plain toast and nothing is left open. */
export async function captureArea(r: Box, d: CaptureDeps = captureDeps, byKeys = false): Promise<boolean> {
  const frames = d.frames();
  const hit = frameUnder(r, frames.map((f) => ({ id: f.id, box: f.box })));
  const frame = hit && frames.find((f) => f.id === hit.id);
  if (!frame) { d.toast("There is no app under that area to take a picture of.", { icon: "warn" }); return false; }
  const local = toFrameRect({ left: frame.box.x, top: frame.box.y, width: frame.box.w, height: frame.box.h }, frame.layout, r);
  if (!bigEnough(local, 1)) { d.toast("Select an area inside one app.", { icon: "warn" }); return false; }
  const ans = await d.ask(frame.id, local);
  if (ans.error) { d.toast(ans.error.code === "not_found" || ans.error.code === "unsupported" ? CANT : ans.error.code === "timeout" ? "The app took too long to share a picture. Try again." : "The app could not share a picture of that area.", { icon: "warn" }); return false; }
  const c = checkCapture(ans.output);
  if (!c.ok) {
    d.toast(c.reason === "none" ? CANT : c.reason === "toolarge" ? "That picture is too big to send. Select a smaller area." : "The app sent a picture that could not be used.", { icon: "warn" });
    return false;
  }
  d.open({ kind: "image", image: c.image, rect: r, app: frame.app, appName: frame.appName, text: "", ...(byKeys ? { byKeys } : {}) });
  return true;
}

/** The real frames and capture call (Talk and point asks pictures of the frames the same way). */
export const captureDeps: CaptureDeps = {
  frames: () => [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].flatMap((el) => {
    const id = el.dataset.item ?? "";
    const ctx = frameById(id);
    const b = el.getBoundingClientRect();
    if (!ctx || !visibleFrames.peek().has(id) || b.width <= 0 || b.height <= 0) return [];
    return [{ id, app: ctx.appId, appName: appById.value.get(ctx.appId)?.manifest.name ?? ctx.appId, box: { x: b.left, y: b.top, w: b.width, h: b.height }, layout: { w: el.offsetWidth, h: el.offsetHeight } }];
  }),
  ask: (id, rect) => {
    const ctx = frameById(id);
    return ctx ? callFrame(ctx, CAPTURE_COMMAND, { rect }, CAPTURE_TIMEOUT_MS) : Promise.resolve({ error: { code: "not_found" } });
  },
  toast: (text, opts) => { toast(text, opts); },
  open: openLassoWith,
};

// ---------------------------------------------------------------- the layer

/** True while the full-window layer is up (frame/LassoCapture.tsx). */
export const lassoCapturing = signal(false);

/** Start picking an area. False when Lasso is off. Any open panel goes first. */
export function startLassoCapture(): boolean {
  if (!lassoPrefs.peek().enabled) return false;
  closeLasso();
  lassoCapturing.value = true;
  return true;
}

export function cancelLassoCapture(): void {
  lassoCapturing.value = false;
}

/** The layer's release, or Enter (`byKeys`): the layer goes first (the page under it comes back), then the picture is asked for. */
export function finishLassoCapture(r: Box, byKeys = false): void {
  lassoCapturing.value = false;
  void captureArea(r, captureDeps, byKeys).catch(() => toast("That did not work. Try again.", { icon: "warn" }));
}
