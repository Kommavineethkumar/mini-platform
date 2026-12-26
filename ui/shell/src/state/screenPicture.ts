// A picture of the person's screen for the menu bar's box. The desktop takes it, only when the person presses for it
// (crates/mini-desktop/src/screen_picture.rs), and hands it to the menu bar window, which shows it beside the words. Nothing here
// sends it: it goes with the next message, or not at all.
//
//   menu bar → desktop   {type:"menubar.picture", what}   {type:"menubar.picture.settings"}
//   desktop → menu bar   __MINI_SHELL__.menubarPictures(["window", …])   what this computer can take
//                        __MINI_SHELL__.menubarPicture({ok:true, what, mime, data} | {ok:false, what, reason})
import { signal } from "@preact/signals";
import { postDesktop } from "./popWindows";

/** One window or a part of the screen, which the person points at, or the whole screen the menu bar window is on. */
export type PictureWant = "window" | "area" | "screen";
const WANTS: readonly PictureWant[] = ["window", "area", "screen"];
export type PictureRefusal = "not_allowed" | "too_large" | "failed";
export type PictureAnswer = { ok: true; blob: Blob } | { ok: false; reason: PictureRefusal };

/** What this computer can take. Empty until the desktop says, and where it cannot: the box then offers nothing. */
export const pictureOffers = signal<readonly PictureWant[]>([]);
/** One was asked for and has not come back: the window steps aside meanwhile, and returns to the view it left. */
export const picturePending = signal(false);
/** What came back, until the box takes it. */
export const pictureAnswer = signal<PictureAnswer | null>(null);

export function takePicture(what: PictureWant): void {
  if (!pictureOffers.peek().includes(what)) return;
  pictureAnswer.value = null;
  picturePending.value = true;
  postDesktop({ type: "menubar.picture", what });
}
/** Where macOS lets Mini see the screen. */
export const openPictureSettings = () => postDesktop({ type: "menubar.picture.settings" });

export function receiveMenubarPictures(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  pictureOffers.value = WANTS.filter((w) => raw.includes(w));
  return true;
}

/** A picture nobody here asked for (the page was rebuilt, or Mini was locked meanwhile) is dropped. */
export function receiveMenubarPicture(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || !picturePending.peek()) return false;
  picturePending.value = false;
  const { ok, mime, data, reason } = raw as Record<string, unknown>;
  if (ok === true) {
    const blob = (mime === "image/jpeg" || mime === "image/png") && typeof data === "string" ? blobOf(data, mime) : null;
    pictureAnswer.value = blob ? { ok: true, blob } : { ok: false, reason: "failed" };
  } else if (reason !== "cancelled") {
    pictureAnswer.value = { ok: false, reason: reason === "not_allowed" || reason === "too_large" ? reason : "failed" };
  }
  return true;
}

/** Mini was locked: a picture on its way is not wanted any more. */
export function forgetPicture(): void {
  picturePending.value = false;
  pictureAnswer.value = null;
}

function blobOf(b64: string, type: string): Blob | null {
  try {
    const s = atob(b64), bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes.length ? new Blob([bytes], { type }) : null;
  } catch { return null; }
}
