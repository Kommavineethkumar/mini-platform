// What stands in Mini's other apps because of a trip: its days on the person's Schedule, and its group in Shared costs. Trips keeps no
// list of them. An event says itself which trip it is for (Schedule's `from`), and so does a group (`trip`), so both are found again,
// also after somebody changed or deleted them there.
//
// When the person changes a trip here, its days on their Schedule go along. When an assistant does, it is told what is left to change,
// as calls that are ready to run (`also`): each goes through the person's own rules for what an assistant may do.
//
// A shared trip goes along when the person changes it themselves. After a teammate's change its page says that their Schedule shows it as it was,
// and one press puts that right: nothing on anybody's Schedule moves because of what somebody else did.
import type { Trip } from "./core";
import { addDays, daysBetween, localDay } from "./days";

const SCHEDULE = "schedule.origin.events.v1", ADD = "schedule.event.create.v1", CHANGE = "schedule.event.change.v1", REMOVE = "schedule.event.remove.v1";
const GROUPS = "sharedcosts.groups.list.v1";
const ME = "dev.mini.trips";
/** The most days one event on Schedule can have. A longer trip is several, one after the other. */
const EVENT_DAYS = 14;
/** A trip is changed at once. The other apps get this long to answer. */
const LOOK_MS = 3000, WRITE_MS = 12_000;

export type Invoke = <T>(action: string, input: unknown) => Promise<T>;
/** A call to another app that belongs to what was just changed, and when to make it. */
export interface Also { why: string; action: string; input: Record<string, unknown> }
interface Days { date: string; until: string }
interface OnSchedule extends Days { id: string; /** Not said of an event that is only theirs. */ title?: string }
type Dated = Pick<Trip, "id" | "name" | "from" | "to">;
export interface CostsGroup { id: string; name: string; costs: number; payments: number; archived?: boolean; trip?: string; settleBy?: string; shared?: unknown }

/** Undefined when the other app is not here, does not know the call, or takes too long: nothing of a trip waits for that. `onLate`: it took too long. `onNo`: it did not take the input, and says why. */
async function ask<T>(invoke: Invoke | undefined, action: string, input: unknown, ms = LOOK_MS, onLate?: () => void, onNo?: (why: string) => void): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { onLate?.(); resolve(undefined); }, ms); });
  try { return (await Promise.race([invoke?.<T>(action, input), late])) ?? undefined; }
  catch (e) { const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }; if (code === "invalid_input" && typeof message === "string") onNo?.(message); return undefined; } finally { clearTimeout(timer); }
}

/** The days of a trip, as many events as they need. None without dates, or once it is over. */
export function eventsFor({ from, to }: Pick<Trip, "from" | "to">, today: string): Days[] {
  const out: Days[] = [];
  if (!from || !to || to < today) return out;
  for (let at = from; at <= to; at = addDays(at, EVENT_DAYS)) { const end = addDays(at, EVENT_DAYS - 1); if ((end < to ? end : to) >= today) out.push({ date: at, until: end < to ? end : to }); }
  return out;
}
const fromOf = ({ id, name }: Dated): Record<string, unknown> => ({ app: ME, title: name, view: "main", params: { trip: id } });
const addInput = (trip: Dated, days: Days): Record<string, unknown> => ({ title: trip.name, ...days, from: fromOf(trip) });

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Whole days, also where the clock went an hour forward or back in between. Told by how long it is and not by midnight: the person may be in another time zone by now. */
const wholeDays = ({ start, end }: { start: number; end: number }): boolean => { const days = Math.round((end - start) / DAY); return days > 0 && Math.abs(end - start - days * DAY) <= HOUR; };
/** The days of a trip that are on or still to come there. An hour that the person set aside for something of the trip leads back to it
 *  too (Schedule's "Time for your dates"). It is theirs, so only whole days count. Undefined when Schedule cannot say. */
export async function onSchedule(invoke: Invoke | undefined, trip: string, ms = LOOK_MS, onLate?: () => void): Promise<OnSchedule[] | undefined> {
  const r = await ask<{ events?: { id: string; start: number; end: number; title?: string; repeats?: boolean }[] }>(invoke, SCHEDULE, { app: ME, params: { trip } }, ms, onLate);
  if (!Array.isArray(r?.events)) return undefined;
  // Noon of the first and of the last day: the same day in most time zones that the person may be in by now.
  return r.events.filter((e) => !e.repeats && wholeDays(e)).map((e) => ({ id: e.id, date: localDay(e.start + DAY / 2), until: localDay(e.end - DAY / 2), ...(e.title ? { title: e.title } : {}) })).sort((a, b) => (a.date < b.date ? -1 : 1));
}
const sameDays = (a: readonly Days[], b: readonly Days[]): boolean => a.length === b.length && a.every((x, i) => x.date === b[i]?.date && x.until === b[i]?.until);

