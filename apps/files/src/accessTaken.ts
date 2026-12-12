// What it can touch (Labs, core setting `labs.touch`; design hub portal.html#touch, Installed mode: "Click a lit area to revoke
// it. It takes effect now; the app is told it lost access."). Since round sixty-nine the shell tells an app's open views when
// the person's own press on the map takes an area away or puts it back (`command access.changed`, fired by the SDK as
// `mini.on("access")`; the shell sends it only with that switch on). Voice reacted first (round seventy-three); Files heard it
// and went on as before, so a revoked workspace folder still showed its list, kept watching it for changes, and only said
// something when the next read failed with a raw refusal.
//
// This module is what Files makes of the word, pure so it is tested without a host. It only follows what the person did on
// the map: it never asks for access, never grants it and never changes a grant. The one thing it offers is a way to the
// app's Library page, where the person can allow it again with their own press.

/** Files' reach into the workspace folder (manifest: "Browse, read and edit files inside the active workspace"). */
export const FOLDER_CAP = "host.fs";
/** Files' own storage: recent files, bookmarks and checkpoints (manifest: "Keep your recent files and bounded file checkpoints"). */
export const STORAGE_CAP = "storage.kv";

/** The capabilities Files says something about. Any other id in a change is not Files' to explain and is left out. */
const KNOWN: readonly string[] = [FOLDER_CAP, STORAGE_CAP];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** What Files can no longer reach after `change`, given what it could not reach before. Order is stable: folder, then storage. */
export function nextTaken(prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => KNOWN.includes(c)));
  for (const c of change.lost) if (KNOWN.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return KNOWN.filter((c) => now.has(c));
}

/** True when `change` gives back the workspace folder that `prev` had lost: Files then reads the folder again. */
export const folderCameBack = (prev: readonly string[], change: AccessWord): boolean =>
  prev.includes(FOLDER_CAP) && change.back.includes(FOLDER_CAP) && !change.lost.includes(FOLDER_CAP);

export interface TakenView {
  /** "panel": nothing from the folder is shown; "banner": unsaved changes stay on screen under a warning. */
  kind: "panel" | "banner";
  title: string;
  /** Plain sentences: what was taken back, what Files stopped doing, and what still holds. */
  body: string;
}

/**
 * What Files says once the person took back its workspace folder. Undefined while it still has it. With unsaved changes the
 * editor stays on screen, because they are never dropped silently; otherwise the folder's list and preview give way to one
 * panel, so nothing read before the revoke is still shown as if Files could reach it.
 */
export function folderTakenView(taken: readonly string[], dirty: boolean): TakenView | undefined {
  if (!taken.includes(FOLDER_CAP)) return undefined;
  const stopped = "You took back Files' access to this workspace's folder, so it stopped watching the folder and shows nothing from it.";
  const again = "You can allow it again on Files' page in the Library.";
  if (dirty) return {
    kind: "banner",
    title: "Files can't reach this workspace's folder",
    body: `You took back Files' access to this workspace's folder. Your unsaved changes stay here, but they can't be saved until you allow it again on Files' page in the Library.`,
  };
  return { kind: "panel", title: "Files can't reach this workspace's folder", body: `${stopped} ${again}` };
}

/** The line Files shows while its own storage is taken back and the folder is not: what it can't keep, and what still works. */
export function storageTakenLine(taken: readonly string[]): string | undefined {
  if (!taken.includes(STORAGE_CAP) || taken.includes(FOLDER_CAP)) return undefined;
  return "You took back Files' own storage, so it can't keep recent files, bookmarks or checkpoints. Your files are not affected.";
}

/** Where "Open in Library" goes: Files' own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.files", section: "granted", n: now } };
}
