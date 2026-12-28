// What a team is working from (docs/design/portal-collaboration-and-pm.md, § 3): the boards, notes, files and events its apps name,
// as Mini keeps them in a workspace or project. Two rooms hold them, the team shelf and the index of discussions; here they become
// one list, a row for each item, in the order a person needs them. Pure: sections/TeamItems.tsx reads, draws and opens.
//
// A teammate's Mini wrote both rooms. Each entry goes through the parsers all of Mini uses, a title that reads as one of Mini's own
// is no title, and a time from the future is not believed.
//
// Mini's search reads the same list in the worker (launcher.ts), so nothing here may bring in a module that needs a page.
import { CORE_APP, parseCoreDoc } from "@mini/types/coreRoom";
import { parseEntry, withWords, type Actor, type DiscussionEntry } from "@mini/types/discussionIndex";
import { conversationWords } from "@mini/types/itemDiscussion";
import { SHELF_MAX, parseShelfEntry, shelfOrder } from "@mini/types/teamShelf";
import type { Place } from "./itemDiscussions";
import type { MeWorkspace } from "./types";
import { bare, plural, workspaceDisplayNames } from "./util";

const DAY = 86_400_000;
/** Rows before "Show all". */
export const TEAM_LIMIT = 5;
/** Home lists what was kept or talked about in this many days, and whatever is with the person however old it is. */
export const TEAM_DAYS = 14;
/** The most workspaces and projects Home reads. */
export const TEAM_PLACES = 24;
/** Chips above a long list: this many apps to need them, and the most of them beside "All". */
const CHIP_APPS = 3;
const CHIPS_MAX = 5;
const PORTAL = "dev.mini.portal";

export interface TeamItem {
  /** The same on the shelf and in the index, so an item that is in both is one row. */
  id: string;
  app: string;
  view?: string;
  key: string;
  title: string;
  place: Place;
  /** On the team shelf: who put it there, and their line about it. */
  kept?: { by: Actor; via?: string; note?: string; at: number };
  /** Its discussion. */
  talk?: { count: number; last: Actor; at: number; resolved: boolean };
  /** Who it was handed to; not once its discussion is resolved. */
  with?: NonNullable<DiscussionEntry["with"]>;
}

/** Is it this project itself? An open project is a shared item of the Portal (sharedProject.ts). */
export const isProject = (e: Pick<TeamItem, "app" | "key">, id: string): boolean => e.app === PORTAL && e.key === `project:${bare(id)}`;

export const isWith = (i: Pick<TeamItem, "with">, me: string): boolean => !!me && i.with?.to.id === me;

/**
 * The items of one place from its two rooms, as the Portal answered them: first what is with this person, then the shelf in its own
 * order, then open discussions with the newest first. An open project is a shared item too; in its own list it is left out.
 */
export function teamItems(rooms: { shelf?: unknown; items?: unknown }, place: Place, me: string): TeamItem[] {
  const mayShow = (e: { app: string; key: string; title: string }) => e.app !== CORE_APP && conversationWords(e.title) === null && !(place.kind === "project" && isProject(e, place.id));
  const kept = shelfOrder(parseCoreDoc(rooms.shelf).entries.flatMap((e) => { const s = parseShelfEntry(e); return s ? [s] : []; })).slice(0, SHELF_MAX).filter(mayShow);
  const talks = new Map(parseCoreDoc(rooms.items).entries.flatMap((e) => { const d = parseEntry(e); return d && mayShow(d) ? [[d.id, d] as const] : []; }));
  const talkOf = (d: DiscussionEntry | undefined): Pick<TeamItem, "talk" | "with"> => d
    ? { talk: { count: d.count, last: d.last, at: d.lastAt, resolved: !!d.resolved }, ...(d.with && !d.resolved ? { with: d.with } : {}) } : {};
  const named = (e: { id: string; app: string; view?: string; key: string; title: string }) => ({ id: e.id, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, place });
  const onShelf = new Set(kept.map((e) => e.id));
  const all: TeamItem[] = [
    ...kept.map((e) => ({ ...named(e), kept: { by: e.by, ...(e.via ? { via: e.via } : {}), ...(e.note ? { note: e.note } : {}), at: e.at }, ...talkOf(talks.get(e.id)) })),
    ...[...talks.values()].filter((d) => !onShelf.has(d.id) && !d.resolved && (d.count > 0 || d.with))
      .sort((a, b) => b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1)).map((d) => ({ ...named(d), ...talkOf(d) })),
  ];
  const mine = all.filter((i) => isWith(i, me)).sort((a, b) => (b.with?.at ?? 0) - (a.with?.at ?? 0));
  return [...mine, ...all.filter((i) => !isWith(i, me))];
}