type Step = { action: typeof ADD | typeof CHANGE | typeof REMOVE; input: Record<string, unknown> };
/** What brings the events that are `there` in line with the trip: moved one by one, then what is missing added, or what is over taken off. */
function stepsTo(there: readonly OnSchedule[], trip: Dated, renamed: boolean, today: string): Step[] {
  const wanted = eventsFor(trip, today);
  return [
    ...there.flatMap((e, i): Step[] => {
      const w = wanted[i];
      if (!w) return [{ action: REMOVE, input: { id: e.id } }];
      return !renamed && w.date === e.date && w.until === e.until ? [] : [{ action: CHANGE, input: { id: e.id, ...w, ...(renamed ? { title: trip.name } : {}) } }];
    }),
    ...wanted.slice(there.length).map((w): Step => ({ action: ADD, input: addInput(trip, w) })),
  ];
}
async function run(invoke: Invoke | undefined, steps: readonly Step[], onNo?: (why: string) => void): Promise<boolean> {
  for (const { action, input } of steps) {
    const r = await ask<{ created?: boolean; changed?: boolean; removed?: boolean; id?: string; message?: unknown }>(invoke, action, input, WRITE_MS, undefined, onNo);
    // "It is there already" is as good as done.
    if (!(r?.created || r?.changed || r?.removed || (action !== REMOVE && r?.id))) { if (typeof r?.message === "string" && r.message.trim()) onNo?.(r.message.trim().slice(0, 200)); return false; }
  }
  return true;
}

// ---------------------------------------------------------------- when the person changes a trip

/** Said when an Undo should have put a trip's days back and Schedule did not take them. */
export const NOT_BACK = "Its days could not be put back on your Schedule";
/** What became of the trip's days on the person's Schedule, in a few words for the notice; undefined when none stood there. `off`: none is left.
 *  `missed`: Schedule did not take it, so it is worth another try (schedule.ts `onceMore`). */
export async function follow(invoke: Invoke | undefined, before: Dated, after: Dated, today: string): Promise<{ schedule: string; off?: true; missed?: true } | undefined> {
  if (before.from === after.from && before.to === after.to && before.name === after.name) return undefined;
  const there = await onSchedule(invoke, after.id);
  if (!there?.length) return undefined;
  // Days that the person changed on Schedule are theirs. They are only told.
  if (!sameDays(there, eventsFor(before, today))) return { schedule: "Its days on your Schedule are as you set them there" };
  const steps = stepsTo(there, after, before.name !== after.name, today);
  if (!steps.length) return undefined;
  if (!await run(invoke, steps)) return { schedule: "Its days on your Schedule could not be changed", missed: true };
  return eventsFor(after, today).length ? { schedule: "Changed on your Schedule too" } : { schedule: "Taken off your Schedule too", off: true };
}
/** The days of a trip that is not there any more. Nobody waits for this, so Schedule has the time to open. "late" when it did not answer all the same. */
export async function leftOnSchedule(invoke: Invoke | undefined, trip: string): Promise<OnSchedule[] | "late"> {
  let late = false;
  return (await onSchedule(invoke, trip, WRITE_MS, () => { late = true; })) ?? (late ? "late" : []);
}
/** Takes a trip's days off the person's Schedule. True when some were there. */
export async function takeOff(invoke: Invoke | undefined, trip: string): Promise<{ were: boolean; off: boolean }> {
  const there = (await onSchedule(invoke, trip)) ?? [];
  return { were: there.length > 0, off: there.length > 0 && await run(invoke, there.map(({ id }) => ({ action: REMOVE, input: { id } }))) };
}
/** Puts a trip's days on the person's Schedule, or gives the ones that are there its days and its name. `onNo`: Schedule's own words for why it did not take them, as for a trip more than a year ahead. */
export async function putOn(invoke: Invoke | undefined, trip: Dated, today: string, onNo?: (why: string) => void): Promise<boolean> {
  const there = (await onSchedule(invoke, trip.id)) ?? [];
  return run(invoke, stepsTo(there, trip, there.some((e) => e.title !== trip.name), today), onNo);
}
/** The days that stand there for the trip `was` are for `trip` from now on: a shared trip ended, and what the person put in it is a trip of their own.
 *  Each event stays the one it is, with the days, the name and the notes that they gave it. False when one still leads to the trip that is gone,
 *  "late" when Schedule did not say what is there. */
