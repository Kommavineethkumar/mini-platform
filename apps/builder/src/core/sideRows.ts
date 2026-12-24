// Your apps in Mini's sidebar (docs/design/open-apps.md): one row per kept app, so going from one to another is a press there. Several
// Builder views can be open at once (one builds while the person works in another), and each publishes only what it knows: the row
// of the app it has open, and rows that are new, changed or gone in the kept list. So no view undoes what another just said.
// Pure: no DOM, no host.
import type { SidebarEntry } from "@mini/sdk";
import { type AppMark, faceFrom, faceUrl } from "./appIcon";
import type { ProjectInfo } from "./persist";

/** Rows kept in the sidebar: the apps changed last. The rest are under Your apps. */
export const MAX_ROWS = 40;
/** A view that builds says so again this often, and a row that has said nothing for longer is from a view that is gone. */
export const BEAT_MS = 30_000;
const DEAD_MS = 3 * BEAT_MS;
const PREFIX = "app:";
const TITLE_MAX = 120;

export const rowOf = (project: string): string => `${PREFIX}${project}`;
/** The app a row is, or null for one that is not ours. */
export const projectOfRow = (id: unknown): string | null => (typeof id === "string" && id.startsWith(PREFIX) && id.length > PREFIX.length ? id.slice(PREFIX.length) : null);

/** What this view shows now. */
export interface ThisView {
  /** The view's own id in Mini. */
  me: string;
  /** The app it has open, and its name as it is now; none on Start. */
  project?: string;
  name?: string;
  /** Its icon as it is now, which the kept list may not have yet. */
  mark?: AppMark;
  /** A build runs here. */
  building: boolean;
  /** The build waits for Allow or Not now. */
  asks: boolean;
  /** A build ended here while nobody looked. */
  news: boolean;
}

type Row = Pick<SidebarEntry, "id" | "kind" | "title" | "icon" | "subtitle" | "lastActiveAt" | "state" | "ownerInstance" | "order" | "actions">;
/** A row's menu, in the words Start uses for the same app. Mini draws a pin on a row that offers `unpin` (CONTRACT § 3.4). */
export const PIN = "pin", UNPIN = "unpin", NAME = "name";
const menu = (pinned: boolean) => [pinned ? { id: UNPIN, label: "Unpin" } : { id: PIN, label: "Pin to top" }, { id: NAME, label: "Name and icon…" }];
const titled = (name: string | undefined): string => (name?.trim() || "New app").slice(0, TITLE_MAX);

/** The kept apps that another view of Builder is building now, by its rows. */
export const buildingIn = (have: readonly SidebarEntry[], now: number): ReadonlySet<string> =>
  new Set(have.filter((e) => e.state?.loading && now - (e.lastActiveAt ?? 0) <= DEAD_MS).flatMap((e) => projectOfRow(e.id) ?? []));

/** The changes that bring `have` (this app's rows as Mini has them) in line with the kept apps, the ones pinned on Start and this view. */
export function rowChanges(have: readonly SidebarEntry[], projects: readonly ProjectInfo[], view: ThisView, now: number, pins: readonly string[] = []): { upsert: Row[]; remove: string[] } {
  const was = new Map(have.map((e) => [e.id, e]));
  const byTime = projects.filter((p) => !p.id.startsWith("legacy:")).sort((a, b) => b.updatedAt - a.updatedAt);
  const on = new Set(pins), top = byTime.filter((p) => on.has(p.id));
  const kept = [...top, ...byTime.filter((p) => !on.has(p.id))];
  const listed = kept.filter((p, i) => i < MAX_ROWS || p.id === view.project);
  const upsert: Row[] = [];
  for (const p of listed) {
    const id = rowOf(p.id), old = was.get(id);
    const mine = view.project === p.id;
    // The row of an app open in another view is that view's to change, but for a name or a time that is newer here. What a view
    // that is gone left behind (it was closed while it built) is cleared.
    const others = !mine && !!old?.ownerInstance && old.ownerInstance !== view.me;
    const dead = others && !!old?.state?.loading && now - (old.lastActiveAt ?? 0) > DEAD_MS;
    const theirs = others && !dead;
    const state = mine ? { active: true, ...(view.building ? { loading: true } : {}), ...(view.asks || view.news ? { unread: true } : {}) } : theirs ? old?.state ?? {} : {};
    const subtitle = mine ? (view.asks ? "Needs your answer" : view.building ? "Building" : undefined) : theirs ? old?.subtitle : undefined;
    const said = subtitle ?? (!theirs && p.ask !== undefined && !(mine && view.mark) ? "Not made yet" : undefined);
    const title = titled(mine ? view.name ?? p.name : p.name || (theirs ? old?.title : undefined) || p.ask);
    const mark = (mine ? view.mark : undefined) ?? p.mark;
    const row: Row = {
      id, kind: "item", title, ...(mark ? { icon: faceUrl(faceFrom({ id: p.id, name: title, mark })) } : {}), ...(said ? { subtitle: said } : {}), state,
      lastActiveAt: mine && view.building ? now : Math.max(p.updatedAt, theirs ? old?.lastActiveAt ?? 0 : 0),
      // Mini keeps an owner it is not given, so letting go of a row is said out loud.
      ownerInstance: mine ? view.me : theirs ? old?.ownerInstance ?? "" : "",
      // Only the pinned rows have a place of their own, before the others.
      ...(on.has(p.id) ? { order: top.indexOf(p) } : {}), actions: menu(on.has(p.id)),
    };
    if (!old || differs(old, row, mine && view.building)) upsert.push(row);
  }
  const ids = new Set(listed.map((p) => rowOf(p.id)));
  return { upsert, remove: have.filter((e) => !ids.has(e.id)).map((e) => e.id) };
}

function differs(old: SidebarEntry, row: Row, beat: boolean): boolean {
  return beat || old.title !== row.title || (old.icon ?? "") !== (row.icon ?? "") || (old.subtitle ?? "") !== (row.subtitle ?? "") || (old.ownerInstance ?? "") !== (row.ownerInstance ?? "")
    || (old.lastActiveAt ?? 0) !== (row.lastActiveAt ?? 0) || old.order !== row.order || old.actions?.[0]?.id !== row.actions?.[0]?.id || (["active", "loading", "unread"] as const).some((k) => !!old.state?.[k] !== !!row.state?.[k]);
}
