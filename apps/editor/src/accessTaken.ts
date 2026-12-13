// What it can touch (Labs, core setting `labs.touch`): since round sixty-nine the shell tells an app's open views when the
// person's own press on the map takes an area away or puts it back (`command access.changed`, fired by the SDK as
// `mini.on("access")`; the shell sends it only with that switch on, and since round seventy-one to every window). Files
// reacted first (round seventy-five, apps/files/src/accessTaken.ts); the Editor heard it and went on as before, so a revoked
// workspace folder stayed watched and Save failed with a refusal from the host.
//
// This module is what the Editor makes of the word, pure so it is tested without a host. It only follows what the person did
// on the map: it never asks for access, never grants it and never changes a grant. The one thing it offers is a way to the
// Editor's page in the Library, where the person can allow it again with their own press. Open buffers and their unsaved
// text are never touched by any of it.

/** The Editor's reach into the workspace folder (manifest: "Open and save files in your workspace folder"). */
export const FOLDER_CAP = "host.fs";
/** The Editor's own storage: open tabs, recovery copies of unsaved text, pins and the bar's Undo copy (manifest `storage.kv`). */
export const STORAGE_CAP = "storage.kv";

/** The capabilities the Editor says something about. Any other id in a change is not the Editor's to explain and is left out. */
const KNOWN: readonly string[] = [FOLDER_CAP, STORAGE_CAP];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** What the Editor can no longer reach after `change`, given what it could not reach before. Order is stable: folder, then storage. */
export function nextTaken(prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => KNOWN.includes(c)));
  for (const c of change.lost) if (KNOWN.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return KNOWN.filter((c) => now.has(c));
}

/** True when `change` gives back `cap` that `prev` had lost: the Editor then picks up where it stopped. */
export const cameBack = (prev: readonly string[], change: AccessWord, cap: string): boolean =>
  prev.includes(cap) && change.back.includes(cap) && !change.lost.includes(cap);

/** What the Editor holds back while its folder is taken: a Save, opening a file that is not open yet, or a Copy of the file in front. */
export type Held = { kind: "save" | "open" | "copy"; name: string };

export interface TakenBanner {
  title: string;
  /** Plain sentences: what still holds, what waits, and where to allow it again. */
  body: string;
  /** Why the last Save or open did nothing, when one was pressed while the folder is taken. */
  held?: string;
}

/**
 * The one banner the Editor shows once the person took back its workspace folder. Undefined while it still has it. The open
 * files stay on screen with their unsaved text; only saving and reading the folder wait. With its storage taken too, the
 * banner also says that no backup of the unsaved text can be kept, since that is the one thing then only on screen.
 */
export function folderTakenBanner(taken: readonly string[], held?: Held | null): TakenBanner | undefined {
  if (!taken.includes(FOLDER_CAP)) return undefined;
  const noBackup = taken.includes(STORAGE_CAP)
    ? " It can't keep a backup of unsaved text either, so keep the Editor open until then."
    : "";
  return {
    title: "The Editor can no longer reach this folder",
    body: `Your open files stay here; saving waits until access comes back.${noBackup} You can allow it again on the Editor's page in the Library.`,
    ...(held ? { held: heldLine(held) } : {}),
  };
}

/**
 * The one calm line a view that would read the folder shows in its own place while the folder is taken (Quick Open's list,
 * Find in Files' results, the refusal of a Copy): the banner's own words, and where to allow it again. Undefined while the
 * Editor still has the folder.
 */
export function folderTakenLine(taken: readonly string[]): string | undefined {
  if (!taken.includes(FOLDER_CAP)) return undefined;
  return "The Editor can no longer reach this folder. You can allow it again on the Editor's page in the Library.";
}

/** Why a press did nothing while the folder is taken, in the Editor's own words. */
export function heldLine(held: Held): string {
  if (held.kind === "save") return `${held.name} is not saved yet. Your text stays here; save again once access comes back.`;
  // A Copy's answer to the shell carries no words, so the banner is where the person sees why nothing was copied.
  if (held.kind === "copy") return `${held.name} can't be copied until access comes back.`;
  return `${held.name} can't be opened until access comes back.`;
}

/** The line the Editor shows while its own storage is taken back and the folder is not: what it can't keep, and what still works. */
export function storageTakenLine(taken: readonly string[]): string | undefined {
  if (!taken.includes(STORAGE_CAP) || taken.includes(FOLDER_CAP)) return undefined;
  return "You took back the Editor's own storage, so it can't remember your open files or keep a backup of unsaved text. Saving to your files still works.";
}

/** Where "Open in Library" goes: the Editor's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.editor", section: "granted", n: now } };
}

/** Normalised line breaks, as the Editor keeps its saved copy. */
const plain = (text: string): string => text.replace(/\r\n?/g, "\n");

/**
 * What to do with an open file once the folder comes back, from what is on disk now. "same": nothing moved, keep everything;
 * "reload": the buffer has no unsaved text, so it takes the disk copy; "changed": the disk copy moved under unsaved text, so
 * the Editor's existing changed-on-disk banner takes over and nothing is overwritten.
 */
export function afterComeBack(disk: string, saved: string | undefined, edited: boolean): "same" | "reload" | "changed" {
  if (saved !== undefined && plain(disk) === saved) return "same";
  return edited ? "changed" : "reload";
}
