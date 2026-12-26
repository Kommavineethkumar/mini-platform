// Files for the menu bar's box, picked in the system's own dialog. The desktop opens it, only when the person presses for it
// (crates/mini-desktop/src/menubar_files.rs), and hands over each file's name and bytes, never where it is. Nothing here sends them:
// they go with the next message, or not at all.
//
//   menu bar → desktop   {type:"menubar.files"}
//   desktop → menu bar   __MINI_SHELL__.menubarFiles({count})                          the dialog closed; 0 when nothing was picked
//                        __MINI_SHELL__.menubarFiles({name, data} | {name, reason})    then each file, in order
//
// On Linux, where the web view hands a page no dropped file, the desktop does: `{over}` while files are held over the window, and once
// they are let go `{count, dropped: true}` and each file, as above. Elsewhere the page has the drop itself (pages/menubar/AskBox.tsx).
import { signal } from "@preact/signals";
import { postDesktop } from "./popWindows";

export type FileRefusal = "too_large" | "unreadable" | "folder" | "too_many";
const REFUSALS: readonly FileRefusal[] = ["too_large", "unreadable", "folder", "too_many"];
export type PickedFile = { name: string; blob: Blob } | { name: string; reason: FileRefusal };

/** The dialog was asked for and not all of it has come back: the window steps aside meanwhile, and returns to the view it left. */
export const filesPending = signal(false);
/** What came back, until the box takes it. */
export const filesAnswer = signal<readonly PickedFile[] | null>(null);

/** Files are held over the window (Linux). */
export const filesOver = signal(false);

let left = 0;
let come: PickedFile[] = [];

export function pickFiles(): void {
  forgetPickedFiles();
  filesPending.value = true;
  postDesktop({ type: "menubar.files" });
}

/** Files nobody here asked for (the page was rebuilt, or Mini was locked meanwhile) are dropped. */
export function receiveMenubarFiles(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const { over, count, dropped, name, data, reason } = raw as Record<string, unknown>;
  if (typeof over === "boolean") { filesOver.value = over; return true; }
  if (typeof count === "number" && dropped === true) filesPending.value = true;
  if (!filesPending.peek()) return false;
  if (typeof count === "number") {
    left = count; come = [];
  } else {
    if (!left || typeof name !== "string") return false;
    left -= 1;
    const bytes = typeof data === "string" ? bytesOf(data) : null;
    come.push(bytes ? { name, blob: new Blob([bytes as BlobPart]) } : { name, reason: REFUSALS.find((r) => r === reason) ?? "unreadable" });
  }
  if (!left) {
    filesPending.value = false;
    if (come.length) filesAnswer.value = come;
    come = [];
  }
  return true;
}

/** Mini was locked: files on their way are not wanted any more. */
export function forgetPickedFiles(): void {
  filesPending.value = false;
  filesOver.value = false;
  filesAnswer.value = null;
  left = 0; come = [];
}

function bytesOf(b64: string): Uint8Array | null {
  try {
    const s = atob(b64), bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  } catch { return null; }
}
