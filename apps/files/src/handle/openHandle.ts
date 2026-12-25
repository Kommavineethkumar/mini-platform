// Files opened with a file's handle (`{ ref }` in the view's params: the way back of a note, a task or an event). It shows the file
// where it is now. One it does not know is said plainly, without what it was called or where it was.
import { mini } from "@mini/sdk";
import type { ShowTarget } from "../showFile";
import type { Found } from "./handles";
import { fileRef } from "./ref";

export const UNKNOWN_FILE = "This file is on another computer, or was removed.";

const refIn = (params: unknown): unknown => (params as { ref?: unknown } | null | undefined)?.ref;
/** The view was opened to show a file by its handle. */
export const isHandleAsked = (params: unknown): boolean => typeof refIn(params) === "string";

export function targetOf(found: Found | undefined): ShowTarget {
  if (found?.state === "trash") return { problem: `“${found.name}” is in Trash. Open Trash in the More menu to put it back.` };
  if (found?.state !== "here") return { problem: UNKNOWN_FILE };
  return found.kind === "dir" ? { folder: found.path } : { path: found.path, show: true };
}

/**
 * Opens what a view's params name by a handle, and says whether they did. Only the newest is answered, and none after a workspace
 * switch or once `gone`.
 */
export function handleOpener(find: (ref: string) => Promise<{ found?: Found }>, show: (target: ShowTarget) => void, gone: () => boolean): (params: unknown) => boolean {
  let asked = 0;
  return (params) => {
    const said = refIn(params);
    if (typeof said !== "string") return false;
    const ask = ++asked, workspace = mini.context?.workspace, ref = fileRef(said);
    const answer = (target: ShowTarget) => { if (ask === asked && !gone() && workspace === mini.context?.workspace) show(target); };
    void (ref ? find(ref) : Promise.resolve({})).then(({ found }: { found?: Found }) => answer(targetOf(found)), () => answer({ problem: "Files could not look up that link. Try it again." }));
    return true;
  };
}
