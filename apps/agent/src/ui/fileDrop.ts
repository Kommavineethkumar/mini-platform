// Files dropped on a chat out of Files (CONTRACT § 5, "Files dropped on a view"; Files' More menu has the same). It is what picking a
// file by its path in "Attach files…" does, through the same read action and with the person's same rules: each file is read once
// and waits as a chip on the message being written. Nothing is sent, and the Agent can read nothing it could not read before.
//
// Pictures are not taken: that read answers with words only, and has none for a picture.
import type { MiniFiles } from "@mini/sdk";
import type { FilesAnswer, CarriedFile } from "@mini/sdk/fileDrop";
import { CHAT_BOX } from "../seams";
import type { AttachSource } from "./uiState";

/** What this needs of the controller. */
export interface FileDropController {
  subscribe(fn: () => void): () => void;
  attachSources(): AttachSource[];
  attach(src: AttachSource, path?: string): Promise<void>;
}

export const FILES_TAKEN: readonly string[] = ["file"];

/** The chat's message box, on screen. With no model chosen it is disabled: there is nothing to attach a file for yet. */
const box = (doc: Document): HTMLTextAreaElement | null => doc.querySelector<HTMLTextAreaElement>(`${CHAT_BOX} textarea:not(:disabled)`);

export function attachFiles(c: FileDropController, files: readonly CarriedFile[], doc: Document = document): FilesAnswer {
  const at = box(doc), src = c.attachSources().find((s) => s.needsPath), many = files.length > 1;
  if (!at) return { ok: false, reason: `Open a chat first, then attach the ${many ? "files" : "file"}.` };
  if (at.readOnly) return { ok: false, reason: `This chat cannot be written in now, so the ${many ? "files were" : "file was"} not attached.` };
  if (!src) return { ok: false, reason: "The Agent cannot read files in this workspace. Turn on Files in the Library, then try again." };
  // Not waited for: the box shows each read and says what could not be read. The person may be asked to allow it first.
  for (const f of files) void c.attach(src, f.path);
  at.focus();
  return { ok: true };
}

/** Take files while a chat with a message box is on screen. */
export function watchFileDrops(c: FileDropController, api: MiniFiles | undefined, doc: Document = document): () => void {
  if (!api) return () => {};
  let queued = false, over = false, stop: (() => void) | undefined;
  const look = () => {
    queued = false;
    if (over || !!box(doc) === !!stop) return;
    if (stop) { stop(); stop = undefined; }
    else stop = api.take({ says: "message", accept: FILES_TAKEN, onFiles: ({ files }) => attachFiles(c, files, doc) });
  };
  // After the view has drawn the change: which page is on screen is only known then.
  const soon = () => { if (!queued) { queued = true; setTimeout(look, 0); } };
  const off = c.subscribe(soon);
  look(); soon();
  return () => { over = true; off(); stop?.(); };
}
