// The days away somebody shared in Schedule, as Mini uses them (docs/design/project-starters.md, "While you are away"): they are said once
// there, so "Going away" starts filled in from them, and on the first of them Mini offers to ask whoever they named to cover. Nothing is
// said for anybody by itself. Schedule's own rules (apps/schedule/src/away.ts) are fetched only when there are days to read.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { cleanStatus, dayAfter, dayOf, dayStart } from "@mini/types/teamStatus";
import { readTeamRoom, roomClosed, startersIn } from "./coreRooms";
import { parseLeft } from "./cover";
import { awaySheet, openAway } from "./coverStore";
import { activeTeamScope, bareId, eventIn } from "./itemDiscussions";
import { STARTER_APPS } from "./starterApps";
import { connection, eventTaps, toast } from "./store";
import { amAway, canSay, statusClock, statusScope } from "./teamStatus";

const APP = STARTER_APPS.event.id, ROOM = "schedule-away";
/** Somebody who opens "Going away" the evening before, or on the Friday, means the days that come. */
const SOON_DAYS = 3;

/** One absence: the days, and what "Going away" takes over from them. `back`: the first day they are here again. */
export interface Days { from: string; to: string; back: string; words: string; cover: { id: string; name: string } | null }
export const daysOf = (d: { from: string; to: string; words?: string; cover?: { id: string; name: string } | null }): Days =>
  ({ from: d.from, to: d.to, back: dayAfter(dayStart(d.to) ?? 0, 1), words: cleanStatus(d.words), cover: d.cover ?? null });

