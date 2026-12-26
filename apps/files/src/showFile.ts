// "Show in Files": another app hands over a file or a folder (`show.file { path }`, CONTRACT § 3.8) and Files shows it, the file
// chosen in its folder or the folder itself. The path is the full one on this computer, `${workspace}/…`, or one from the
// workspace folder. Only what is in the workspace folder can be shown; anything else is said in words.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, type MutableRef } from "preact/hooks";
import { insideWorkspace, isFullPath, type FolderStat } from "@mini/kit/src/workspacePath";
import { WORKSPACE, normalizePath } from "./policy";

const SHOW_FILE = "show.file";

/** `show`: leave a search or a filter, so the folder around the file is what the person sees. */
export type ShowTarget = { path: string; show: true } | { folder: string } | { problem: string };

const nameOf = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "That file";

export async function showTarget(data: unknown, stat: FolderStat): Promise<ShowTarget> {
  const asked = (data as { path?: unknown } | null | undefined)?.path;
  if (typeof asked !== "string" || !asked) return { problem: "Files was not told which file to show." };
  const inside = isFullPath(asked) ? await insideWorkspace(asked, stat) : asked;
  if (inside === null) return { problem: `${nameOf(asked)} is not in your workspace folder, so Files can't show it.` };
  let path: string;
  try { path = normalizePath(inside); } catch (e) { return { problem: (e as Error).message }; }
  if (!path) return { folder: "" };
  try {
    const st = await stat(`${WORKSPACE}/${path}`);
    if (st && st.exists !== false) return st.kind === "dir" ? { folder: path } : { path, show: true };
  } catch (e) {
    // The listing says better than this why the folder can't be read. Only a file that is gone is known here.
    if ((e as { code?: unknown } | null)?.code !== "not_found") return { path, show: true };
  }
  return { problem: `${nameOf(path)} is no longer in your workspace folder.` };
}

/** The view was opened to show a file. */
export const isShowFile = (params: unknown): boolean => (params as { intent?: unknown } | null | undefined)?.intent === SHOW_FILE;

/**
 * Hear every `show.file`, the one the view was opened with too. Only the newest is answered, and none after a workspace switch.
 * `others` gets every other intent from here: the SDK gives the one a view was opened with to its first listener only.
 */
export function onShowFile(show: (target: ShowTarget) => void, others?: (intent: unknown) => void): () => void {
  let asked = 0;
  const off = mini.on("intent", (i) => {
    if (!isShowFile(i)) { others?.(i); return; }
    const ask = ++asked, workspace = mini.context?.workspace;
    void showTarget(i.data, (path) => mini.fs.stat(path)).then((target) => { if (ask === asked && workspace === mini.context?.workspace) show(target); });
  });
  return () => { asked++; off(); };
}

/** Scroll a file's row into view once its folder is listed: in a long folder the chosen row may be far down. */
export function useRowInSight(list: MutableRef<HTMLElement | null>): (path: string) => void {
  const wanted = useRef<{ path: string; until: number } | null>(null);
  useEffect(() => {
    const want = wanted.current;
    if (!want) return;
    if (Date.now() > want.until) { wanted.current = null; return; } // the listing never held it
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === want.path);
    if (!row) return;
    wanted.current = null;
    row.scrollIntoView?.({ block: "nearest" });
  });
  return useCallback((path) => { wanted.current = { path, until: Date.now() + 5000 }; }, []);
}
