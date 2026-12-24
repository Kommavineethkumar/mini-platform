// `show.changes` (CONTRACT § 3.8): another app, such as the Agent after it wrote files, asks for the changes since the last
// commit with some files first. The person pressed for it, so it also works while the Labs switch is off.
import { commitIdIn } from "../history/model";
import { openPath } from "../openPath";
import { isFullPath } from "@mini/kit/src/workspacePath";

export const MAX_ASKED = 200;
export interface AskedChanges { paths: string[]; title?: string; /** One commit in place of what changed since the last one, and the folder whose repository it is in. */ commit?: string; folder?: string }

/** The data of `show.changes {paths?, title?, commit?, folder?}`, from outside: what is not text is dropped. */
export function changesToShow(data: unknown): AskedChanges {
  const d = data as { paths?: unknown; title?: unknown; commit?: unknown; folder?: unknown } | null | undefined;
  const paths = Array.isArray(d?.paths) ? d.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0 && p.length <= 4096).slice(0, MAX_ASKED) : [];
  const title = typeof d?.title === "string" ? d.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const commit = typeof d?.commit === "string" ? commitIdIn(d.commit) : null, folder = typeof d?.folder === "string" && d.folder.length <= 4096 ? d.folder.trim() : "";
  return { paths, ...(title ? { title } : {}), ...(commit ? { commit, ...(folder ? { folder } : {}) } : {}) };
}

/** `paths` as the workspace folder names them. A deleted file has a name too; one outside the folder has none and is left out. */
export async function askedPaths(paths: readonly string[], stat: Parameters<typeof openPath>[1]): Promise<Set<string>> {
  const out = new Set<string>();
  let root: string | undefined; // the folder's full path, once one file has shown it: the rest need no more questions
  for (const p of paths) {
    const full = isFullPath(p);
    if (full && root && p.startsWith(root) && !p.includes("/../")) { out.add(p.slice(root.length)); continue; }
    try {
      const rel = await openPath(p, stat);
      if (rel) out.add(rel);
      if (rel && full && p.endsWith(`/${rel}`)) root = p.slice(0, -rel.length);
    } catch { /* not in this folder */ }
  }
  return out;
}
