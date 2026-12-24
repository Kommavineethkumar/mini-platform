// My tasks everywhere (Labs, Board's own `labsEverywhere` setting, off by default): the pure half. Which places a person has,
// what is open in each, and one list of it all by day.
//
// Two sorts of place. An organisation answers for its own tasks (`/orgs/{o}/tasks?assignee=me`), and they are held in memory only.
// A personal board is kept in its own workspace's storage, which no other workspace can read, so Board leaves a short digest of it
// in the store that follows the person on this device (digest.ts), and the other workspaces read that.
// Everything here arrives from storage, the host or a portal: read strictly, and what does not fit is left out.
import type { Context } from "@mini/types";
import { bare, dueInfo, inOrganisation, isBotTask } from "./core";
import type { Ctx } from "./core";
import { PERSONAL_COLUMNS, isPersonalState, isUntouchedStarter, upgradeAssignee } from "./personal";

export interface Named { id: string; name: string }
/** One workspace of the person's. `id` is the host's own (`acct_1/ws_2` for an organisation's). */
export type Place = { key: string; id: string; name: string; projects: Named[] } & ({ kind: "local" } | { kind: "org"; account: string; org: Named });
/** What is asked once: a personal workspace, or everything one account sees in one organisation. */
export type Source = { key: string; name: string } & ({ kind: "local"; place: Place } | OrgPart);
type OrgPart = { kind: "org"; places: Place[]; account: string; org: Named };
export interface EveryTask { key: string; id: string; title: string; column: string; due: string | null; updatedAt: number; place: Place; project: Named | null }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** One line of plain text, or "" for anything else. */
const line = (v: unknown, max = 200): string => (typeof v === "string" ? [...v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim()].slice(0, max).join("") : "");
const idOf = (v: unknown): string => (typeof v === "string" && v.length <= 200 && v.trim() === v ? v : "");
const named = (v: unknown, fallback: string): Named | null => {
  const id = isRecord(v) ? idOf(v.id) : "";
  return id ? { id, name: line((v as Record<string, unknown>).name) || fallback } : null;
};
const dayOr = (v: unknown): string | null => (typeof v === "string" && dueInfo(v, "2000-01-01") && !Number.isNaN(Date.parse(v)) ? v : null);
const timeOr = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const localKey = (workspace: string) => `local|${workspace}`;
const orgKey = (account: string, org: string) => `org|${account}|${bare(org)}`;
const placeKey = (account: string, org: string, workspace: string) => `${orgKey(account, org)}|${bare(workspace)}`;

// ---------------------------------------------------------------- places

const MAX_PLACES = 500;

/** The person's workspaces from `storage.person` `contexts`, in the host's order. Null when the answer is not a list at all. */
export function readPlaces(raw: unknown): Place[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.workspaces)) return null;
  const out = new Map<string, Place>();
  for (const w of raw.workspaces.slice(0, MAX_PLACES)) {
    const at = named(w, "Workspace");
    if (!at || !isRecord(w)) continue;
    if (w.kind === "local") { out.set(localKey(at.id), { key: localKey(at.id), kind: "local", ...at, projects: [] }); continue; }
    const account = idOf(w.account), org = named(w.org, "Organisation");
    if (w.kind !== "org" || !account || !org || !bare(at.id) || !bare(org.id)) continue;
    const projects = (Array.isArray(w.projects) ? w.projects : []).flatMap((p) => named(p, "Project") ?? []);
    const key = placeKey(account, org.id, at.id);
    out.set(key, { key, kind: "org", ...at, account, org, projects });
  }
  return [...out.values()];
}

/** What to ask, each once: every personal workspace, and every organisation of every account. */
export function sourcesOf(places: readonly Place[]): Source[] {
  const out = new Map<string, Source>();
  for (const p of places) {
    if (p.kind === "local") { out.set(p.key, { key: p.key, kind: "local", name: p.name, place: p }); continue; }
    const key = orgKey(p.account, p.org.id), was = out.get(key);
    if (was?.kind === "org") was.places.push(p);
    else out.set(key, { key, kind: "org", name: p.org.name, places: [p], account: p.account, org: p.org });
  }
  return [...out.values()];
}

/** The source the person is in now. */
export const sourceHere = (ctx: Ctx): string => (inOrganisation(ctx) ? orgKey(ctx.account ?? "", ctx.org ?? "") : localKey(ctx.workspace));