export async function handOn(invoke: Invoke | undefined, was: string, trip: Dated): Promise<boolean | "late"> {
  const there = await leftOnSchedule(invoke, was), left: string[] = [];
  if (there === "late") return there;
  for (const { id } of there) if (!(await ask<{ changed?: boolean }>(invoke, CHANGE, { id, from: fromOf(trip) }, WRITE_MS))?.changed) left.push(id);
  // "It is like that already", from a Schedule that knows of this. An older one says it too, and there it still leads to the trip that is gone.
  return !left.length || (await onSchedule(invoke, was, WRITE_MS))?.length === 0;
}
/** How a trip stands on the person's Schedule: undefined when that cannot be said, or when it has no days ahead to put there. */
export async function standing(invoke: Invoke | undefined, trip: Dated, today: string): Promise<"none" | "same" | "other" | undefined> {
  const wanted = eventsFor(trip, today), there = await onSchedule(invoke, trip.id);
  if (!there || (!wanted.length && !there.length)) return undefined;
  // Without days of its own any more, what is there can only go.
  return !there.length ? "none" : !wanted.length || (sameDays(there, wanted) && there.every((e) => !e.title || e.title === trip.name)) ? "same" : "other";
}

// ---------------------------------------------------------------- when an assistant does

/** The trip's group in Shared costs, also one in the archive: null for none, undefined when that app is not here. */
async function groupOf(invoke: Invoke | undefined, trip: string): Promise<CostsGroup | null | undefined> {
  const r = await ask<{ groups?: CostsGroup[] }>(invoke, GROUPS, { archived: true });
  return Array.isArray(r?.groups) ? r.groups.find((g) => g.trip === trip) ?? null : undefined;
}
const said = (steps: readonly Step[], why: Record<Step["action"], string>): Also[] => steps.map((s) => ({ why: why[s.action], ...s }));

/** After a trip was added: what can stand beside it. Nothing of it was asked for by adding a trip alone, and each says so. */
export async function besideNew(invoke: Invoke | undefined, trip: Dated, today: string): Promise<Also[]> {
  const [there, group] = await Promise.all([onSchedule(invoke, trip.id), groupOf(invoke, trip.id)]);
  return [
    ...(there ? eventsFor(trip, today).map((d): Also => ({ why: "Shows the trip's days on their Schedule. Only when they want that", action: ADD, input: addInput(trip, d) })) : []),
    ...(group === null ? [{ why: "Splits what the trip costs. Only when others share the costs: add their names as people", action: "sharedcosts.group.add.v1", input: { name: trip.name, trip: trip.id } }] : []),
    ...(group?.archived && !group.shared ? [{ why: "Its group in Shared costs is in the archive. Take it out only when they still split what the trip costs", action: "sharedcosts.group.update.v1", input: { group: group.id, archived: false } }] : []),
  ];
}
/** After a trip got other dates or another name: what still says the old ones. */
export async function besideChanged(invoke: Invoke | undefined, before: Dated, after: Dated, today: string): Promise<Also[]> {
  const renamed = before.name !== after.name;
  if (before.from === after.from && before.to === after.to && !renamed) return [];
  const [there, group] = await Promise.all([onSchedule(invoke, after.id), groupOf(invoke, after.id)]);
  const later = before.to && after.to ? daysBetween(before.to, after.to) : 0;
  const costs = group && !group.shared && !group.archived ? { ...(renamed && group.name === before.name ? { name: after.name } : {}), ...(later && group.settleBy ? { settleBy: addDays(group.settleBy, later) } : {}) } : {};
  return [
    ...said(there?.length ? stepsTo(there, after, renamed, today) : [], { [ADD]: "The trip is longer than one event on Schedule can be", [CHANGE]: "Its event on Schedule still has the old days or name", [REMOVE]: "The trip no longer has these days, and its event on Schedule does" }),
    ...(group && Object.keys(costs).length ? [{ why: "Its group in Shared costs still has the old name or the old day to settle up by", action: "sharedcosts.group.update.v1", input: { group: group.id, ...costs } }] : []),
  ];
}
/** After a trip was deleted: what is left of it elsewhere. A group with something in it is money between people, and never just goes. */
export async function besideGone(invoke: Invoke | undefined, trip: string): Promise<Also[]> {
  const [there, group] = await Promise.all([onSchedule(invoke, trip), groupOf(invoke, trip)]);
  const used = !!group && group.costs + group.payments > 0;
  return [
    ...said((there ?? []).map(({ id }): Step => ({ action: REMOVE, input: { id } })), { [ADD]: "", [CHANGE]: "", [REMOVE]: "Its days are still on their Schedule" }),
    ...(!group || group.shared || group.archived ? [] : used ? [{ why: `Its group in Shared costs has costs in it${group.payments ? ", and money is still owed" : ", all settled"}. Tell the person. Archive it only when they say so`, action: "sharedcosts.group.update.v1", input: { group: group.id, archived: true } }]
      : [{ why: "Its group in Shared costs is still there, with nothing in it", action: "sharedcosts.group.delete.v1", input: { group: group.id } }]),
  ];
}
