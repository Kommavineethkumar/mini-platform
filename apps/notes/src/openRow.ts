// The row of the note a view shows, in Mini's sidebar (docs/design/open-apps.md, CONTRACT § 3.4). The worker publishes the rows of
// the pinned and the recent notes (worker.ts `publishSidebar`); a view marks the one it shows as its own, so a press on it goes back
// to that view, and adds a row when the note is on neither list. Such a row is there only because the note is open: it can be closed,
// and it goes when its view shows another note. Pure, shared by the worker and the view: titles only, never a note's words.
import type { SidebarEntry } from "@mini/types";
import { noteActions, titleOf, type Note } from "./core";

/** The last row, when there are more notes than rows. A note's id starts with `n_`, so this is never one. */
export const ALL_NOTES_ROW: SidebarEntry = { id: "all-notes", kind: "item", title: "All notes", private: false };
/** Rows that are only open, at most: a view that went away leaves its row, and it opens the note again until it is closed. */
export const MAX_ONLY_OPEN = 10;

const CLOSE = { id: "close", label: "Close" };
/** Is the row there only because its note is open? */
export const isOnlyOpen = (r: SidebarEntry): boolean => !!r.actions?.some((a) => a.id === CLOSE.id);

const mark = (owner: string): Pick<SidebarEntry, "state" | "ownerInstance"> => ({ state: { active: true }, ownerInstance: owner });
const onlyOpenRow = (id: string, title: string, pinned: boolean, at: number, owner?: string): SidebarEntry =>
  ({ id, kind: "item", title, lastActiveAt: at, actions: [...noteActions(pinned), CLOSE], ...(owner ? mark(owner) : {}) });

/** Worker: the open notes among the `stored` rows that are on neither list, the ones opened last first. */
export function onlyOpenIds(listed: readonly SidebarEntry[], stored: readonly SidebarEntry[]): string[] {
  const has = new Set(listed.map((r) => r.id));
  return stored.filter((r) => (r.ownerInstance || isOnlyOpen(r)) && !has.has(r.id) && r.id !== ALL_NOTES_ROW.id)
    .sort((a, b) => Number(!!b.ownerInstance) - Number(!!a.ownerInstance) || (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0))
    .slice(0, MAX_ONLY_OPEN).map((r) => r.id);
}

/** Worker: the `listed` rows with the marks the views made on the `stored` ones, then the notes that are only open. `noteOf` finds a live note. */
export function withOpenRows(listed: readonly SidebarEntry[], stored: readonly SidebarEntry[], noteOf: (id: string) => Pick<Note, "text" | "pinned"> | undefined): SidebarEntry[] {
  const was = new Map(stored.map((r) => [r.id, r]));
  const rows = listed.map((r) => { const owner = was.get(r.id)?.ownerInstance; return owner ? { ...r, ...mark(owner) } : r; });
  for (const id of onlyOpenIds(listed, stored)) {
    const n = noteOf(id), r = was.get(id);
    if (n) rows.push(onlyOpenRow(id, titleOf(n.text), n.pinned, r?.lastActiveAt ?? 0, r?.ownerInstance));
  }
  return rows;
}

export interface ShownNote { id: string; title: string; pinned: boolean }

/**
 * View: what to change in `rows` so that view `me` marks the note it shows (`null` for none) and nothing else. A note another view
 * marks is taken over only with `take` (this view just opened it or came back in front). `keep`: this view goes away, so its row
 * stays and opens the note again.
 */
export function markChanges(rows: readonly SidebarEntry[], me: string, shown: ShownNote | null, now: number, how: { take?: boolean; keep?: boolean } = {}): { upsert: SidebarEntry[]; remove: string[] } {
  const upsert: SidebarEntry[] = [], remove: string[] = [];
  for (const r of rows) {
    if (r.ownerInstance !== me || r.id === shown?.id) continue;
    // `ownerInstance: ""` because an upsert keeps the owner it is not given.
    if (isOnlyOpen(r) && !how.keep) remove.push(r.id);
    else upsert.push({ ...r, state: {}, ownerInstance: "" });
  }
  if (!shown) return { upsert, remove };
  const was = rows.find((r) => r.id === shown.id);
  if (!was) {
    upsert.push(onlyOpenRow(shown.id, shown.title, shown.pinned, now, me));
    // A new row goes last, and "All notes" stays under it.
    if (rows.some((r) => r.id === ALL_NOTES_ROW.id)) { remove.push(ALL_NOTES_ROW.id); upsert.push(ALL_NOTES_ROW); }
  } else if (was.ownerInstance === me ? !was.state?.active : !was.ownerInstance || how.take) upsert.push({ ...was, ...mark(me) });
  return { upsert, remove };
}
