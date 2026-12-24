// A file with comments as one of the team's shared items (CONTRACT § 5, "Shared items"): Mini shows who else has it open, its
// discussion and "Hand to a teammate". The key is the path the comments carry, from the workspace folder, so it finds the file in
// another person's own copy. A key that comes in was sent by a teammate: it has to pass the comments' own path rules.
import { type MiniShared, mini, type SharedItem } from "@mini/sdk";
import { parseSharedKey } from "@mini/types/sharedItem";
import { fsx, isTemporaryFolderRead } from "../files";
import { basename } from "../paths";
import { drawn, linkedComment } from "./model";
import { mayHaveComments, pathKey } from "./policy";

/** `mini.shared`, when this Mini has it (an older one and a test may not). */
export const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

/** What to name for the file `path`, or null: only one that has comments, so its path is known to the team, and whose path fits. */
export function sharedFileOf(path: string | null, comments: number): SharedItem | null {
  const key = path && comments > 0 && mayHaveComments(path) ? parseSharedKey(pathKey(path)) : null;
  return key ? { key, title: drawn(basename(key)) || key } : null;
}

export const notHere = (path: string): string => `${drawn(basename(path))} is not in your copy of this folder`;
export const NO_FILE = "That does not lead to a file you can open here";
export const CHANGES_OFF = "That link leads to a change to look at. Turn on Comments on a line in Settings › Advanced › Labs, then open it again.";
export const COMMENTS_OFF = "That link leads to a comment. Turn on Comments on a line in Settings › Advanced › Labs, then open it again.";

/**
 * The file `path` names in this copy, or null when it is not here. Two computers may spell é differently, so both ways are tried.
 * When nobody can tell (access was taken back, Mini is busy) the path comes back: opening it says what is wrong.
 */
export async function fileHere(path: string): Promise<string | null> {
  for (const p of new Set([path, path.normalize("NFC"), path.normalize("NFD")])) {
    try { const s = await fsx.stat(p) as { kind?: string; exists?: boolean }; if (s.exists !== false && s.kind !== "dir") return p; }
    catch (e) { if (isTemporaryFolderRead(e) || String((e as { code?: unknown } | null)?.code).startsWith("capability_not_")) return path; }
  }
  return null;
}

/** Open the file a teammate's key names, where there are no comments to show with it. The link to a comment names no file. */
export async function openPlainly(key: string, open: (path: string) => Promise<unknown>, current: () => boolean): Promise<void> {
  if (linkedComment(key)) { mini.ui.toast(COMMENTS_OFF); return; }
  if (key.startsWith("change:")) { mini.ui.toast(CHANGES_OFF); return; }
  if (!mayHaveComments(key)) { mini.ui.toast(NO_FILE); return; }
  const path = await fileHere(key);
  if (!current()) return;
  if (path === null) mini.ui.toast(notHere(key));
  else await open(path).catch(() => { /* the Editor has said why */ });
}
