// The files in a folder the person dropped, going into the folders in it. Hidden files and folders are left out. The entry has to be
// taken from the drop event itself; reading it can wait. Runs in a window.
import type { BroughtFile } from "./drop";

/** Most files taken from one drop of folders. */
export const DROP_FILES_MAX = 5000;

const entriesIn = (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = dir.createReader(), all: FileSystemEntry[] = [];
  // One read gives at most about a hundred; an empty answer is the end.
  return new Promise((done) => {
    const more = (): void => reader.readEntries((some) => {
      all.push(...some);
      if (some.length && all.length < DROP_FILES_MAX) more();
      else done(all);
    }, () => done(all));
    more();
  });
};

/** The files under these entries, at most `DROP_FILES_MAX`, each with its place in what was dropped. */
export async function filesUnder(roots: readonly FileSystemEntry[]): Promise<BroughtFile[]> {
  const out: BroughtFile[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (out.length >= DROP_FILES_MAX || entry.name.startsWith(".")) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((done) => (entry as FileSystemFileEntry).file(done, () => done(null)));
      if (file) out.push({ file, path: entry.fullPath.replace(/^\/+/, "") || file.name });
      return;
    }
    for (const child of await entriesIn(entry as FileSystemDirectoryEntry)) await walk(child);
  };
  for (const root of roots) await walk(root);
  return out;
}
