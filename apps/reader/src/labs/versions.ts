// Other versions of a PDF, by the names in its folder: "Lease 2026" beside "Lease 2027", "Report v2 final" beside "Report". Only the
// names and times of that one folder are read, and only while the comparison asks which PDF to compare with. Pure.
import { basename, isBlockedPath, isPdfPath, newestFirst } from "../policy";
import type { Entry, FoundPdf } from "../home/folderPdfs";

export const VERSIONS_SHOWN = 3;
/** What tells one version from another in a name: numbers, dates, and words for a state of the work. */
const VERSION_WORD = /^(v|ver|version|rev|revision|draft|final|copy|old|new|signed|clean|marked|edited|updated|latest|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;

/** What is left of a name without its version: "Lease 2026 (final)" and "lease_v3" are both "lease". */
export function stemOf(path: string): string {
  const words = basename(path).toLowerCase().normalize("NFKD").replace(/\.pdf$/, "").match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
  return words.filter((w) => !VERSION_WORD.test(w)).join(" ");
}
/** A file as a row names it: without its folder and its ending. */
export const fileLabel = (path: string): string => basename(path).replace(/\.pdf$/i, "");
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The PDFs in the folder of `path` that carry its name but for the version, the newest first. */
export function versionsBeside(path: string, entries: readonly Entry[]): string[] {
  const stem = stemOf(path), folder = folderOf(path);
  if (!stem) return [];
  const found: FoundPdf[] = entries.filter((e) => e.kind === "file" && !e.name.startsWith(".") && isPdfPath(e.name))
    .map((e) => ({ path: folder ? `${folder}/${e.name}` : e.name, size: e.size, mtime: e.mtime }));
  return found.filter((p) => p.path !== path && !isBlockedPath(p.path) && stemOf(p.path) === stem).sort(newestFirst).slice(0, VERSIONS_SHOWN).map((p) => p.path);
}
