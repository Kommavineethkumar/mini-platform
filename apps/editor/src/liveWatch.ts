import type { FsChange } from "@mini/sdk";

/** Folders watched at once. The host allows an app 16; the rest stay free for whatever else asks. */
export const MAX_WATCHED_FOLDERS = 12;

export interface FolderWatches {
  /** Watch exactly these folders (workspace-relative): start the new ones, end the ones no longer listed. Past the limit, extra folders are left to the on-focus check. */
  follow(folders: readonly string[]): void;
  /** End every watch. */
  close(): void;
}

interface Held { off: (() => void) | null; ended: boolean }

/** Keeps one host watch per folder in the followed set. A watch that cannot start (no folder granted yet, folder gone) is dropped quietly: the on-focus check still catches changes. */
export function watchFolders(
  start: (folder: string, onChange: (changes: FsChange[]) => void) => Promise<() => void>,
  onChange: (folder: string, changes: FsChange[]) => void,
  limit = MAX_WATCHED_FOLDERS,
): FolderWatches {
  const held = new Map<string, Held>();
  const end = (h: Held) => { h.ended = true; h.off?.(); h.off = null; };
  return {
    follow(folders) {
      const wanted = new Set(folders.slice(0, limit));
      for (const [folder, h] of held) if (!wanted.has(folder)) { end(h); held.delete(folder); }
      for (const folder of wanted) {
        if (held.has(folder)) continue;
        const h: Held = { off: null, ended: false };
        held.set(folder, h);
        (async () => start(folder, (changes) => { if (!h.ended) onChange(folder, changes); }))().then(
          (off) => { if (h.ended) off(); else h.off = off; },
          () => { if (held.get(folder) === h) held.delete(folder); },
        );
      }
    },
    close() { for (const h of held.values()) end(h); held.clear(); },
  };
}
