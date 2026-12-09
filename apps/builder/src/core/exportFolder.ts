// Writing the exported app folder into the workspace with host.fs: what Ship's "Write to workspace" does, shared with the review
// sheet of "From sentence to app" so both write the same files the same way, and both stop before replacing an app folder.

/** The part of host.fs the export needs (Ship's FsApi). */
export interface FolderFs {
  stat(path: string): Promise<Record<string, unknown> | undefined>;
  mkdir(path: string, o?: { recursive?: boolean }): Promise<void>;
  write(path: string, content: string, o?: { createDirs?: boolean }): Promise<void>;
}

/** `/exports/app/` → `exports/app`. */
export const cleanFolder = (folder: string) => folder.trim().replace(/^\/+|\/+$/g, "");
/** A folder name with `..`, `.` or an empty part is refused. */
export const badFolder = (clean: string) => !clean || clean.split("/").some((s) => s === ".." || s === "." || !s);

export type WriteResult = { status: "exists" } | { status: "written"; n: number; folder: string };

/**
 * Write every file into `folder`. When the folder already holds an app (a manifest.json) and `replace` is false, nothing is written
 * and the answer is `exists`, so the person can be asked first.
 */
export async function writeAppFolder(fs: FolderFs, folder: string, files: Record<string, string>, replace: boolean): Promise<WriteResult> {
  const clean = cleanFolder(folder);
  if (badFolder(clean)) throw new Error("Use a folder name without .. or empty parts.");
  // The host answers a missing path with { exists: false } (it does not reject), so a resolved stat alone proves nothing.
  const exists = await fs.stat(`${clean}/manifest.json`).then((st) => st?.exists !== false, () => false);
  if (exists && !replace) return { status: "exists" };
  await fs.mkdir(clean, { recursive: true });
  for (const [path, text] of Object.entries(files)) await fs.write(`${clean}/${path}`, text, { createDirs: true });
  return { status: "written", n: Object.keys(files).length, folder: clean };
}
