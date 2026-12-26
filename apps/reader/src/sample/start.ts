// The start screen's first documents: the sample's name and hand-off, and the PDFs already in the workspace folder. Pure but
// for `folderPdfs`, which is handed the listing; the view's half is useFolderPdfs.ts.
import type { FsEntry } from "@mini/sdk";
import { byPath, isBlockedPath, isPdfPath, newestFirst } from "../policy";

export const SAMPLE_NAME = "Reading in Mini.pdf";
/** What names the sample where a workspace PDF's path would: Study's key, and Canvas's way back. Never read from the folder. */
export const SAMPLE_PATH = "mini:reading-in-mini.pdf";

/** `openView` params `{ startWith: "sample" }`, or the sample named by its path. */
export function asksForSample(params: unknown): boolean {
  const p = (params && typeof params === "object" ? params : {}) as { startWith?: unknown; path?: unknown };
  return p.startWith === "sample" || p.path === SAMPLE_PATH;
}

export const FOLDER_LIMITS = { shown: 3, folders: 8 } as const;
/** Folders of a home folder the system guards with a question of its own: looking in them unasked would raise it. */
const LEFT_ALONE = new Set(["desktop", "documents", "downloads", "library", "movies", "music", "pictures", "public", "applications", "node_modules", "target", "dist", "build", "vendor"]);

/**
 * Up to three PDFs of the workspace folder, newest first: those at its top, then those one folder down. Never further, so a
 * big folder costs a handful of listings, and never a hidden or blocked one, or one of `known` (on Continue reading already).
 */
export async function folderPdfs(list: (path: string) => Promise<FsEntry[]>, wanted: () => boolean = () => true, known: ReadonlySet<string> = new Set()): Promise<string[]> {
  const pdfs = (entries: FsEntry[], at: string) => entries
    .filter((e) => e.kind === "file" && !e.name.startsWith(".") && isPdfPath(e.name) && !isBlockedPath(at + e.name))
    .sort((a, b) => newestFirst(a, b) || byPath(a.name, b.name)).map((e) => at + e.name).filter((path) => !known.has(path));
  const top = await list("");
  const found = pdfs(top, "");
  const folders = top.filter((e) => e.kind === "dir" && !e.name.startsWith(".") && !LEFT_ALONE.has(e.name.toLowerCase()) && !isBlockedPath(e.name))
    .sort((a, b) => b.mtime - a.mtime).slice(0, FOLDER_LIMITS.folders);
  for (const f of folders) {
    if (found.length >= FOLDER_LIMITS.shown || !wanted()) break;
    found.push(...pdfs(await list(f.name).catch(() => []), `${f.name}/`));
  }
  return found.slice(0, FOLDER_LIMITS.shown);
}