/** The board the person is on now, in words: where a quick add goes. */
export function nameHere(places: readonly Place[], ctx: Ctx): string {
  const at = places.find((p) => p.key === (inOrganisation(ctx) ? placeKey(ctx.account ?? "", ctx.org ?? "", ctx.workspace) : localKey(ctx.workspace)));
  const project = ctx.project && at?.projects.find((p) => bare(p.id) === bare(ctx.project));
  return (project ? project.name : at?.name) ?? "";
}

/** The context that opens a task's own board. */
export function contextOf(t: Pick<EveryTask, "place" | "project">): Context {
  const { place: p, project } = t;
  if (p.kind === "local") return { workspace: p.id };
  return { account: p.account, org: bare(p.org.id), workspace: `${p.account}/${bare(p.id)}`, ...(project ? { project: bare(project.id) } : {}) };
}

/** Whether a task is on the very board the person is on: the window stays where it is. */
export function onThisBoard(t: Pick<EveryTask, "place" | "project">, ctx: Ctx): boolean {
  const { place: p, project } = t;
  if (p.kind === "local") return !inOrganisation(ctx) && ctx.workspace === p.id;
  return inOrganisation(ctx) && placeKey(ctx.account ?? "", ctx.org ?? "", ctx.workspace) === p.key && bare(ctx.project) === bare(project?.id);
}

// ---------------------------------------------------------------- a personal board's digest

export const DIGEST_PREFIX = "open-tasks/v1/";
export const digestKey = (workspace: string): string => `${DIGEST_PREFIX}${workspace}`;
export const MAX_DIGEST = 200;

export interface DigestTask { id: string; title: string; column: string; due: string | null; updatedAt: number }
/** `total`: how many were open, also when fewer are kept. */
export interface Digest { v: 1; at: number; total: number; tasks: DigestTask[] }

/** Dated tasks first, the nearest date on top, then the ones changed last. */
const byDue = (a: { due: string | null; updatedAt: number }, b: { due: string | null; updatedAt: number }) =>
  (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.updatedAt - a.updatedAt;

/** What is open for the person on a saved personal board, as "My open tasks" counts it. Null when it is no board. */
export function digestOf(saved: unknown, now: number): Digest | null {
  if (!isPersonalState(saved)) return null;
  const last = PERSONAL_COLUMNS.at(-1)?.id;
  const open = saved.tasks.filter(isRecord as (t: unknown) => boolean).map(upgradeAssignee).filter((t) => t.column !== last && !isBotTask(t) && !isUntouchedStarter(t)).flatMap((t) => {
    const row = digestRow({ ...t, column: PERSONAL_COLUMNS.find((c) => c.id === t.column)?.name ?? t.column });
    return row ? [row] : [];
  }).sort(byDue);
  return { v: 1, at: now, total: open.length, tasks: open.slice(0, MAX_DIGEST) };
}

function digestRow(v: unknown): DigestTask | null {
  if (!isRecord(v)) return null;
  const id = idOf(v.id), title = line(v.title);
  return id && title ? { id, title, column: line(v.column, 60), due: dayOr(v.due), updatedAt: timeOr(v.updatedAt) } : null;
}

/** A stored digest, or null when there is none (or it is not one). */
export function readDigest(raw: unknown): Digest | null {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.tasks)) return null;
  const tasks = raw.tasks.slice(0, MAX_DIGEST).flatMap((t) => digestRow(t) ?? []);
  return { v: 1, at: timeOr(raw.at), total: Math.max(tasks.length, Math.floor(timeOr(raw.total))), tasks };
}

/** Whether two digests say the same; when they were made does not count. */
export const sameDigest = (a: Digest, b: Digest): boolean => a.total === b.total && JSON.stringify(a.tasks) === JSON.stringify(b.tasks);

// ---------------------------------------------------------------- tasks

const unique = (tasks: EveryTask[]): EveryTask[] => [...new Map(tasks.map((t) => [t.key, t])).values()];

export function localTasks(d: Digest, place: Place): EveryTask[] {
  return unique(d.tasks.map((t) => ({ ...t, key: `${place.key}|${t.id}`, place, project: null })));
}

