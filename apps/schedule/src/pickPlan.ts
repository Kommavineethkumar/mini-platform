// Several events chosen at once (PickEvents.tsx): what moving, copying or deleting them writes. Pure. A chosen date of a repeating event is
// that date alone: it leaves its series, as when one date is changed or deleted by itself (oneDate.ts), and the other dates stay. All of
// it is one list of changes for each room, so that one Undo takes everything back.
import { movedBy } from "./dateTime";
import type { Change } from "./fitWrites";
import { LIMITS, addDays, dayKey, daysBetween, eventProblem, skipDay, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Stored } from "./model";
import { oneOf } from "./oneDate";
import { isWholeDays, movedDays } from "./wholeDays";

export type Row = Stored & { seq: number };
/** `made`: a date that left its series and is an event by itself now, with the id it got. */
export interface PickPlan { changes: (Change & { private: boolean })[]; made: { from: Occurrence; id: string }[]; /** Why some of them stay as they are, a sentence each. */ cannot: string[] }

/** The same event on another day, at the same time of the day. */
export const onOtherDay = (v: ScheduleEvent, days: number): ScheduleEvent => (isWholeDays(v) ? movedDays(v, days) : { ...v, ...movedBy(v, days) });

/** What becomes of each chosen one: `to` answers it as it will be, or null when it goes. */
function plan(picked: readonly Occurrence[], rows: readonly Row[], to: ((v: ScheduleEvent) => ScheduleEvent) | null, newId: () => string): PickPlan {
  const out: PickPlan = { changes: [], made: [], cannot: [] }, series = new Map<string, Change & { private: boolean }>();
  for (const o of picked) {
    const row = rows.find((r) => r.id === o.eventId && r.private === o.private), name = `“${o.value.title}”`;
    if (!row) { out.cannot.push(`${name} is gone.`); continue; }
    if (row.readOnly) { out.cannot.push(`${name} is not yours to change.`); continue; }
    const after = to ? to(o.repeating ? oneOf(row.value, o.value) : row.value) : null, problem = after && eventProblem(after);
    if (problem) { out.cannot.push(`${name}: ${problem}`); continue; }
    if (!o.repeating) { out.changes.push({ id: row.id, before: row.value, after, ifSeq: row.seq, private: row.private }); continue; }
    const key = `${row.private}/${row.id}`, had = series.get(key), rest = skipDay(had?.after ?? row.value, o.day);
    if (!rest) { out.cannot.push(`Too many dates of ${name} were changed one at a time. Open it to change every time instead.`); continue; }
    if (had) had.after = rest;
    else { const change = { id: row.id, before: row.value, after: rest, ifSeq: row.seq, private: row.private }; series.set(key, change); out.changes.push(change); }
    if (after) { const id = newId(); out.changes.push({ id, before: null, after, ifSeq: 0, private: row.private }); out.made.push({ from: o, id }); }
  }
  return out;
}
export const planMove = (picked: readonly Occurrence[], rows: readonly Row[], days: number, newId: () => string): PickPlan => plan(picked, rows, (v) => onOtherDay(v, days), newId);
export const planDelete = (picked: readonly Occurrence[], rows: readonly Row[]): PickPlan => plan(picked, rows, null, () => "");

const samePerson = (a: Person, b: Person): boolean => a.id === b.id;
/** The copies: single events that this person hosts. Others are on a shared one only when `keep` says so; whoever hosted the old one comes as a guest. */
export function planCopies(picked: readonly Occurrence[], days: number, o: { me: Person; keep: boolean; goes: (isPrivate: boolean) => "me" | "everyone" | null; allMine: boolean; newId: () => string }): { asks: { id: string; own: boolean; value: ScheduleEvent; from: Occurrence }[]; cannot: string[] } {
  const asks: { id: string; own: boolean; value: ScheduleEvent; from: Occurrence }[] = [], cannot: string[] = [];
  for (const p of picked) {
    const goes = o.goes(p.private);
    if (!goes) { cannot.push(`“${p.value.title}” cannot be added here right now.`); continue; }
    const { host, attendees, about: _about, plan: _plan, live, ...rest } = onOtherDay(oneOf(p.value, p.value), days);
    const people = [host, ...attendees].filter((x, i, all) => !samePerson(x, o.me) && all.findIndex((y) => samePerson(x, y)) === i).slice(0, LIMITS.attendees);
    const quiet = goes === "me" || o.allMine, value: ScheduleEvent = { ...rest, host: o.me, attendees: quiet || o.keep ? people : [], ...(live && !quiet ? { live } : {}) };
    const problem = eventProblem(value);
    if (problem) cannot.push(`“${p.value.title}”: ${problem}`); else asks.push({ id: o.newId(), own: goes === "me", value, from: p });
  }
  return { asks, cannot };
}

/** The order they happen in. */
export const inOrder = (all: readonly Occurrence[]): Occurrence[] => [...all].sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
/** Everything between two of them, both included: what a press with Shift adds. */
export function between(all: readonly Occurrence[], from: string, to: string): string[] {
  const ids = inOrder(all).map((o) => o.id), [a, b] = [ids.indexOf(from), ids.indexOf(to)];
  return a < 0 || b < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}
/** How many days on they go when the first of them goes to `day`. */
export const daysOn = (picked: readonly Occurrence[], day: number): number => { const [first] = inOrder(picked); return first ? daysBetween(startOfDay(first.value.start), day) : 0; };
/** The days they are on, first and last. */
export function reach(picked: readonly Occurrence[], days = 0): { first: number; last: number } {
  const at = inOrder(picked).map((o) => addDays(startOfDay(o.value.start), days));
  return { first: at[0] ?? 0, last: at[at.length - 1] ?? 0 };
}
export const sameDay = (a: number, b: number): boolean => dayKey(a) === dayKey(b);
export const nOf = (n: number): string => `${n} ${n === 1 ? "event" : "events"}`;
