import { mini } from "@mini/sdk";
import { isSystemClutter } from "@mini/kit/src/nativePath";
import { platformKind } from "@mini/kit/src/platform";
import type { Context } from "@mini/types";
import type { ArriveInput } from "./across/receive";
import type { RestoreReview } from "./core";
import type { PutBackAsk } from "./keepfolder/putBack";
import type { FilesActions } from "./worker";

const files = mini.typed<FilesActions>();
export const api = {
  list: (path = "", includeHidden = false, includeGit = false) => files.call("files.list.v1", { path, includeHidden, ...(includeGit ? { includeGit } : {}) }).then((r) =>
    includeHidden || platformKind() !== "windows" || !Array.isArray(r?.entries) ? r : { ...r, entries: r.entries.filter((e) => !isSystemClutter(e?.name ?? "", "windows")) }),
  search: (query: string, path = "") => files.call("files.search.v1", { query, path, maxDepth: 5, byteBudget: 1_000_000 }),
  read: (path: string, options?: { trackRecent?: boolean }) => files.call("files.read.v1", { path, ...options }),
  write: (path: string, content: string, expectedRevision: string) => files.call("files.write.v1", { path, content, expectedRevision }),
  create: (path: string, content = "") => files.call("files.create.v1", { path, content }),
  createFolder: (path: string) => files.call("files.folder.create.v1", { path }),
  rename: (path: string, name: string) => files.call("files.rename.v1", { path, name }),
  trashItem: (path: string) => files.call("files.trash.v1", { path }),
  trash: () => files.call("files.trash.list.v1", undefined),
  restoreTrash: (id: string) => files.call("files.trash.restore.v1", { id }),
  emptyTrash: () => files.call("files.trash.empty.v1", undefined),
  /** Leave `to` out to duplicate beside the original. */
  copy: (path: string, to?: string) => files.call("files.copy.v1", to === undefined ? { path } : { path, to }),
  move: (path: string, to: string) => files.call("files.move.v1", { path, to }),
  /** In a workspace the person has, wherever this view is (across/): the host refuses one it does not know. */
  listIn: (context: Context, path: string) => files.call("files.list.v1", { path, includeHidden: true, includeGit: true }, { context }),
  arriveIn: (context: Context, input: ArriveInput) => files.call("files.arrive.v1", input, { context }),
  trashIn: (context: Context, path: string, state?: string) => files.call("files.trash.v1", { path, ...(state ? { expectedState: state } : {}) }, { context }),
  createCheckpoint: (path: string, label?: string) => files.call("files.checkpoint.create.v1", { path, label }),
  checkpoints: (path?: string) => files.call("files.checkpoint.list.v1", path ? { path } : {}),
  diff: (id: string) => files.call("files.checkpoint.diff.v1", { id }),
  restore: (id: string, review: RestoreReview) => files.call("files.checkpoint.restore.v1", { id, review }),
  keepFolder: (path: string, name: string) => files.call("files.folder.checkpoint.create.v1", name ? { path, name } : { path }),
  keptFolders: () => files.call("files.folder.checkpoint.list.v1", {}),
  compareKept: (id: string) => files.call("files.folder.checkpoint.compare.v1", { id }),
  putBackKept: (id: string, items: PutBackAsk[]) => files.call("files.folder.checkpoint.restore.v1", { id, items }),
  undoPutBack: (id: string) => files.call("files.folder.checkpoint.undo.v1", { id }),
  deleteKept: (id: string) => files.call("files.folder.checkpoint.delete.v1", { id }),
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
