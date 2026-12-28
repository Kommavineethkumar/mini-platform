// What else a first day has to show, beside tasks and the shelf (newHere.ts): the team's meetings later today, and the notes, canvases
// and other things teammates worked on last. Pure. Every title was written by a teammate and is drawn as text.
import type { ScheduleEvent } from "../../../../apps/schedule/src/model";
import type { Thing } from "./newHere";
import { STARTER_APPS } from "./starterApps";
import type { ChangedItem } from "./teamActivityLogic";
import type { SharedApp } from "./teamMade";

/** Rows on the card, with everything. */
export const ROWS_MAX = 4;
const MEETINGS_MAX = 1, ITEMS_MAX = 2;
/** A thing nobody has touched for this long is not what the team is on now. */
const DAY = 864e5, LATELY_MS = 30 * DAY;

const line = (v: unknown, max = 160): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("") : "");
export interface Meeting { id: string; title: string; start: number; end: number }

/** What is on now or still to come today, soonest first, whole days left out; a series counts by its next time. `spread` is Schedule's own (expandEvents). */
export function meetingsToday(events: readonly { id: string; value: unknown }[], now: number, usable: (v: unknown) => boolean, spread: (e: { id: string; value: ScheduleEvent; private: boolean; readOnly: boolean }[], r: { start: number; end: number }) => { eventId: string; value: ScheduleEvent }[]): Meeting[] {
  const night = new Date(now).setHours(24, 0, 0, 0);
  const all = events.flatMap((e) => (usable(e.value) ? [{ id: e.id, value: e.value as ScheduleEvent, private: false, readOnly: true }] : []));
  const seen = new Set<string>();
  return spread(all, { start: now, end: night }).filter((o) => o.value.end - o.value.start < DAY && o.value.end > now && o.value.start < night).sort((a, b) => a.value.start - b.value.start)
    .flatMap((o) => (seen.has(o.eventId) ? [] : (seen.add(o.eventId), [{ id: o.eventId, title: line(o.value.title) || "Untitled event", start: o.value.start, end: o.value.end }])));
}

/** The rows after `have`, up to `ROWS_MAX`. `kept`: what the shelf has, by app and key. `can`: the app is here, or comes with Mini. */
export function moreThings(have: readonly Thing[], meetings: readonly Meeting[], items: readonly ChangedItem[], kept: ReadonlySet<string>, can: (app: string) => boolean, now: number, when: (start: number) => string): Thing[] {
  const told = new Set(have.flatMap((t) => (t.kind === "hello" ? [t.eventId] : [])));
  const meets = !can(STARTER_APPS.event.id) ? [] : meetings.filter((m) => m.end > now && !told.has(m.id)).slice(0, MEETINGS_MAX)
    .map((m): Thing => ({ kind: "meeting", key: `meeting:${m.id}`, eventId: m.id, title: m.title, sub: m.start <= now ? "The team meets now" : `The team meets ${lower(when(m.start))}` }));
  // Tasks and meetings have rows of their own, and what is on the shelf stands there already.
  const own: readonly string[] = [STARTER_APPS.task.id, STARTER_APPS.event.id];
  const worked = items.filter((i) => i.theirsAt && now - i.theirsAt < LATELY_MS && !own.includes(i.app) && !kept.has(`${i.app} ${i.key}`) && can(i.app)).sort((a, b) => (b.theirsAt ?? 0) - (a.theirsAt ?? 0)).slice(0, ITEMS_MAX)
    .flatMap((i): Thing[] => { const who = i.who.find((w) => !w.me); return who ? [{ kind: "item", key: `item:${i.id}`, app: i.app, itemKey: i.key, ...(i.view ? { view: i.view } : {}), title: i.title, sub: `${who.name} ${who.did}` }] : []; });
  return [...meets, ...worked].slice(0, Math.max(0, ROWS_MAX - have.length));
}
const lower = (s: string): string => s.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase());

/**
 * What teammates made and shared that this person does not have: one row, whatever their number, which has a place of its own under the
 * others. Somebody who joins after an app was shared was never told of it. `used`: who changed something in it last.
 */
export function madeThing(apps: readonly SharedApp[], used: (app: string) => { name: string; did: string } | null): Thing[] {
  const [a, b] = apps;
  if (!a) return [];
  if (b) return [{ kind: "app", key: "apps", title: apps.length === 2 ? `${a.name} and ${b.name}` : `${a.name}, ${b.name} and ${apps.length - 2} more`, sub: "Apps your team shared. Add those you need" }];
  const u = used(a.id), who = a.by || "A teammate";
  return [{ kind: "app", key: `app:${a.id}`, app: a.id, title: a.name, sub: u ? `An app ${who} shared. ${u.name} ${u.did}` : `An app ${who} shared with the team` }];
}
