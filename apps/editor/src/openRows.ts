// The files open in the Editor, as rows in Mini's sidebar beside the pinned ones (docs/design/open-apps.md): a press goes to the file, so
// moving between files works from any app. The pinned rows are place.ts's; a file that is both is its pinned row, marked as open. With
// two Editor panes the sidebar lists the files of the one used last: each says its own when it is shown. Pure: no DOM, no host.
import { basename, dirname } from "./paths";
import { type FileEntry, pinnable } from "./place";

export interface OpenFile { path: string; name: string; dirty: boolean }
export type FileRow = Omit<FileEntry, "lastActiveAt"> & { lastActiveAt?: number; state?: { active?: boolean; unread?: boolean }; ownerInstance?: string };

/** The menu of a file that is open: Close. The id says the row is something open, so Mini gives it a × (CONTRACT § 3.4). */
export const CLOSE_FILE = "close";

/** Pinned files first, as they were, then the other open ones in the order of the tabs. A draft with no file yet has no row. */
export function fileRows(pins: readonly FileEntry[], open: readonly OpenFile[], active: string | null, me: string): FileRow[] {
  const tabs = new Map(open.map((t) => [t.path, t]));
  const pinned = new Set(pins.map((p) => p.id));
  const names = new Map<string, number>();
  for (const t of open) names.set(t.name, (names.get(t.name) ?? 0) + 1);
  const mark = (path: string): Pick<FileRow, "state" | "ownerInstance"> => (path === active ? { state: { active: true }, ...(me ? { ownerInstance: me } : {}) } : {});
  const rows: FileRow[] = pins.map((p) => (tabs.has(p.id) ? { ...p, ...mark(p.id), actions: [...p.actions, { id: CLOSE_FILE, label: "Close" }] } : p));
  for (const t of open) {
    if (pinned.has(t.path) || !pinnable(t.path)) continue;
    const dir = dirname(t.path);
    rows.push({
      id: t.path, kind: "item", title: (names.get(t.name) ?? 0) > 1 && dir ? `${t.name} · ${dir}` : t.name || basename(t.path),
      subtitle: t.dirty ? "Not saved yet" : dir || "Workspace folder", ...mark(t.path), actions: [{ id: CLOSE_FILE, label: "Close" }],
    });
  }
  return rows;
}
