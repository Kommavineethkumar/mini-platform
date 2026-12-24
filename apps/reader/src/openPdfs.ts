// Open PDFs as sidebar rows, the rules (the view's half is useOpenPdfs.ts): one row per workspace PDF the person has open, each
// in a Reader view of its own. A pinned PDF has a row already (place.ts), so while it is pinned that row is its only one, and it
// says which view shows it. Pure: no sidebar, no session.
import type { OpenItem } from "@mini/sdk/openItems";
import type { SidebarEntry } from "@mini/types";
import { basename } from "./policy";
import type { DocState } from "./session";

/** Starts the ids of the open rows; a pinned PDF's row id is its path alone. */
export const OPEN_PREFIX = "open:";
export const openRowId = (path: string) => OPEN_PREFIX + path;
/** The open row of a PDF that is not at `path` any more, to take off: not while a view still shows it. */
export const leftRow = (rows: readonly SidebarEntry[], path: string): string[] =>
  rows.filter((r) => r.id === openRowId(path) && !r.ownerInstance).map((r) => r.id);
export const isOpenRow = (id: string) => id.startsWith(OPEN_PREFIX);

/**
 * The view is taken by something with no open row: a file from the computer, a review, a pinned PDF, one still opening. It has a
 * character no row id may have, so `openItems` keeps the view for it and publishes nothing.
 */
export const NO_ROW: OpenItem = { key: "\u0000", title: "" };

export const folderLabel = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) || "Workspace folder";

/** The PDF this view shows, or asks a password for. "" for none, and for one that is not this workspace's file. */
export const shownPath = (s: Pick<DocState, "status" | "path">, here: boolean): string => ((s.status === "ready" || s.status === "password") && here ? s.path : "");

/** Does the view show anything that opening another PDF would take the place of? An error is not kept. */
export const occupied = (s: Pick<DocState, "status">): boolean => s.status !== "idle" && s.status !== "error";

/**
 * What `openItems` is told this view shows. `here`: the open file is this workspace's. `pinned`: undefined while that is not known.
 * `before` is the key told last: a row stays while its PDF loads again (a password was given) or its pin is being checked.
 */
export function openRow(s: Pick<DocState, "status" | "path" | "name" | "title">, here: boolean, pinned: boolean | undefined, before: string | null): OpenItem | null {
  if (!occupied(s)) return null;
  if (!s.path || !here || pinned) return NO_ROW;
  if ((s.status === "loading" || pinned === undefined) && before !== s.path) return NO_ROW;
  return { key: s.path, title: s.title.trim() || basename(s.path), subtitle: folderLabel(s.path) };
}

const heldBy = (row: SidebarEntry | undefined) => (row?.ownerInstance ? { state: row.state ?? {}, ownerInstance: row.ownerInstance } : null);
const FREE: Pick<SidebarEntry, "state" | "ownerInstance"> = { state: {}, ownerInstance: "" };
const mineNow = (me: string | undefined): Pick<SidebarEntry, "state" | "ownerInstance"> => ({ state: { active: true }, ...(me ? { ownerInstance: me } : {}) });

/**
 * The pins' rows ready to publish over `rows` (what the sidebar has now). A pin says which view shows it: this one (`me`) when it
 * shows `shown`, or the other view its row, or its open row, already named. An open row of a pinned PDF goes (`drop`). A pin that
 * was given up while another view shows it leaves that view an open row.
 */
export function pinRows(pins: readonly SidebarEntry[], rows: readonly SidebarEntry[], shown: string, me: string | undefined): { entries: SidebarEntry[]; drop: string[]; open: SidebarEntry[] } {
  const by = new Map(rows.map((r) => [r.id, r]));
  const kept = new Set(pins.map((p) => p.id));
  const entries = pins.map((p) => {
    if (p.id === shown) return { ...p, ...mineNow(me) };
    const held = heldBy(by.get(p.id)) ?? heldBy(by.get(openRowId(p.id)));
    return { ...p, ...(held && held.ownerInstance !== me ? held : FREE) };
  });
  const open = rows.filter((r) => !isOpenRow(r.id) && !kept.has(r.id) && r.ownerInstance && r.ownerInstance !== me && r.state?.active)
    .map((r): SidebarEntry => ({ id: openRowId(r.id), kind: "item", title: r.title, subtitle: folderLabel(r.id), lastActiveAt: r.lastActiveAt, state: r.state, ownerInstance: r.ownerInstance }));
  return { entries, drop: pins.map((p) => openRowId(p.id)).filter((id) => by.has(id)), open };
}

/** The rows of pinned PDFs to say again because this view (`me`) shows another PDF than they say. */
export function movedPins(rows: readonly SidebarEntry[], shown: string, me: string | undefined): SidebarEntry[] {
  return rows.filter((r) => !isOpenRow(r.id)).flatMap((r): SidebarEntry[] => {
    if (r.id === shown) return r.state?.active && r.ownerInstance === me ? [] : [{ ...r, ...mineNow(me) }];
    return me && r.ownerInstance === me ? [{ ...r, ...FREE }] : [];
  });
}
