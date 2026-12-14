import { mini } from "@mini/sdk";
import type { RestoreReview } from "./core";
import type { FilesActions } from "./worker";

const files = mini.typed<FilesActions>();
export const api = {
  list: (path = "", includeHidden = false) => files.call("files.list.v1", { path, includeHidden }),
  search: (query: string, path = "") => files.call("files.search.v1", { query, path, maxDepth: 5, byteBudget: 1_000_000 }),
  read: (path: string, options?: { trackRecent?: boolean }) => files.call("files.read.v1", { path, ...options }),
  write: (path: string, content: string, expectedRevision: string) => files.call("files.write.v1", { path, content, expectedRevision }),
  create: (path: string, content = "") => files.call("files.create.v1", { path, content }),
  rename: (path: string, name: string) => files.call("files.rename.v1", { path, name }),
  createCheckpoint: (path: string, label?: string) => files.call("files.checkpoint.create.v1", { path, label }),
  checkpoints: (path?: string) => files.call("files.checkpoint.list.v1", path ? { path } : {}),
  diff: (id: string) => files.call("files.checkpoint.diff.v1", { id }),
  restore: (id: string, review: RestoreReview) => files.call("files.checkpoint.restore.v1", { id, review }),
  recent: () => files.call("files.widget.recent.v1", { limit: 20 }),
  bookmarks: () => files.call("files.bookmark.list.v1", undefined),
  addBookmark: (path: string) => files.call("files.bookmark.add.v1", { path }),
  removeBookmark: (path: string) => files.call("files.bookmark.remove.v1", { path }),
};

export function explain(error: unknown): string {
  const message = (error as { message?: string })?.message ?? String(error);
  if (/capability_not_granted|capability_not_declared/.test((error as { code?: string })?.code ?? "")) return "Files needs permission to read and write workspace files. Review its access in app settings.";
  return message;
}
