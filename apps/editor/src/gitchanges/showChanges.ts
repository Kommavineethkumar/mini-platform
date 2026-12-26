// `show.changes` (CONTRACT § 3.8): another app, such as the Agent after it wrote files, asks for the changes since the last
// commit with some files first. The person pressed for it, so it also works while the Labs switch is off.
import { openPath } from "../openPath";
import { isFullPath } from "@mini/kit/src/workspacePath";
import { type AgentRunRef, parseRunRef } from "@mini/sdk/agent-changes";

export const MAX_ASKED = 200;
export interface AskedChanges { paths: string[]; title?: string; /** The run of the Agent that changed them (putBack.tsx). */ run?: AgentRunRef }

/** The data of `show.changes {paths?, title?, run?}`, from outside: what is not text is dropped. */
export function changesToShow(data: unknown): AskedChanges {
  const d = data as { paths?: unknown; title?: unknown; run?: unknown } | null | undefined, run = parseRunRef(d?.run);
  const paths = Array.isArray(d?.paths) ? d.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0 && p.length <= 4096).slice(0, MAX_ASKED) : [];
  const title = typeof d?.title === "string" ? d.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return { paths, ...(title ? { title } : {}), ...(run ? { run } : {}) };
}

/** `paths` as the workspace folder names them; `names` takes how each was named there. A deleted file has a name too; one outside the folder has none and is left out. */
export async function askedPaths(paths: readonly string[], stat: Parameters<typeof openPath>[1], names?: Map<string, string>): Promise<Set<string>> {
  const out = new Set<string>(), add = (rel: string, p: string) => { out.add(rel); if (!names?.has(rel)) names?.set(rel, p); };
  let root: string | undefined; // the folder's full path, once one file has shown it: the rest need no more questions
  for (const p of paths) {
    const full = isFullPath(p);
    if (full && root && p.startsWith(root) && !p.includes("/../")) { add(p.slice(root.length), p); continue; }
    try {
      const rel = await openPath(p, stat);
      if (rel) add(rel, p);
      if (rel && full && p.endsWith(`/${rel}`)) root = p.slice(0, -rel.length);
    } catch { /* not in this folder */ }
  }
  return out;
}
