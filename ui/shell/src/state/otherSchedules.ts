// Your events from other workspaces (lab `labs.otherSchedules`; docs/design/other-schedules.md), the pure part: which other places a
// Schedule view may show events of, and what of an answer crosses to it. Only the title and the times of the person's own events cross.
// Notes, people, links and answers are dropped here, and so is every event that is not known to be theirs. Nothing is kept.
import type { Context, ContextsTree } from "@mini/types";
import { resolveContext, sameContext } from "./contextSwitch";
import { dayNumber, isEventId } from "./otherSchedulesMsg";
import { colorOf } from "./sidebarModel";
import { lookOf } from "./teamLook";

/** The action each place's Schedule answers (apps/schedule/src/agentEvents.ts), the days one call can be about, and the most it gives. */
export const EVENTS_ACTION = "schedule.events.list.v1";
export const DAYS_A_CALL = 31;
export const EVENTS_A_CALL = 100;
/** At most this many other places are read, and this many events of each are told. */
export const PLACES_MAX = 24;
export const EVENTS_MAX = 300;
const TITLE_MAX = 120, NAME_MAX = 80;

export interface OtherPlace {
  /** The same for the same place each time, and says nothing of its address: Schedule keeps it for a place the person hid. */
  key: string;
  name: string;
  /** `#rrggbb`. */
  color: string;
  kind: "personal" | "team";
  context: Context;
  /** Its Only me events count here. A workspace and its projects hold the same ones, so they count once, and never beside their own workspace. */
  onlyMe: boolean;
}
export interface OtherEvent { id: string; title: string; start: number; end: number; day: string; onlyMe?: true }
/** `unopened`: Schedule has not been open there, so it cannot tell which shared events are the person's, and those are left out. */
export type PlaceState = "ok" | "unopened" | "unavailable";
/** What Schedule is told of a place. */
export interface ToldPlace { key: string; name: string; color: string; kind: OtherPlace["kind"]; state: PlaceState; events: OtherEvent[] }

const hash = (s: string, seed: number): string => {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};
export function placeKey(c: Context): string {
  const s = [c.account ?? "", c.org ?? "", c.workspace, c.project ?? ""].join("\n");
  return `p${hash(s, 0x811c9dc5)}${hash(`${s}\n`, 0x5bd1e995)}`;
}
const oneLine = (v: string, max: number): string => [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("");

/**
 * Every workspace and team project of the person's but the one the view is in (`own`): what is in the same workspace first, then the same
 * organization, then the rest in the order of the workspace menu. None when `own` is not one of theirs.
 */
export function otherPlaces(tree: ContextsTree | null | undefined, own: Context | null | undefined): OtherPlace[] {
  const here = resolveContext(tree, own);
  if (!tree || !here) return [];
  const found: (OtherPlace & { near: number; org: string })[] = [];
  const add = (context: Context, name: string, org: string, color: string | undefined, kind: OtherPlace["kind"], near: number) => {
    if (sameContext(context, here)) return;
    const key = placeKey(context);
    found.push({ key, name: oneLine(name, NAME_MAX) || "Workspace", color: colorOf(context.project ?? context.workspace, color).toLowerCase(), kind, context, near, org,
      onlyMe: !context.project && context.workspace !== here.workspace });
  };
  for (const w of tree.local) add({ workspace: w.id }, w.name, "", undefined, "personal", 2);
  for (const a of tree.accounts) for (const o of a.orgs) for (const w of o.workspaces) {
    const color = lookOf(o).color, near = w.id === here.workspace ? 0 : a.id === here.account && o.id === here.org ? 1 : 2;
    const context: Context = { account: a.id, org: o.id, workspace: w.id };
    add(context, w.name, o.name, color, "team", near);
    for (const p of w.projects ?? []) add({ ...context, project: p.id }, `${p.name} · ${w.name}`, o.name, color, "team", near);
  }
  const twice = (name: string) => found.filter((p) => p.name === name).length > 1;
  return found.map((p) => ({ p, name: p.org && twice(p.name) ? oneLine(`${p.name} (${p.org})`, NAME_MAX) : p.name }))
    .sort((a, b) => a.p.near - b.p.near).slice(0, PLACES_MAX)
    .map(({ p: { near: _near, org: _org, ...p }, name }) => ({ ...p, name }));
}

/** `from` to `to` (days, both included) in parts one call can be about. */
export function dayParts(from: string, to: string, most = DAYS_A_CALL): { from: string; to: string }[] {
  const first = dayNumber(from), last = dayNumber(to);
  if (first === null || last === null || last < first) return [];
  const name = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
  const out: { from: string; to: string }[] = [];
  for (let at = first; at <= last; at += most) out.push({ from: name(at), to: name(Math.min(last, at + most - 1)) });
  return out;
}

const STAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;
/** Local wall time `YYYY-MM-DDTHH:mm` as a moment. */
export function momentOf(v: unknown): number | null {
  const m = typeof v === "string" ? STAMP.exec(v) : null;
  if (!m?.[1] || dayNumber(m[1]) === null || Number(m[2]) > 23 || Number(m[3]) > 59) return null;
  const [y = 0, mo = 1, d = 1] = m[1].split("-").map(Number);
  return new Date(y, mo - 1, d, Number(m[2]), Number(m[3])).getTime();
}

export interface Shaped { events: OtherEvent[]; /** Shared events were there that it cannot tell are the person's. */ unknown: boolean; /** There were more than one answer holds. */ more: boolean }
/** What of one answer may cross, or null when it is not an answer. */
export function shapeAnswer(out: unknown, place: Pick<OtherPlace, "kind" | "onlyMe">): Shaped | null {
  const o = out as { events?: unknown; truncated?: unknown; problem?: unknown } | null | undefined;
  if (!o || typeof o !== "object" || !Array.isArray(o.events) || o.problem !== undefined) return null;
  const events: OtherEvent[] = [];
  let unknown = false;
  for (const raw of o.events as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>, start = momentOf(e.start), end = momentOf(e.end), onlyMe = e.private === true;
    if (e.busy === true || e.yours === false || (onlyMe && !place.onlyMe)) continue;
    if (!isEventId(e.id) || start === null || end === null || end <= start || dayNumber(e.day) === null) continue;
    if (e.yours !== true && !onlyMe && place.kind === "team") { unknown = true; continue; }
    events.push({ id: e.id, title: oneLine(typeof e.title === "string" ? e.title : "", TITLE_MAX) || "An event", start, end, day: e.day as string,
      ...(onlyMe && place.kind === "team" ? { onlyMe: true as const } : {}) });
  }
  return { events, unknown, more: o.truncated === true };
}

/** What Schedule is told of a place, from the answers for each part of the days: an event that runs over two parts is there once. */
export function toldPlace(p: OtherPlace, answers: readonly (Shaped | null)[]): ToldPlace {
  const { key, name, color, kind } = p, seen = new Set<string>();
  const events = answers.flatMap((a) => a?.events ?? []).filter((e) => { const id = `${e.id}@${e.day}`; return !seen.has(id) && !!seen.add(id); })
    .sort((a, b) => a.start - b.start).slice(0, EVENTS_MAX);
  const state: PlaceState = answers.some((a) => a === null) ? "unavailable" : answers.some((a) => a?.unknown) ? "unopened" : "ok";
  return { key, name, color, kind, state, events: state === "unavailable" ? [] : events };
}
