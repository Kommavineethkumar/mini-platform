// What git says changed since the last commit, as the Add menu and the "@" list use it: names only, no text of any file.
import type { GitStatus } from "@mini/types";
import type { Controller } from "../controller";
import { maySecret } from "./secrets";

export type ChangeKind = "changed" | "new" | "deleted" | "renamed" | "conflict";
export interface ChangedFile { path: string; /** Its name in the last commit, when it was renamed. */ from?: string; kind: ChangeKind; /** It may hold passwords or keys, or did under its old name. */ secret: boolean }

type Git = Pick<Controller["mini"], "git">["git"];
export type GitHost = { mini: { git?: Git } };

/** The files that differ from the last commit, in git's order. Empty when there is no commit yet to compare with. */
export function changedFiles(status: GitStatus | undefined): ChangedFile[] {
  if (!status?.head || !Array.isArray(status.files)) return [];
  const out = new Map<string, ChangedFile>();
  for (const f of status.files) {
    const x = f.index, y = f.worktree, had = out.get(f.path);
    const kind: ChangeKind = f.conflicted ? "conflict" : f.untracked ? "new" : x === "D" || y === "D" ? "deleted" : x === "R" || y === "R" ? "renamed" : x === "A" || y === "A" ? "new" : "changed";
    // Taken out of git but still on disk: there before and there now.
    const both = had && [had.kind, kind].sort().join() === "deleted,new";
    out.set(f.path, { path: f.path, kind: both ? "changed" : kind, ...(f.origPath ? { from: f.origPath } : {}), secret: maySecret(f.path) || (!!f.origPath && maySecret(f.origPath)) });
  }
  return [...out.values()];
}

/** Null when git cannot say: no repository, no git, no access. The Add menu then offers nothing, and says nothing. */
export async function changedNow(c: GitHost): Promise<ChangedFile[] | null> {
  try { return changedFiles(await c.mini.git?.status()); } catch { return null; }
}

export const filesLabel = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