/** The stretch that today is in, or the next one when it begins within `ahead` days. Stretches that follow each other are one absence. */
export function nearest(all: readonly Omit<Days, "back">[], now: number, ahead = SOON_DAYS): Days | null {
  const today = dayOf(now), last = dayAfter(now, ahead), sorted = [...all].filter((d) => d.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  const first = sorted[0];
  if (!first || first.from > last) return null;
  let to = first.to;
  for (const d of sorted) if (d.from <= dayAfter(dayStart(to) ?? 0, 1) && d.to > to) to = d.to;
  return daysOf({ ...first, to, cover: first.cover ?? sorted.find((d) => d.from <= to && d.cover)?.cover ?? null, words: first.words || sorted.find((d) => d.from <= first.to && d.words)?.words || "" });
}

/** This person's own days, out of Schedule's room: only what they wrote themselves counts. */
async function ownOf(entries: readonly CoreEntry[], me: string): Promise<Omit<Days, "back">[]> {
  const mine = entries.filter((e) => e.by === me);
  if (!mine.length) return [];
  const { readAway } = await import("../../../../apps/schedule/src/away");
  return readAway(mine, { me: { id: me, name: "" }, names: new Map() }).map((a) => ({ from: a.from, to: a.to, words: a.words, cover: a.cover }));
}
/** The workspace, and the project in front when one is: its schedule is one of its own. */
const placesNow = (scope: CollabScope): CollabScope[] => { const at = activeTeamScope.peek(); return at?.kind === "project" && at.account === scope.account && bareId(at.workspaceId) === bareId(scope.workspaceId) ? [scope, at] : [scope]; };
/** What "Going away" says is read in the whole workspace and in their others, so what was written for a project's people stays with them: a project gives the days and the cover. */
const wordsFrom = (at: CollabScope, words: string | undefined): string => (at.kind === "project" ? "" : words ?? "");
/** What this person shared of the days around now, or null. Throws when the Portal did not answer. */
export async function readMyDays(scope: CollabScope, now = Date.now(), ahead = SOON_DAYS): Promise<Days | null> {
  const me = scope.self?.id;
  if (!me) return null;
  const all = await Promise.all(placesNow(scope).map(async (s) => (await ownOf(await readTeamRoom(s, APP, ROOM).catch((e) => { if (roomClosed(e)) return []; throw e; }), me)).map((d) => ({ ...d, words: wordsFrom(s, d.words) }))));
  return nearest(all.flat(), now, ahead);
}

/**
 * An app's press for "Going away" with days they told it: for the workspace in front only, and never over a dialog that is up. What a
 * person says of themselves counts at once, so days that have not begun wait for their first, and days that are over say nothing.
 */
export function openGiven(at: CollabScope, given: { from: string; to: string; words?: string; cover?: { id: string; name: string } }): void {
  const scope = statusScope.peek(), days = daysOf({ ...given, words: wordsFrom(at, given.words) }), today = dayOf(Date.now());
  if (!scope || awaySheet.peek() || at.kind === "personal" || at.account !== scope.account || bareId(at.workspaceId) !== bareId(scope.workspaceId) || days.from > today || days.to < today) return;
  if (canSay.peek()) openAway(days);
  else toast("You can only look at this workspace, so nobody can be asked to cover for you here.", { icon: "warn" });
}

// ------------------------------------------------------------------ the first day

const KEY = "mini.away.days.v1", KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: string[] = [];
function answered(): string[] { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string"); } catch { /* what this window holds */ } return held; }
function keep(key: string): void {
  const now = answered();
  if (now.includes(key)) return;
  held = [...now, key].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
}

const placeOf = (s: CollabScope | null): string => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : "");
/** One absence stays the same one when its end moves. */
const keyOf = (place: string, d: Days): string => JSON.stringify([place, d.from]);
const found = signal<{ place: string; days: Days } | null>(null);
/** This person's days away have begun and their team was not told: what Home offers. Not once they said "Not now", or said it themselves. */
export const begun = computed<Days | null>(() => {
  const f = found.value, today = dayOf(statusClock.value);
  return f && canSay.value && amAway.value === false && f.place === placeOf(statusScope.value) && f.days.from <= today && f.days.to >= today ? f.days : null;
});
export const askWords = (d: Days): string => (d.cover ? `Ask ${d.cover.name} to cover…` : "Say you are away…");
/** "Your days away have begun". Whoever they named does not know it yet. */
export const begunWords = (d: Days): string => (d.cover ? `${d.cover.name} is not told yet that you count on them` : "Your team is not told yet, except in Schedule");
export const sayDays = (d: Days): void => openAway(d);
export function notNow(): void { const f = found.peek(); if (f) { keep(keyOf(f.place, f.days)); found.value = null; } }

/** They said it on any computer of theirs, for days that these are among: also when they are back sooner than Schedule says. */
const saidAlready = async (scope: CollabScope, d: Days): Promise<boolean> => (await startersIn(scope)).some((e) => { const l = e.by === scope.self?.id ? parseLeft(e) : null; return !!l && l.day > d.from; });

let turn = 0, askedFor = "";
/** Look once a day in each place, and when the days change. `tell`: say it wherever they are in Mini, once. */
async function look(scope: CollabScope, tell: boolean): Promise<void> {
  const mine = ++turn, place = placeOf(scope);
  let days: Days | null;
  // Asked again when the Portal is back in reach.
  try { days = await readMyDays(scope, Date.now(), 0); if (days && (await saidAlready(scope, days))) days = null; } catch { if (mine === turn) askedFor = ""; return; }
  if (mine !== turn || place !== placeOf(statusScope.peek())) return;
  if (!days || answered().includes(keyOf(place, days))) { found.value = null; return; }
  found.value = { place, days };
  if (!begun.peek() || awaySheet.peek()) return;
  const toldKey = `told ${keyOf(place, days)}`, known = answered().includes(toldKey);
  keep(toldKey);
  if (tell && !known) toast(`Your days away have begun. ${begunWords(days)}.`, { icon: "users", action: askWords(days), onAction: () => sayDays(days), ttl: 10_000 });
}

/** Once per window. */
export function wireAwayDays(): () => void {
  const onEvent = (ev: MiniEvent): void => {
    const scope = statusScope.peek(), target = (ev as { target?: { id?: unknown } }).target;
    // They shared or changed them a moment ago, in this window or another: Schedule offers the same itself, so Home follows quietly.
    if (scope && ev.type === "portal.collab.ops" && target?.id === `${APP}/${ROOM}` && canSay.peek() && placesNow(scope).some((s) => eventIn(ev, s))) void look(scope, false);
  };
  eventTaps.add(onEvent);
  const stops = [
    effect(() => {
      const scope = statusScope.value, key = `${placeOf(scope)} ${dayOf(statusClock.value)}`;
      if (!scope?.self || !canSay.value || connection.value !== "online" || amAway.value === undefined || key === askedFor) return;
      askedFor = key;
      untracked(() => { void look(scope, true); });
    }),
    // They said it: these days are answered, also when they are back sooner than they thought.
    effect(() => { const f = found.value; if (f && amAway.value && f.place === placeOf(statusScope.value)) untracked(notNow); }),
  ];
  return () => { eventTaps.delete(onEvent); for (const stop of stops) stop(); askedFor = ""; };
}

/** For tests: forget everything this window holds. */
export function resetAwayDaysForTests(): void { found.value = null; held = []; askedFor = ""; turn++; }
