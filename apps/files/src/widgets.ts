// The "Recent files" and "Checkpoints" widgets. Pure: from what worker.ts read to WidgetData.
import { formatBytes, isImage, isPdf, type Checkpoint } from "./core";
import { checkpointNameShown } from "./checkpointName";

const APP = "dev.mini.files";
export interface RecentFile { path: string; size: number; mtime: number }
/** A checkpoint is kept in storage, which takes 1 MiB for a value: a larger file is not offered one (worker.ts `makeCheckpoint`). */
const CHECKPOINT_MOST = 900_000;

const nameOf = (path: string) => path.split("/").at(-1) || path;
/** A row's id is at most 300 characters (CONTRACT § 3.7), or the whole widget is refused. The end of a path tells two apart. */
const rowId = (path: string) => path.slice(-300);
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
/** Where a file is, short enough for a row: a deep folder keeps its last two names. */
export function folderShown(path: string): string {
  const parts = folderOf(path).split("/").filter(Boolean).map((p) => (p.length > 60 ? `${p.slice(0, 59)}…` : p));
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
  footer?: { text: string; open: { app: string; view: string; params: { folder: string } } };
  /** The folder it was chosen to show, by its name, or that this folder is gone. */
  chosen?: { text?: string; gone?: string };
}

export function recentFilesWidget(records: readonly RecentFile[], limit = 5, now = Date.now()): FilesWidget {
  const title = "Recent files";
  const n = records.length;
  if (!n) return { kind: "empty", title, updatedAt: now, glance: { text: "No recent files", icon: "file" }, empty: { text: "Open a file in Files and it waits here." } };
  return {
    kind: "list", title, updatedAt: now, value: n, subtitle: n === 1 ? "file" : "files", glance: { text: `${n} recent file${n === 1 ? "" : "s"}`, icon: "file" },
    items: records.slice(0, limit).map((r) => ({
      id: rowId(r.path), title: nameOf(r.path), subtitle: [folderShown(r.path), formatBytes(r.size)].filter(Boolean).join(" · "),
      icon: iconOf(r.path), time: r.mtime, open: { app: APP, view: "main", params: { path: r.path } },
    })),
  };
}

/** The workspace folder itself, as a choice: "" is what the widget shows by itself. */
export const ROOT_CHOICE = ".";
/** The same widget, set to one folder: its newest files, whoever put them there (a scan, a download, an agent). */
export function folderFilesWidget(folder: string, files: readonly RecentFile[], limit = 5, now = Date.now()): FilesWidget {
  const base = { title: "Recent files", updatedAt: now, chosen: { text: nameOf(folder) || "Workspace folder" }, footer: { text: "Open folder", open: { app: APP, view: "main", params: { folder } } } };
  const n = files.length;
  if (!n) return { ...base, kind: "empty", glance: { text: "No files yet", icon: "folder" }, empty: { text: "No files in this folder yet. New ones show up here." } };
  return {
    ...base, kind: "list", value: n, subtitle: n === 1 ? "file" : "files", glance: { text: `${n > 9999 ? "9999+" : n} file${n === 1 ? "" : "s"}`, icon: "folder" },
    items: [...files].sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path)).slice(0, limit).map((r) => ({
      id: rowId(r.path), title: nameOf(r.path), subtitle: formatBytes(r.size), icon: iconOf(r.path), time: r.mtime, open: { app: APP, view: "main", params: { path: r.path } },
    })),
  };
}

/** What there is to choose: the workspace folder, the bookmarked folders, the ones files were opened from lately, then the rest at the top. */
export function folderChoices({ bookmarks, recent, top, chosen }: { bookmarks: readonly string[]; recent: readonly RecentFile[]; top: readonly string[]; chosen?: string }): { value: string; label: string; hint?: string }[] {
  const all = new Map<string, string>();
  const add = (path: string, hint: string) => { if (path && !all.has(path)) all.set(path, hint); };
  for (const p of bookmarks) add(p, "Bookmarked");
  for (const r of recent) add(folderOf(r.path), "Used lately");
  for (const p of top) add(p, "");
  if (chosen) add(chosen, "");
  return [{ value: ROOT_CHOICE, label: "Workspace folder" }, ...[...all].map(([path, hint]) => {
    const inside = folderOf(path);
    const said = [inside ? `in ${folderShown(path)}` : "", hint].filter(Boolean).join(" · ");
    return { value: path, label: nameOf(path), ...(said ? { hint: said } : {}) };
  })];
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
    kind: "list", title, updatedAt: now, value: n, subtitle: "kept", glance: { text: `${n} checkpoint${n === 1 ? "" : "s"}`, icon: "history" },
    items: checkpoints.slice(0, limit).map((c) => ({
      id: c.id, title: nameOf(c.path), subtitle: [checkpointNameShown(c.label), folderShown(c.path)].filter(Boolean).join(" · "),
      icon: "history", time: c.createdAt, open: { app: APP, view: "main", params: { checkpoints: true as const, path: c.path } },
    })),
    ...actions,
  };
}
/** A file's name in a button: its start and its ending. */
const short = (name: string) => (name.length <= 16 ? name : `${name.slice(0, 7)}…${name.slice(-8)}`);