/** An organisation's answer as open tasks. Throws, in words, when it is not a list. */
export function orgTasksOf(raw: unknown, source: Extract<Source, { kind: "org" }>): EveryTask[] {
  if (!Array.isArray(raw)) throw new Error("Board received an incomplete list.");
  return unique(raw.flatMap((t): EveryTask[] => {
    if (!isRecord(t) || t.done === true || !isRecord(t.scope)) return [];
    const row = digestRow({ ...t, column: t.columnName }), at = named(t.scope.workspace, "Workspace");
    if (!row || !at || !bare(at.id)) return [];
    const key = placeKey(source.account, source.org.id, at.id);
    // A workspace the host has not listed yet is still a place: the portal has just said the person can read it.
    const place = source.places.find((p) => p.key === key) ?? { key, kind: "org" as const, id: `${source.account}/${bare(at.id)}`, name: at.name, account: source.account, org: source.org, projects: [] };
    return [{ ...row, key: `${key}|${row.id}`, place, project: named(t.scope.project, "Project") }];
  }));
}

// ---------------------------------------------------------------- the list

export type DayKey = "overdue" | "today" | "soon" | "none";
export interface DayGroup<T> { key: DayKey; label: string; items: T[] }

/** The groups of My tasks: Overdue, Today, Upcoming, No date. Inside a dated one the nearest date is first; the rest keep their order. */
export function dayGroups<T extends { due: string | null }>(tasks: readonly T[], today: string): DayGroup<T>[] {
  const day = (key: DayKey, label: string): DayGroup<T> => ({ key, label, items: [] });
  const overdue = day("overdue", "Overdue"), now = day("today", "Today"), soon = day("soon", "Upcoming"), none = day("none", "No date");
  for (const t of tasks) {
    const d = dueInfo(t.due, today);
    (!d ? none : d.tone === "overdue" ? overdue : d.tone === "today" ? now : soon).items.push(t);
  }
  const g = [overdue, now, soon, none];
  for (const x of g) if (x !== none) x.items.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  return g.filter((x) => x.items.length);
}

/** Every place's tasks in one list, by day; inside a day the ones changed last come first. */
export const everyGroups = (tasks: readonly EveryTask[], today: string): DayGroup<EveryTask>[] =>
  dayGroups([...tasks].sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key)), today);

export const FOLD = 8;
/** What a group shows before "N more". One that is a single row over shows it: the button would take the same room. */
export const folded = <T,>(items: readonly T[], open: boolean): readonly T[] => (open || items.length <= FOLD + 1 ? items : items.slice(0, FOLD));

const LOCAL_WORD = "on this device";
/** What each place is called: its name, with the organisation (or "on this device") only where two share a name. */
export function placeLabels(places: readonly Place[]): Map<string, string> {
  const count = (names: string[]) => { const n = new Map<string, number>(); for (const x of names) n.set(x.toLowerCase(), (n.get(x.toLowerCase()) ?? 0) + 1); return n; };
  const names = count(places.map((p) => p.name));
  const long = places.map((p) => [p.key, (names.get(p.name.toLowerCase()) ?? 0) > 1 ? `${p.name}, ${p.kind === "org" ? p.org.name : LOCAL_WORD}` : p.name] as const);
  // Two personal workspaces of one name, or one organisation on two accounts: a number tells them apart, never an id.
  const left = count(long.map(([, l]) => l)), seen = new Map<string, number>();
  return new Map(long.map(([key, l]) => {
    if (left.get(l.toLowerCase()) === 1) return [key, l];
    const n = (seen.get(l.toLowerCase()) ?? 0) + 1;
    seen.set(l.toLowerCase(), n);
    return [key, `${l} (${n})`];
  }));
}

/** A colour out of `size` for each place: the same one every time for the same places, and no two alike while there are enough. */
export function placeColours(places: readonly Place[], size: number): Map<string, number> {
  const out = new Map<string, number>(), used = new Set<number>();
  for (const { key } of [...places].sort((a, b) => a.key.localeCompare(b.key))) {
    let n = 0;
    for (const c of key) n = (n * 31 + c.charCodeAt(0)) >>> 0;
    n %= size;
    if (used.size < size) while (used.has(n)) n = (n + 1) % size;
    used.add(n);
    out.set(key, n);
  }
  return out;
}

/** The places that have tasks, in the host's order, with how many. */
export function placesWithTasks(tasks: readonly EveryTask[], places: readonly Place[]): { place: Place; count: number }[] {
  const n = new Map<string, { place: Place; count: number }>(places.map((place) => [place.key, { place, count: 0 }]));
  for (const t of tasks) { const at = n.get(t.place.key) ?? { place: t.place, count: 0 }; at.count++; n.set(t.place.key, at); }
  return [...n.values()].filter((x) => x.count > 0);
}
/** The filter row is worth its room from this many places on. */
export const CHIPS_FROM = 3;

/** "Home", "Home and Studio", "Home, Studio and 3 more". */
export function listed(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
