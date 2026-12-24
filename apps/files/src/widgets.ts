// The "Recent files" and "Checkpoints" widgets. Pure: from what worker.ts read to WidgetData.
import { formatBytes, isImage, isPdf, type Checkpoint } from "./core";
import { checkpointNameShown } from "./checkpointName";

const APP = "dev.mini.files";
export interface RecentFile { path: string; size: number; mtime: number }
/** A checkpoint is kept in storage, which takes 1 MiB for a value: a larger file is not offered one (worker.ts `makeCheckpoint`). */
const CHECKPOINT_MOST = 900_000;

const nameOf = (path: string) => path.split("/").at(-1) || path;
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
/** Where a file is, short enough for a row: a deep folder keeps its last two names. */
export function folderShown(path: string): string {
  const parts = folderOf(path).split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : parts.join("/");
}
const MD = /\.(md|markdown|txt|rtf|docx?|odt)$/i;
const CODE = /\.(tsx?|jsx?|mjs|cjs|rs|py|go|rb|java|kt|swift|c|h|cc|cpp|css|scss|html?|json|ya?ml|toml|sh|sql)$/i;
const iconOf = (path: string) => (isImage(path) ? "image" : isPdf(path) || MD.test(path) ? "doc" : CODE.test(path) ? "code" : "file");

export interface FilesWidget {
  kind: "list" | "empty"; title: string; updatedAt: number; value?: number; subtitle?: string;
  glance: { text: string; icon: string };
  items?: { id: string; title: string; subtitle?: string; icon: string; time: number; open: { app: string; view: string; params: { path: string; checkpoints?: true } } }[];
  empty?: { text: string };
  actions?: { id: string; label: string; icon: string; input: { path: string; label: string }; done: string }[];
}

export function recentFilesWidget(records: readonly RecentFile[], limit = 5, now = Date.now()): FilesWidget {
  const title = "Recent files";
  const n = records.length;
  if (!n) return { kind: "empty", title, updatedAt: now, glance: { text: "No recent files", icon: "file" }, empty: { text: "Open a file in Files and it waits here." } };
  return {
    kind: "list", title, updatedAt: now, value: n, subtitle: n === 1 ? "file" : "files", glance: { text: `${n} recent file${n === 1 ? "" : "s"}`, icon: "file" },
    items: records.slice(0, limit).map((r) => ({
      id: r.path, title: nameOf(r.path), subtitle: [folderShown(r.path), formatBytes(r.size)].filter(Boolean).join(" · "),
      icon: iconOf(r.path), time: r.mtime, open: { app: APP, view: "main", params: { path: r.path } },
    })),
  };
}

/** The recent files a checkpoint could be kept of, newest first: text of a size storage takes. */
export const checkpointable = (records: readonly RecentFile[]): RecentFile[] => records.filter((r) => !isImage(r.path) && !isPdf(r.path) && r.size <= CHECKPOINT_MOST);
/** Whether a file changed after the last checkpoint of it was kept (or has none). */
export const needsCheckpoint = (path: string, mtime: number, checkpoints: readonly Checkpoint[]): boolean =>
  !checkpoints.some((c) => c.path === path && c.createdAt >= mtime);

/** `next`: the file worked on last that has changed since its last checkpoint, for the button. */
export function checkpointsWidget(checkpoints: readonly Checkpoint[], next: string | null, limit = 5, now = Date.now()): FilesWidget {
  const title = "Checkpoints";
  const actions = next === null ? {} : { actions: [{ id: "files.checkpoint.create.v1", label: `Keep ${short(nameOf(next))}`, icon: "history", input: { path: next, label: "Manual checkpoint" }, done: "Checkpoint kept" }] };
  const n = checkpoints.length;
  if (!n) return { kind: "empty", title, updatedAt: now, glance: { text: "No checkpoints", icon: "history" }, ...actions, empty: { text: `A checkpoint keeps a file as it is now, so you can go back to it.${next === null ? " Open a file in Files to keep one." : ""}` } };
  return {
    kind: "list", title, updatedAt: now, value: n, subtitle: n === 1 ? "checkpoint" : "checkpoints", glance: { text: `${n} checkpoint${n === 1 ? "" : "s"}`, icon: "history" },
    items: checkpoints.slice(0, limit).map((c) => ({
      id: c.id, title: nameOf(c.path), subtitle: [checkpointNameShown(c.label), folderShown(c.path)].filter(Boolean).join(" · "),
      icon: "history", time: c.createdAt, open: { app: APP, view: "main", params: { checkpoints: true as const, path: c.path } },
    })),
    ...actions,
  };
}
/** A file's name in a button: its start and its ending. */
const short = (name: string) => (name.length <= 16 ? name : `${name.slice(0, 7)}…${name.slice(-8)}`);
