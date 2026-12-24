// Worktree threads: a chat that works in its own git worktree and branch (made with `host.git worktreeAdd`), so several
// tasks can change the same repository side by side without stepping on each other. Pure: names, the prompt block, the
// new chat object. The controller does the git calls.
import { pathName, tidyPath } from "@mini/kit/src/nativePath";
import type { Conversation, WorktreeInfo } from "./types";

/** Branch names the agent makes start with this, so they are easy to find and clean up. */
export const WORKTREE_PREFIX = "mini/";

/** Why a chat that was never saved cannot be moved to a worktree yet: there is no stored copy to hold it. */
export const UNSAVED_MOVE_NOTE = "Send a message first so the chat is saved; then it can move to a worktree.";

/** Why a move to a worktree stopped: another workspace came into view while it ran, so nothing more was done for the old one. */
export const MOVED_AWAY_NOTE = "The workspace changed, so the chat was not moved.";

/** The same, once the worktree folder was already made: it is left as it is, and the line says where. */
export function movedAwayNote(folder?: string): string {
  return folder ? `${MOVED_AWAY_NOTE} ${folderLeft(folder)}` : MOVED_AWAY_NOTE;
}

/** Why a new worktree thread was not made: another workspace came into view while it was made (round one hundred and fifty-seven). */
export const THREAD_MOVED_AWAY_NOTE = "The workspace changed, so the thread was not made.";

/** The same for a new worktree thread, with the folder-left sentence once its folder was already made. */
export function threadMovedAwayNote(folder?: string): string {
  return folder ? `${THREAD_MOVED_AWAY_NOTE} ${folderLeft(folder)}` : THREAD_MOVED_AWAY_NOTE;
}

function folderLeft(folder: string): string {
  return `Its worktree folder was already made and is left as it is, at ${folder}.`;
}

/** What git says, on a merge, when the main checkout has edits of its own that the merge would overwrite. */
export const DIRTY_MAIN_REFUSAL = /local changes to the following files would be overwritten|untracked working tree files would be overwritten|would be overwritten by merge/i;

/** A branch-safe slug of a title or prompt: lower case, words joined by `-`, at most 40 characters. */
export function branchSlug(text: string): string {
  const s = text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s.slice(0, 40).replace(/-+$/, "") || "task";
}

/** Is this a branch name git (and host.git's strict check) accepts? */
export function validBranch(name: string): boolean {
  if (!name || name.length > 200 || name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".lock") || name.endsWith(".")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  return /^[A-Za-z0-9._\/-]+$/.test(name);
}

/** `mini/<slug>`, with `-2`, `-3`… when that branch already exists. */
export function worktreeBranchName(text: string, existing: readonly string[] = []): string {
  const base = `${WORKTREE_PREFIX}${branchSlug(text)}`;
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  return `${base}-${Date.now().toString(36)}`;
}

/** What the model is told about a worktree thread (part of the system prompt). */
export function worktreePrompt(wt: Pick<WorktreeInfo, "path" | "branch" | "base">): string {
  const path = tidyPath(wt.path.replace(/[\r\n<>]/g, ""));
  const branch = wt.branch.replace(/[\r\n<>]/g, "");
  return [
    "Worktree thread:",
    `- This chat works in a separate git worktree at ${path} on branch ${branch}${wt.base ? ` (started from ${wt.base.replace(/[\r\n<>]/g, "")})` : ""}.`,
    `- Read and change files only under ${path}. Use that folder for every file path and as the working folder of any terminal or command you run.`,
    "- Leave the main checkout and other branches alone. Do not merge, rebase or push unless the person asks; they review the changes in the Changes pane.",
  ].join("\n");
}

/** A new, empty chat bound to a worktree. */
export function worktreeConversation(wt: WorktreeInfo, opts: { id: string; title?: string; now?: number; project?: Pick<Conversation, "project" | "projectId" | "projectWorkspace"> }): Conversation {
  const now = opts.now ?? Date.now();
  return {
    id: opts.id,
    title: (opts.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || wt.branch.replace(WORKTREE_PREFIX, ""),
    titleSet: !!opts.title?.trim(),
    createdAt: now,
    updatedAt: now,
    items: [],
    history: [],
    worktree: wt,
    ...(opts.project?.project ? { project: opts.project.project } : {}),
    ...(opts.project?.projectId ? { projectId: opts.project.projectId } : {}),
    ...(opts.project?.projectWorkspace ? { projectWorkspace: opts.project.projectWorkspace } : {}),
  };
}

/** The last part of a path, for badges ("…/.mini/worktrees/mini-fix-login" → "mini-fix-login"). */
export const shortPath = (p: string) => pathName(p) || p;
