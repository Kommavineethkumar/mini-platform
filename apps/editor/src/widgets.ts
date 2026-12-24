// The Editor's widget (CONTRACT § 3.7): the workspace folder and what changed in it lately. Pure shaping plus a bounded walk
// over a `list` function, so the worker only supplies host.fs and the tests supply a fake folder. No DOM, no ctx.
// The "Recent files" widget (`recentWidget`) shapes the list the view keeps in storage.kv (recent.ts): the files the person
// opened, not what changed on disk.
import { IGNORE_DIRS, basename, dirname, join, langOf } from "./paths";
import { readRecent } from "./recent";

export const APP_ID = "dev.mini.editor";
const LIMIT = 6;
/** The start of the person's own day `ago` days back: "today" is since midnight, not the last 24 hours. */
const dayStart = (now: number, ago = 0): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago).getTime(); };
/** The walk reads at most this many folders and entries, and goes this deep: a widget must stay cheap. */
export const WALK = { dirs: 60, entries: 3000, depth: 6 } as const;

export interface FsListEntry { name: string; kind: string; size?: number; mtime?: number | null }
export interface Changed { path: string; mtime: number }

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "");

/** The host says there is no workspace folder (same reading as `isNoWorkspace` in files.ts, which needs the UI's `mini`). */
export function isNoWorkspaceError(e: unknown): boolean {
  const x = e as { code?: string; message?: string; detail?: { reason?: string } };
  if (x?.detail?.reason === "no_workspace_folder") return true;
  if (x?.code === "forbidden") return /no folder is available/i.test(x?.message ?? "");
  return (x?.code === "not_found" || x?.code === "invalid_input") && /workspace/i.test(x?.message ?? "");
}

/** Walk the workspace breadth first, skipping ignored and hidden folders, and keep each file's change time. */
export async function scanChanged(list: (dir: string) => Promise<FsListEntry[]>): Promise<{ files: Changed[]; truncated: boolean }> {
  const files: Changed[] = [];
  const queue: [string, number][] = [["", 0]];
  let dirs = 0, seen = 0, truncated = false;
  while (queue.length) {
    if (dirs >= WALK.dirs) { truncated = true; break; }
    const [dir, depth] = queue.shift()!;
    dirs++;
    let entries: FsListEntry[];
    try { entries = await list(dir); } catch (e) { if (dir === "") throw e; continue; }
    for (const e of Array.isArray(entries) ? entries : []) {
      if (!e || typeof e.name !== "string" || !e.name) continue;
      if (++seen > WALK.entries) return { files, truncated: true };
      if (e.kind === "dir") {
        if (IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
        if (depth < WALK.depth) queue.push([join(dir, e.name), depth + 1]); else truncated = true;
      } else if (e.kind === "file" && e.name !== ".DS_Store" && typeof e.mtime === "number" && Number.isFinite(e.mtime) && e.mtime > 0) {
        files.push({ path: join(dir, e.name), mtime: e.mtime });
      }
    }
  }
  return { files, truncated };
}

export const iconOf = (name: string) => { const l = langOf(name); return l === "markdown" ? "doc" : l ? "code" : "file"; };

/**
 * The project widget: folder name, how many files changed today (or this week, when none did), and the files changed most recently. First of all the
 * line the person edited last (`last`, from lastWork.ts), which opens there.
 */
export function projectWidget(o: { name?: string | null; files: Changed[]; truncated?: boolean; now?: number; noWorkspace?: boolean; last?: { path: string; line: number; at: number } }) {
  const now = o.now ?? Date.now();
  if (o.noWorkspace) {
    return { kind: "empty" as const, title: "Project", updatedAt: now, empty: { text: "No workspace folder yet. Choose one in Settings, under Workspaces, and its files show here." }, glance: { text: "No folder", icon: "folder" } };
  }
  const name = clip(clean(o.name) || "Workspace", 60);
  const files = o.files.filter((f) => f && typeof f.path === "string" && f.path && Number.isFinite(f.mtime));
  if (!files.length) {
    return { kind: "empty" as const, title: name, updatedAt: now, empty: { text: "No files in this folder yet. Create one in the Editor." }, glance: { text: "No files", icon: "folder" } };
  }
  const recent = [...files].sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
  const since = (ago: number) => { const from = dayStart(now, ago); return recent.filter((f) => f.mtime >= from).length; };
  const today = since(0), week = since(6);
  const more = o.truncated ? "+" : "";
  const { last } = o, row = (path: string, time: number) => {
    const dir = dirname(path);
    return {
      id: clip(path, 100), title: clip(basename(path), 80), ...(dir ? { subtitle: clip(dir, 80) } : {}), icon: iconOf(path), time,
      private: true as const, open: { app: APP_ID, view: "main", params: { path } as { path: string; line?: number } },
    };
  };
  const items = recent.filter((f) => f.path !== last?.path).slice(0, last ? LIMIT - 1 : LIMIT).map((f) => row(f.path, f.mtime));
  if (last) {
    const it = row(last.path, last.at);
    items.unshift({ ...it, title: `${clip(basename(last.path), 60)}, line ${last.line}`, subtitle: clip(`Your last edit${it.subtitle ? ` · ${it.subtitle}` : ""}`, 80), open: { ...it.open, params: { path: last.path, line: last.line } } });
  }
  // The figure and its words read as one line: "4 changed today", "9 this week", "182 files".
  const head = today ? { value: today, subtitle: more ? "or more today" : "changed today" } : week ? { value: week, subtitle: more ? "or more this week" : "this week" } : { value: files.length, subtitle: files.length === 1 ? "file" : "files" };
  return {
    kind: "list" as const, title: name, ...head, updatedAt: now, items,
    footer: { text: o.truncated ? "Large folder, so only part of it was looked at" : `${files.length} ${files.length === 1 ? "file" : "files"}`, open: { app: APP_ID, view: "main" } },
    glance: { text: clip(today ? `${today}${more} changed today` : week ? `${week}${more} changed this week` : "No changes this week", 24), icon: "code" },
  };
}

/** The recent files widget: the files the person opened lately in this workspace, newest first, each opening in the Editor. */
export function recentWidget(o: { stored: unknown; now?: number }) {
  const now = o.now ?? Date.now();
  const files = readRecent(o.stored);
  if (!files.length) {
    return { kind: "empty" as const, title: "Recent files", updatedAt: now, empty: { text: "No recent files yet. Files you open in the Editor show up here." }, glance: { text: "No recent files", icon: "code" } };
  }
  const items = files.slice(0, LIMIT).map((f) => {
    const dir = dirname(f.path);
    return {
      id: clip(f.path, 100), title: clip(basename(f.path), 80), ...(dir ? { subtitle: clip(dir, 80) } : {}), icon: iconOf(f.path), time: f.openedAt,
      private: true as const, open: { app: APP_ID, view: "main", params: { path: f.path } },
    };
  });
  const more = files.length - items.length;
  return {
    kind: "list" as const, title: "Recent files", value: files.length, subtitle: files.length === 1 ? "recent file" : "recent files", updatedAt: now, items,
    footer: { text: more > 0 ? `${more} more in the Editor` : "Open the Editor", open: { app: APP_ID, view: "main" } },
    glance: { text: `${files.length} recent ${files.length === 1 ? "file" : "files"}`, icon: "code" },
  };
}
