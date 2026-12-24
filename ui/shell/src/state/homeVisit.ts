// What changed in a project since the person was last in it: counted on "Your projects" (homeProjectsNews.ts), and said again on the
// project's own page once they are there (homeProject.ts, frame/HomeProject.tsx, docs/design/home.md). Pure: no signals, no DOM, no
// storage.
//
// Going in ends the project's news, so what was news at that moment is kept for the visit. What a row of "Right now" covers is not in
// it, because that list is on both pages and says it there.
import type { Look } from "./homeTeam";
import { heldBy, thingKey, type Held, type Project } from "./projects";
import { isSnoozed, keyOf, timeOf, type SbEntry } from "./sidebarModel";

/** An app may write a moment after its thing left the front, or by a clock a little ahead. */
export const SLACK_MS = 5000;

/** When a thing changed, as far as its row says so. */
function changedAt(e: SbEntry, now: number): number {
  const t = e.kind === "tab" || e.kind === "task" || e.time ? undefined : timeOf(e);
  return t !== undefined && t <= now + SLACK_MS ? t : 0;
}
/** Until when the person has seen a thing; `front` is when each was last in front of them, by `thingKey`. */
export const seenAt = (front: Look | null, e: Pick<SbEntry, "appId" | "id" | "selected">): number =>
  e.selected ? Number.POSITIVE_INFINITY : (front?.seen[thingKey(e)]?.[1] ?? 0) + SLACK_MS;

export interface Change { e: SbEntry; at: number; /** Put in since, and changed after that. */ fresh: boolean }
/** The project's things that changed after `from`. */
export function changesIn(p: Pick<Project, "items">, from: number, i: { entries: readonly SbEntry[]; covers: ReadonlySet<string>; front: Look | null; time: number }): Change[] {
  return heldBy(p, i.entries).flatMap(({ item, live: e }) => {
    if (!e || e.private || e.redacted || i.covers.has(keyOf(e)) || isSnoozed(e, i.time)) return [];
    const at = changedAt(e, i.time);
    return at > Math.max(from, item.addedAt + SLACK_MS) && at > seenAt(i.front, e) ? [{ e, at, fresh: item.addedAt > from }] : [];
  });
}

/** What was news when the person came in, by `thingKey`. `seen`: it has been in front of them since. */
export type Visit = ReadonlyMap<string, { at: number; fresh: boolean; seen?: boolean }>;
export const NO_VISIT: Visit = new Map();
export const visitOf = (changes: readonly Change[]): Visit => new Map(changes.map(({ e, at, fresh }) => [thingKey(e), { at, fresh }]));

/** The visit after these things were in front; the same one when nothing in it was. */
export function seeIn(v: Visit, keys: readonly string[]): Visit {
  const hit = [...v].filter(([k, n]) => !n.seen && keys.includes(k));
  return hit.length ? new Map([...v, ...hit.map(([k, n]) => [k, { ...n, seen: true }] as const)]) : v;
}

const inVisit = (v: Visit, h: Held) => (h.live ? v.get(thingKey(h.live)) : undefined);
/** What a row says in place of its time: "new", or when it changed. Null once the person had it open. */
export function newsOf(v: Visit, h: Held): "new" | number | null {
  const n = inVisit(v, h);
  return !n || n.seen ? null : n.fresh ? "new" : Math.max(n.at, (h.live && timeOf(h.live)) ?? 0);
}
/** What was news comes first. It stays there once it is seen, so that no row moves under the pointer. */
export const newsFirst = (v: Visit, held: readonly Held[]): Held[] => [...held.filter((h) => inVisit(v, h)), ...held.filter((h) => !inVisit(v, h))];
/** How many of these lead for having been news. */
export const leading = (v: Visit, held: readonly Held[]): number => held.filter((h) => inVisit(v, h)).length;
/** "2 changed, 1 new", or nothing. */
export function newsCount(v: Visit, held: readonly Held[]): string {
  const news = held.map((h) => newsOf(v, h)).filter((n) => n !== null), fresh = news.filter((n) => n === "new").length, changed = news.length - fresh;
  return [changed && `${changed} changed`, fresh && `${fresh} new`].filter(Boolean).join(", ");
}
