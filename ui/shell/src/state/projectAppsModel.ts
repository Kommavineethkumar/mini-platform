// Which of the apps a team made belong to which of its projects: the entries of the workspace's core room `projectapps`, and the made apps
// set out by them (docs/design/library-made.md, "By project"). Pure, unit tested. One entry stands for one app in one project, so an app can be
// in several, and two people who arrange at once never undo each other. It holds two ids and no names: whoever reads it names the project from
// what their own account lists, and the app from their own catalogue.
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";

/** A project's own id, or an app's, as an entry may carry it. */
const PART = /^[A-Za-z0-9._-]{1,120}$/;
const LEAD = "in";
/** The most entries that are looked at: a room is written by others. */
const MOST = 2000;

/** The Portal's own id of a project, however the account's list spells it. */
export const plainId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
/** The entry for this app in this project; null for ids that no entry can carry. */
export const placeEntry = (project: string, app: string): string | null => (PART.test(plainId(project)) && PART.test(app) ? `${LEAD}~${plainId(project)}~${app}` : null);

/** The apps of each project, by the project's plain id. */
export type Places = ReadonlyMap<string, ReadonlySet<string>>;
export const NO_PLACES: Places = new Map();
export function placesOf(entries: readonly Pick<CoreEntry, "id" | "value">[]): Places {
  const out = new Map<string, Set<string>>();
  for (const e of entries.slice(0, MOST)) {
    const [lead, project = "", app = "", more] = e.id.split("~");
    if (lead !== LEAD || more !== undefined || !PART.test(project) || !PART.test(app) || (e.value as { v?: unknown } | null)?.v !== 1) continue;
    out.set(project, (out.get(project) ?? new Set()).add(app));
  }
  return out;
}
export const isIn = (places: Places, project: string, app: string): boolean => places.get(plainId(project))?.has(app) ?? false;

/** One app put into a project (`on`) or taken out of it. */
export interface Move { project: string; app: string; on: boolean }
/** Those that change something, as things stand. */
export const realMoves = (places: Places, moves: readonly Move[]): Move[] => moves.filter((m) => placeEntry(m.project, m.app) && isIn(places, m.project, m.app) !== m.on);
export const moveOps = (moves: readonly Move[]): CoreOp[] => moves.flatMap((m): CoreOp[] => { const id = placeEntry(m.project, m.app); return !id ? [] : [m.on ? { op: "set", id, value: { v: 1 } } : { op: "del", id }]; });
/** The places after these moves. */
export function moved(places: Places, moves: readonly Move[]): Places {
  const out = new Map([...places].map(([k, v]) => [k, new Set(v)]));
  for (const { project, app, on } of moves) { const k = plainId(project), of = out.get(k) ?? new Set<string>(); if (on) of.add(app); else of.delete(app); if (of.size) out.set(k, of); else out.delete(k); }
  return out;
}

export interface ProjectName { id: string; name: string }
/** What of a listing says whether its app can be put into a project. */
export interface Listed { id: string; entry: { scopeKind?: string; forPeople?: boolean } }
/** An app for a project alone is in that one by itself. One for chosen people stays out: the room would tell everyone here that it exists. */
export const canMove = (a: Listed): boolean => a.entry.scopeKind !== "project" && !a.entry.forPeople;

export interface Group<A> { project: ProjectName; apps: A[] }
/**
 * The apps by project, each project by its name, and those in none. With `at`, the project in front, only that one is set apart: with what was put
 * into it and what is shared with it alone. A project the person can't see is in none of `projects`, so nothing here names it.
 */
export function byProject<A extends Listed>(apps: readonly A[], places: Places, projects: readonly ProjectName[], at?: string): { groups: Group<A>[]; rest: A[] } {
  const own = (p: ProjectName, a: A) => isIn(places, p.id, a.id) || (!!at && a.entry.scopeKind === "project");
  const groups = projects.filter((p) => !at || plainId(p.id) === plainId(at)).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
    .map((project) => ({ project, apps: apps.filter((a) => own(project, a)) })).filter((g) => g.apps.length);
  const placed = new Set(groups.flatMap((g) => g.apps.map((a) => a.id)));
  return { groups, rest: apps.filter((a) => !placed.has(a.id)) };
}
/** The names of the projects an app is in, by name. */
export const projectsWith = (app: string, places: Places, projects: readonly ProjectName[]): ProjectName[] => projects.filter((p) => isIn(places, p.id, app)).sort((a, b) => a.name.localeCompare(b.name));
