import type { FsChange } from "@mini/sdk";

/** Folders watched at once. The host allows an app 16; the rest stay free for whatever else asks. */
export const MAX_WATCHED_FOLDERS = 12;
/** A watch that could not start is tried again once after this long (the host may not have been ready, or the folder not there yet). */
export const RETRY_MS = 3000;

/**
 * The folders worth following, most important first (the limit cuts from the end): where open files live, then the
 * workspace root, then the tree folders the person has expanded.
 */
export function followSet(openFileFolders: readonly string[], expanded: Iterable<string>): string[] {
  return [...new Set([...[...openFileFolders].sort(), "", ...[...expanded].sort()])];
}

export interface FolderWatches {
  /** Watch exactly these folders (workspace-relative): start the new ones, end the ones no longer listed. Past the limit, extra folders are left to the on-focus check. */
  follow(folders: readonly string[]): void;
  /** End every watch. */
  close(): void;
}

interface Held { off: (() => void) | null; ended: boolean }

/** Keeps one host watch per folder in the followed set. A watch that cannot start (no folder granted yet, folder gone) is tried once more after a short wait, then dropped quietly: the on-focus check still catches changes. */
export function watchFolders(
  start: (folder: string, onChange: (changes: FsChange[]) => void) => Promise<() => void>,
  onChange: (folder: string, changes: FsChange[]) => void,
  limit = MAX_WATCHED_FOLDERS,
  retryMs = RETRY_MS,
): FolderWatches {
  const held = new Map<string, Held>();
  const failed = new Map<string, 1 | 2>();
  let wanted = new Set<string>(), timer: ReturnType<typeof setTimeout> | undefined, closed = false;
  const end = (h: Held) => { h.ended = true; h.off?.(); h.off = null; };
  const watches: FolderWatches = {
    follow(folders) {
      if (closed) return;
      wanted = new Set(folders.slice(0, limit));
      for (const folder of failed.keys()) if (!wanted.has(folder)) failed.delete(folder);
      for (const [folder, h] of held) if (!wanted.has(folder)) { end(h); held.delete(folder); }
      for (const folder of wanted) {
        if (held.has(folder) || failed.get(folder) === 2) continue;
        const h: Held = { off: null, ended: false };
        held.set(folder, h);
        (async () => start(folder, (changes) => { if (!h.ended) onChange(folder, changes); }))().then(
          (off) => { if (h.ended) off(); else { h.off = off; failed.delete(folder); } },
          () => {
            if (held.get(folder) !== h) return;
            held.delete(folder);
            if (failed.has(folder)) { failed.set(folder, 2); return; }
            failed.set(folder, 1);
            clearTimeout(timer);
            timer = setTimeout(() => watches.follow([...wanted]), retryMs);
          },
        );
      }
    },
    close() { closed = true; clearTimeout(timer); for (const h of held.values()) end(h); held.clear(); },
  };
  return watches;
}
