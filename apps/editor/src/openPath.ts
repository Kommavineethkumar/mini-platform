// Which file of the workspace folder a path names. Files reach the Editor under their full path (Terminal's links and error
// list, the Agent's changes), as `${workspace}/…`, and as plain paths from the workspace folder; a leading "/" has always
// meant that too ("/src/a.ts"). The full path wins; the old meaning is the way out when no such file is in the folder.
// Also what the `open.file` hand-off (CONTRACT § 3.8) says. Shared with the worker, so no SDK in here.
import { insideWorkspace, isFullPath, type FolderStat } from "@mini/kit/src/workspacePath";
import { WORKSPACE, basename, relCandidates, relPath, toHostPath } from "./paths";

interface Seen { exists?: boolean; kind?: string; name?: string | null; size?: number; mtime?: number }
type Stat = (path: string) => Promise<Seen | null | undefined>;

const nameOf = (full: string): string => basename(full.replace(/\\/g, "/").replace(/\/+$/, "")) || full;

/** Said once, wherever the file was asked for from. */
export const notInFolder = (full: string): string => `${nameOf(full)} is not in your workspace folder, so the Editor can't open it.`;

/** The same file by size and time, for a folder reached through another name (a link, a mapped drive). Null when it is not one. */
async function sameFile(full: string, stat: Stat): Promise<string | null> {
  try {
    const [root, target] = await Promise.all([stat(WORKSPACE), stat(full)]);
    if (!target || target.exists === false) return null;
    for (const rel of relCandidates(full, root?.name ?? "")) {
      const st = await stat(toHostPath(rel)).catch(() => null);
      if (st && st.exists !== false && st.size === target.size && st.mtime === target.mtime) return rel;
    }
  } catch { /* the host doesn't answer for it: it is somewhere else */ }
  return null;
}

/**
 * A path from the workspace folder, as somebody wrote it. A space at an end is most often a slip and a "\" the separator of Windows, but
 * both can be part of a name: where the folder has just that file, it is meant. Its name says so, as Windows would name only what is after the "\".
 */
async function asWritten(input: string, stat: Stat): Promise<string> {
  if (input.includes("\\") || input !== input.trim()) {
    try { const rel = relPath(input, true), st = rel ? await stat(toHostPath(rel)) : null; if (st && st.exists !== false && (!rel.includes("\\") || st.name === basename(rel))) return rel; } catch { /* not there */ }
  }
  return relPath(input);
}

/** The workspace path of the file `input` names, for opening it. Throws in plain words when it is not in the workspace folder. */
export async function openPath(input: string, stat: Stat): Promise<string> {
  if (!isFullPath(input)) return asWritten(input, stat);
  const inside = await insideWorkspace(input, stat as FolderStat) ?? await sameFile(input, stat);
  if (inside !== null) return inside;
  // "/src/a.ts", from the workspace folder: only when there is such a file, so a file elsewhere is never taken for one in here.
  try {
    const rel = relPath(input), st = await stat(toHostPath(rel));
    if (rel && st && st.exists !== false) return rel;
  } catch { /* a drive path, or nothing there */ }
  throw new Error(notInFolder(input));
}

/**
 * The same for an action that reads or writes: a full path inside the workspace folder is that file, not a copy of its
 * folders in there. Anything else goes through `relPath` as before. What comes out is always a path from the workspace
 * folder, without `..`, so nothing outside it can be named.
 */
export async function actionPath(input: unknown, stat: Stat): Promise<string> {
  const inside = typeof input === "string" && isFullPath(input.trim()) ? await insideWorkspace(input.trim(), stat as FolderStat) : null;
  return inside !== null ? relPath(inside, true) : typeof input === "string" ? asWritten(input, stat) : relPath(input);
}

/** The data of `open.file {path, mime?, page?: {line, column?}}` as the Editor's own view params. */
export function fileToOpen(data: unknown): { path?: unknown; line?: unknown; column?: unknown } {
  const d = data as { path?: unknown; page?: unknown } | null | undefined;
  const page = d?.page as { line?: unknown; column?: unknown } | null | undefined;
  return { path: d?.path, ...(page && typeof page === "object" ? { line: page.line, column: page.column } : {}) };
}
