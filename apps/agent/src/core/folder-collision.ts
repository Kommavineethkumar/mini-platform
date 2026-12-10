import type { ConversationSummary } from "./types";

/**
 * Chats that run in the same folder as `conv` and are working right now. A chat works in its worktree's folder when it
 * has one, else in the workspace folder of its project; two chats on one folder write over each other's files, so a
 * chat on a worktree of its own never collides with another.
 */
export function folderRivals(conv: Pick<ConversationSummary, "id" | "worktree" | "projectWorkspace">, convs: readonly Pick<ConversationSummary, "id" | "title" | "worktree" | "projectWorkspace" | "archived">[], running: (id: string) => boolean): { id: string; title: string }[] {
  if (conv.worktree) return [];
  return convs
    .filter((x) => x.id !== conv.id && !x.archived && !x.worktree && (x.projectWorkspace ?? "") === (conv.projectWorkspace ?? "") && running(x.id))
    .map((x) => ({ id: x.id, title: x.title }));
}
