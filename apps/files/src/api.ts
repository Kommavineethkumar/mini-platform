import type { AsMade } from "./undoLast";
import { mini } from "@mini/sdk";
import { isSystemClutter } from "@mini/kit/src/nativePath";
import { platformKind } from "@mini/kit/src/platform";
import type { Context } from "@mini/types";
import type { ArriveInput } from "./across/receive";
import type { RestoreReview } from "./core";
import { plainError } from "./diskWords";
import { type Own, tellOwn } from "./newhere/own";
import type { PutBackAsk } from "./keepfolder/putBack";
import type { RulesInput } from "./rules/engine";
import type { TidyMoveInput } from "./tidy/move";
import type { PutAsk, PutBackAsk as UnputAsk } from "./twofolders/actions";
import type { FilesActions } from "./worker";

const files = mini.typed<FilesActions>();
/** The answer as it is; once it is there, what the person changed is told to whoever keeps track (newhere/own.ts). */
const did = <T>(answer: Promise<T>, what: (out: T) => Own | Own[]): Promise<T> => { void answer.then((out) => { if (out) for (const own of [what(out)].flat()) tellOwn(own); }).catch(() => {}); return answer; };
const all = (as: "wrote" | "gone", paths: readonly string[]): Own[] => paths.map((path) => ({ did: as, path }));
export const api = {
  list: (path = "", includeHidden = false, includeGit = false) => files.call("files.list.v1", { path, includeHidden, ...(includeGit ? { includeGit } : {}) }).then((r) =>
    includeHidden || platformKind() !== "windows" || !Array.isArray(r?.entries) ? r : { ...r, entries: r.entries.filter((e) => !isSystemClutter(e?.name ?? "", "windows")) }),
  search: (query: string, path = "") => files.call("files.search.v1", { query, path, maxDepth: 5, byteBudget: 1_000_000, folders: true }),
  read: (path: string, options?: { trackRecent?: boolean }) => files.call("files.read.v1", { path, ...options }),
  write: (path: string, content: string, expectedRevision: string, checkpoint = true) => did(files.call("files.write.v1", { path, content, expectedRevision, ...(checkpoint ? {} : { checkpoint }) }), () => ({ did: "wrote", path })),
  create: (path: string, content = "") => did(files.call("files.create.v1", { path, content }), () => ({ did: "wrote", path })),
  createFreeFolder: (path: string) => did(files.call("files.folder.create.v1", { path, ifTaken: "number" }), (out) => ({ did: "wrote", path: out.path })),
  createFolder: (path: string) => did(files.call("files.folder.create.v1", { path }), () => ({ did: "wrote", path })),
  rename: (path: string, name: string) => did(files.call("files.rename.v1", { path, name }), (out) => ({ did: "moved", from: path, to: out.path })),
  /** With `expectedState` only while nothing in it changed since (layouts/make.ts). */
  trashItem: (path: string, expectedState?: string) => did(files.call("files.trash.v1", { path, ...(expectedState === undefined ? {} : { expectedState }) }), () => ({ did: "gone", path })),
  /** To Trash, only while it is as it was made (undoLast.ts). */
  trashIf: (path: string, as: AsMade) => did(files.call("files.trash.v1", { path, ...as }), () => ({ did: "gone", path })),
  trash: () => files.call("files.trash.list.v1", undefined),
  lookInTrash: (id: string) => files.call("files.trash.look.v1", { id }),
  restoreTrash: (id: string) => did(files.call("files.trash.restore.v1", { id }), (out) => ({ did: "wrote", path: out.path })),
  /** Deletes these items for good, and nothing that came to Trash since they were listed. */
  emptyTrash: (ids: string[]) => files.call("files.trash.empty.v1", { ids }),
  /** Leave `to` out to duplicate beside the original. */
  copy: (path: string, to?: string) => did(files.call("files.copy.v1", to === undefined ? { path } : { path, to }), (out) => ({ did: "wrote", path: out.path })),
  /** What a tidy moved is the person's own doing too, for each file and each folder it made. */
  tidyMove: async (ask: TidyMoveInput) => {
    const out = await files.call("files.tidy.move.v1", ask), at = (name: string) => (ask.path ? `${ask.path}/${name}` : name), to = new Map(ask.moves.map((move) => [move.name, move.folder]));
    for (const folder of out?.made ?? []) tellOwn({ did: "wrote", path: at(folder) });
    for (const name of out?.moved ?? []) tellOwn({ did: "moved", from: at(name), to: at(`${to.get(name)}/${name}`) });
    return out;
  },
  tidyBack: async (id: string, most: number) => {
    const out = await files.call("files.tidy.undo.v1", { id, most });
    for (const { from, to } of out?.back ?? []) tellOwn({ did: "moved", from, to });
    return out;
  },
  /** What the folder rules do is news to the person, so it is not told as their own doing. */
  rulesRun: (input: RulesInput) => files.call("files.rules.run.v1", input),
  rulesUndo: async (id: string) => {
    const out = await files.call("files.rules.undo.v1", { id });
    for (const { from, to } of out?.moved ?? []) tellOwn({ did: "moved", from, to });
    return out;
  },
  move: (path: string, to: string) => did(files.call("files.move.v1", { path, to }), (out) => ({ did: "moved", from: path, to: out.path })),
  /** Two folders side by side (twofolders/). */
  compareFolders: (left: string, right: string) => files.call("files.folders.compare.v1", { left, right }),
  listAll: (path: string) => files.call("files.folders.list.v1", { path }),
  put: (ask: PutAsk) => did(files.call("files.folders.put.v1", ask), (out) => all("wrote", [...out.made, out.path])),
  unput: (ask: UnputAsk) => did(files.call("files.folders.put.undo.v1", ask), (out) => ({ did: out.restored ? "wrote" : "gone", path: out.path })),
  /** In a workspace the person has, wherever this view is (across/): the host refuses one it does not know. */
  listIn: (context: Context, path: string) => files.call("files.list.v1", { path, includeHidden: true, includeGit: true }, { context }),
  arriveIn: (context: Context, input: ArriveInput) => files.call("files.arrive.v1", input, { context }),
  trashIn: (context: Context, path: string, state?: string) => files.call("files.trash.v1", { path, ...(state ? { expectedState: state } : {}) }, { context }),
  createCheckpoint: (path: string, label?: string) => files.call("files.checkpoint.create.v1", { path, label }),
  checkpoints: (path?: string) => files.call("files.checkpoint.list.v1", path ? { path } : {}),
  diff: (id: string) => files.call("files.checkpoint.diff.v1", { id }),
  restore: (id: string, review: RestoreReview) => did(files.call("files.checkpoint.restore.v1", { id, review }), (out) => ({ did: "wrote", path: out.path })),
  keepFolder: (path: string, name: string) => files.call("files.folder.checkpoint.create.v1", name ? { path, name } : { path }),
  keptFolders: () => files.call("files.folder.checkpoint.list.v1", {}),
  compareKept: (id: string) => files.call("files.folder.checkpoint.compare.v1", { id }),
  putBackKept: (id: string, items: PutBackAsk[]) => did(files.call("files.folder.checkpoint.restore.v1", { id, items }), (out) => [...all("wrote", out.back), ...all("gone", out.trashed)]),
  undoPutBack: (id: string) => did(files.call("files.folder.checkpoint.undo.v1", { id }), (out) => [...all("wrote", out.back), ...all("gone", out.gone)]),
  deleteKept: (id: string) => files.call("files.folder.checkpoint.delete.v1", { id }),
  /** Take back one entry of the history, or some of its items (history/). */
  historyBack: (id: string, items?: readonly number[]) => files.call("files.history.back.v1", { id, ...(items ? { items: [...items] } : {}) }),
  /** The file's handle, for a way back that leaves Files (handle/ref.ts); made when it has none yet. */
  handle: (path: string) => files.call("files.handle.v1", { path }),
  fileOfHandle: (ref: string) => files.call("files.handle.find.v1", { ref }),
  handleOf: (path: string) => files.call("files.handle.find.v1", { path }),
  recent: () => files.call("files.widget.recent.v1", { limit: 20 }),
  bookmarks: () => files.call("files.bookmark.list.v1", undefined),
  addBookmark: (path: string) => files.call("files.bookmark.add.v1", { path }),
  removeBookmark: (path: string) => files.call("files.bookmark.remove.v1", { path }),
};

export function explain(error: unknown): string {
  const message = (error as { message?: string })?.message ?? String(error);
  if (/capability_not_granted|capability_not_declared/.test((error as { code?: string })?.code ?? "")) return "Files needs permission to read and write workspace files. Review its access in app settings.";
  return plainError(message);
}