/** The one fact worth a line: who has it, why it is here, what was said, or who kept it. When it happened is `itemAt`. */
export function itemWords(i: TeamItem, me: string): string {
  const name = (a: Actor) => (a.id === me ? "you" : a.name);
  if (i.with) return withWords(i.with, me);
  if (i.kept?.note) return i.kept.note;
  if (i.talk && !i.talk.resolved && i.talk.count > 0) return `${plural(i.talk.count, "comment")}${i.talk.count > 1 ? ", last" : ""} from ${name(i.talk.last)}`;
  return i.kept ? `Kept by ${name(i.kept.by)}${i.kept.via ? ` via ${i.kept.via}` : ""}` : "";
}

/** When something last happened to it, or 0 when no time given can be right. A teammate's clock may run a little ahead. */
export function itemAt(i: TeamItem, now: number): number {
  const open = i.talk && !i.talk.resolved ? i.talk.at : 0;
  return Math.max(0, ...[i.kept?.at ?? 0, open, i.with?.at ?? 0].filter((t) => t < now + DAY).map((t) => Math.min(t, now)));
}

// ---------------------------------------------------------------- across workspaces and projects

/** A place to read, and what people call it: "Design › Launch". */
export interface NamedPlace { place: Place; name: string; /** Another workspace owns it: this one's members are in it only when they were added. */ shared?: true }

/** Every workspace of the organisation with its projects after it, as the session lists them. */
export function placesOf(workspaces: readonly MeWorkspace[]): NamedPlace[] {
  const names = workspaceDisplayNames(workspaces), seen = new Set<string>();
  return workspaces.flatMap((w): NamedPlace[] => {
    const id = bare(w.id), name = names.get(w.id) ?? w.name;
    return [{ place: { kind: "workspace", id }, name }, ...w.projects.map((p): NamedPlace => ({ place: { kind: "project", id: bare(p.id), workspaceId: id }, name: `${name} › ${p.name}`, ...(p.sharedFrom ? { shared: true } : {}) }))];
  }).filter(({ place }) => { const at = `${place.kind}/${place.id}`; if (seen.has(at)) return false; seen.add(at); return true; });
}

/** What is with this person anywhere, then what was kept or talked about lately; each with the newest first. */
export function lately<T extends { item: TeamItem }>(rows: readonly T[], me: string, now: number): T[] {
  const newest = (list: T[]) => list.sort((a, b) => itemAt(b.item, now) - itemAt(a.item, now));
  return [
    ...newest(rows.filter((r) => isWith(r.item, me))),
    ...newest(rows.filter((r) => !isWith(r.item, me) && now - itemAt(r.item, now) < TEAM_DAYS * DAY)),
  ];
}

/** Do `each` for a list, at most `atOnce` at a time, in order. Stops starting more once `go` says no; those are left out. */
export async function inTurn<T, R>(list: readonly T[], atOnce: number, each: (one: T) => Promise<R>, go: () => boolean = () => true): Promise<R[]> {
  const out = new Map<number, R>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => {
    while (next < list.length && go()) { const i = next++; out.set(i, await each(list[i] as T)); }
  }));
  return [...out].sort(([a], [b]) => a - b).map(([, r]) => r);
}

// ---------------------------------------------------------------- finding

/** What an item is found by: its title and the line on the shelf about it. */
export const itemText = (i: TeamItem): string => `${i.title} ${i.kept?.note ?? ""}`;

/** The rows that hold every word typed, in the order they had. Nothing typed leaves them all. */
export function findRows<T>(rows: readonly T[], q: string, text: (row: T) => string): T[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => { const hay = text(r).toLowerCase(); return words.every((w) => hay.includes(w)); });
}

// ---------------------------------------------------------------- the chips

export interface AppChip { apps: readonly string[]; name: string; count: number }
/** A chip for each app of a long list with several apps in it, the most used first; past five the rest share one. Else none. */
export function appChips(rows: readonly { app: string; name: string }[]): AppChip[] {
  const by = new Map<string, AppChip>();
  for (const r of rows) by.set(r.app, { apps: [r.app], name: r.name, count: (by.get(r.app)?.count ?? 0) + 1 });
  if (rows.length <= TEAM_LIMIT || by.size < CHIP_APPS) return [];
  const chips = [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (chips.length <= CHIPS_MAX) return chips;
  const rest = chips.slice(CHIPS_MAX - 1);
  return [...chips.slice(0, CHIPS_MAX - 1), { apps: rest.flatMap((c) => c.apps), name: "Other apps", count: rest.reduce((n, c) => n + c.count, 0) }];
}

/** The chips of a list with a search over it: the same apps in the same order while one types, counting what was found. An app with nothing in it goes, unless it is the one picked. */
export function foundChips(all: readonly { app: string; name: string }[], found: readonly { app: string }[], pick: string): AppChip[] {
  const chips = appChips(all).map((c) => ({ ...c, count: found.filter((r) => c.apps.includes(r.app)).length })).filter((c) => c.count > 0 || c.apps[0] === pick);
  return chips.length > 1 || chips.some((c) => c.apps[0] === pick) ? chips : [];
}
