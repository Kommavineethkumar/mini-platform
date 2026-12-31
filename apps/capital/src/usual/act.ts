// The actions behind usual days and repeating hours, for worker.ts. Each press or call is one change however many hours it plans:
// what it did is noted first (`capital.batch.<id>`), so `capital.batch.undo.v1` can take all of it back, but for what changed since.
import type { WorkerCtx } from "@mini/sdk/worker";
import { categories, type Row, USUAL_CATEGORY } from "../core";
import { type DayEvent, readEvents } from "../day/read";
import { toMinutes } from "../dayTime";
import { addDays, freeTime } from "../planTimes";
import { dayOf } from "../todayGlanceModel";
import { asExpected, putBack, shown } from "../undo";
import { cut } from "../words";
import { copyName, DAYS_MOST, type Fit, fitOf, fits, HOURS_MOST, hoursFrom, inPlaces, inProject, isDate, LAY_MOST, NAME_MAX, oneLine, OUTPUT_MAX, PLAN_MOST, planChange, readDay, readRepeat, type Repeat, REPEAT_DAYS, repeatDates, type RepeatPatch, sameName, saidUsual, startOn, stillToCome, type UsualDay, usualHours, weekdaysOf, WORDS_MAX } from "./model";

type Input = Record<string, unknown>;
export type UsualList = "hours" | "usualdays" | "repeats";
/** The most hours one arranging of a week places or moves. */
const ARRANGE_MOST = 60;
/** What worker.ts lends: its lists in storage, held to the workspace the change was made in. */
export interface Desk {
  all(c: WorkerCtx, list: UsualList): Promise<Row[]>;
  get(c: WorkerCtx, list: UsualList | "backlog", id: string, workspace?: unknown): Promise<Row | null>;
  set(c: WorkerCtx, list: UsualList, row: Row, workspace?: unknown): Promise<void>;
  drop(c: WorkerCtx, list: UsualList, id: string, workspace?: unknown): Promise<void>;
  /** One value beside the lists. */
  read(c: WorkerCtx, key: string, workspace?: unknown): Promise<unknown>;
  write(c: WorkerCtx, key: string, value: unknown, workspace?: unknown): Promise<void>;
  forget(c: WorkerCtx, key: string, workspace?: unknown): Promise<void>;
  guard(input: Input, c: WorkerCtx): void;
  newId(): string;
  stamp(prev?: unknown): string;
  /** Asked by an assistant, for whom the same twice is there once. */
  assists(c: WorkerCtx): boolean;
}

const bad = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const missing = (message: string) => Object.assign(new Error(message), { code: "not_found" });
const conflict = (message: string) => Object.assign(new Error(message), { code: "conflict" });
/** Schedule's list, asked as day/sources.ts asks it for the page; that file belongs to the page and cannot be in the worker. */
const EVENTS_ACTION = "schedule.events.list.v1", EVENTS_ASKED = 100;
/** The later of two days. */
const laterOf = (a: string, b: string): string => (a.localeCompare(b) > 0 ? a : b);
const BATCH = "capital.batch.";
/** How many changes can still be taken back. */
const KEPT_BATCHES = 20;

interface Batch { id: string; made: [UsualList, string, unknown][]; changed: [UsualList, Row, unknown][]; dropped: [UsualList, Row][] }
interface Steps { make?: [UsualList, Row][]; change?: [UsualList, Row, Row][]; drop?: [UsualList, Row][] }

export function usualActions(desk: Desk) {
  /** Takes back what a change did, but for what changed since, and then forgets the note of it. */
  async function takeBack(c: WorkerCtx, batch: Batch, ws: unknown): Promise<{ back: number; kept: number }> {
    let back = 0, kept = 0;
    for (const [l, rowId, at] of batch.made) {
      const row = await desk.get(c, l, rowId, ws);
      if (!row) continue;
      if (!asExpected(at, row)) { if (l === "hours") kept++; continue; }
      await desk.drop(c, l, rowId, ws);
      back++;
    }
    for (const [l, was, at] of batch.changed) {
      const row = await desk.get(c, l, was.id, ws);
      if (!row || !asExpected(at, row)) { if (row && l === "hours") kept++; continue; }
      await desk.set(c, l, putBack(was, desk.stamp(row.updatedAt)), ws);
      back++;
    }
    for (const [l, was] of batch.dropped) {
      if (await desk.get(c, l, was.id, ws)) continue;
      await desk.set(c, l, putBack(was, desk.stamp(was.updatedAt)), ws);
      back++;
    }
    await desk.forget(c, BATCH + batch.id, ws);
    return { back, kept };
  }
  /** Notes what is about to change, then changes it, and answers with the way back. */
  async function apply(c: WorkerCtx, i: Input, title: string, { make = [], change = [], drop = [] }: Steps) {
    const ws = i.expectedWorkspace;
    if (!make.length && !change.length && !drop.length) return null;
    // Newest last by its name, so the oldest notes are the ones that go.
    const id = `${Date.now().toString(36).padStart(10, "0")}-${desk.newId().slice(-8)}`;
    const batch: Batch = { id, made: make.map(([l, r]) => [l, r.id, r.updatedAt]), changed: change.map(([l, was, next]) => [l, was, next.updatedAt]), dropped: drop };
    await desk.write(c, BATCH + id, batch, ws);
    try {
      // What goes, goes last: nothing is taken away for a change that then cannot be kept.
      for (const [l, , next] of change) await desk.set(c, l, next, ws);
      for (const [l, r] of make) await desk.set(c, l, r, ws);
      for (const [l, r] of drop) await desk.drop(c, l, r.id, ws);
    } catch (e) {
      // All of it or none: the part that was done has no Undo on the page, so it is taken back here.
      await takeBack(c, batch, ws).catch(() => {});
      throw e;
    }
    try {
      const keys = ((await c.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: BATCH }))?.keys ?? []).sort();
      for (const k of keys.slice(0, -KEPT_BATCHES)) await desk.forget(c, k, ws);
    } catch { /* tidied next time */ }
    return { action: "capital.batch.undo.v1", input: { id, ...(typeof (ws ?? c.context.workspace) === "string" ? { expectedWorkspace: ws ?? c.context.workspace } : {}) }, title };
  }
  const made = (values: Input): Row => { const at = desk.stamp(); return { ...values, id: desk.newId(), createdAt: at, updatedAt: at }; };
  const next = (row: Row, patch: Partial<Row>): Row => ({ ...shown(row), ...patch, id: row.id, updatedAt: desk.stamp(row.updatedAt) });
  const days = async (c: WorkerCtx): Promise<UsualDay[]> => inPlaces((await desk.all(c, "usualdays")).flatMap((r) => readDay(shown(r)) ?? []));

  /** The usual day meant: by id, or by the name the person says. */
  async function dayFrom(c: WorkerCtx, i: Input): Promise<UsualDay> {
    const list = await days(c), name = oneLine(i.name, NAME_MAX);
    const found = i.id !== undefined ? list.find((d) => d.id === i.id) : name ? list.find((d) => sameName(d.name, name)) ?? list.find((d) => sameName(saidUsual(d.name), saidUsual(name))) : undefined;
    if (!found && i.id === undefined && !name) throw bad("Say which usual day: its id or its name.");
    if (!found) throw missing(list.length ? `There is no such usual day. There is ${list.slice(0, 8).map((d) => `“${d.name}”`).join(", ")}.` : "There are no usual days yet.");
    return found;
  }
  function hoursOf(v: unknown): UsualDay["hours"] {
    if (!Array.isArray(v) || v.length === 0) throw bad("hours must be a list of at least one hour, each with intention and startTime.");
    if (v.length > HOURS_MOST) throw bad(`A usual day takes up to ${HOURS_MOST} hours.`);
    const hours = usualHours(v);
    if (hours.length !== v.length) throw bad("Each hour needs an intention, and a startTime as HH:MM on a 24-hour clock.");
    return hours;
  }
  const dateOf = (v: unknown, field: string): string => { if (!isDate(v)) throw bad(`${field} must be a day that exists, as YYYY-MM-DD.`); return v; };
  const timeOf = (v: unknown): string => { if (toMinutes(v) === null) throw bad("startTime must be HH:MM on a 24-hour clock, such as 09:00."); return String(v); };
  const onDays = (v: unknown): number[] => { const list = weekdaysOf(v); if (!list.length || !Array.isArray(v) || list.length !== new Set(v).size) throw bad("weekdays must be a list of numbers from 1 for Monday to 7 for Sunday."); return list; };
  const untilOf = (v: unknown, from: string): string => {
    const until = dateOf(v, "until");
    if (until < from) throw bad("until must not be before the first day.");
    if (until > addDays(from, REPEAT_DAYS)) throw bad("An hour can repeat for up to a year. Choose an earlier until.");
    return until;
  };
  const fieldsOf = (i: Input): RepeatPatch => {
    const out: RepeatPatch = {};
    if (i.intention !== undefined) { out.intention = oneLine(i.intention, WORDS_MAX); if (!out.intention) throw bad("intention is required"); }
    if (i.category !== undefined) { if (!(categories as readonly unknown[]).includes(i.category)) throw bad(`category must be one of ${categories.join(", ")}`); out.category = String(i.category); }
    if (i.workMode !== undefined) { if (!["human", "agent", "oversight"].includes(String(i.workMode))) throw bad("workMode must be one of human, agent, oversight"); out.workMode = String(i.workMode); }
    if (i.expectedOutput !== undefined) { if (typeof i.expectedOutput !== "string") throw bad("expectedOutput must be words."); out.expectedOutput = cut(i.expectedOutput.trim(), OUTPUT_MAX); }
    if (i.startTime !== undefined) out.startTime = timeOf(i.startTime);
    return out;
  };

  /** What is on Schedule on those days, so that nothing is planned over it. Null when that cannot be read. */
  async function eventsFor(c: WorkerCtx, dates: readonly string[]): Promise<DayEvent[] | null> {
    const all: DayEvent[] = [];
    try {
      const listed = await c.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", { ids: [EVENTS_ACTION] });
      if (!listed?.actions?.some((a) => a?.id === EVENTS_ACTION)) return null;
      const sorted = [...dates].sort();
      // A month at a time: Schedule answers with so many events at once.
      for (let at = 0; at < sorted.length;) {
        const from = sorted[at] ?? "", to = addDays(from, 30);
        let end = at;
        while (end < sorted.length && (sorted[end] ?? "") <= to) end++;
        all.push(...readEvents(await c.invoke(EVENTS_ACTION, { from, to: sorted[end - 1], limit: EVENTS_ASKED })));
        at = end;
      }
    } catch { return null; }
    return all;
  }
  /** Why an hour was left out, for whoever asked: never the title of an event, which only Schedule may tell. */
  const why = (f: Fit): string => (f.kind === "clash" ? (f.event ? "Something is on the schedule then" : `Clashes with ${f.words}`) : f.kind === "there" ? "Planned already" : f.kind === "passed" ? "That time has passed" : "The clocks go forward over this time");
  const planned = (h: { intention: string; category: string; workMode: string; expectedOutput: string; startTime: string }, date: string, more: Input = {}): Row =>
    made({ date, startTime: h.startTime, intention: h.intention, category: h.category, workMode: h.workMode, expectedOutput: h.expectedOutput, status: "planned", ...more });

  async function repeatOf(c: WorkerCtx, i: Input): Promise<{ row: Row; rep: Repeat }> {
    const row = typeof i.id === "string" ? await desk.get(c, "repeats", i.id, i.expectedWorkspace) : null, rep = row && readRepeat(shown(row));
    if (!row || !rep) throw missing("That repeating hour is not there. capital.repeat.list.v1 has the ids.");
    return { row, rep };
  }

  return {
    async "capital.usualday.list.v1"(_i: Input, c: WorkerCtx) { return { days: await days(c) }; },

    /** Keeps a usual day, or changes the one with `id`. `fromDate` takes the hours from a day of the plan. */
    async "capital.usualday.save.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const list = await days(c), name = i.name === undefined ? undefined : oneLine(i.name, NAME_MAX);
      if (i.name !== undefined && !name) throw bad("Give the usual day a name.");
      let hours: UsualDay["hours"] | undefined;
      if (i.hours !== undefined) hours = hoursOf(i.hours);
      else if (i.fromDate !== undefined) {
        hours = hoursFrom((await desk.all(c, "hours")), dateOf(i.fromDate, "fromDate"));
        if (!hours.length) throw missing("Nothing is planned on that day, so there is nothing to keep.");
      }
      if (i.id !== undefined) {
        const was = await desk.get(c, "usualdays", String(i.id), i.expectedWorkspace);
        if (!was) throw missing("That usual day is gone.");
        if (name && list.some((d) => d.id !== was.id && sameName(d.name, name))) throw conflict(`There is a usual day called “${name}” already.`);
        if (name === undefined && !hours) throw bad("Say what to change: name or hours.");
        const day = next(was, { ...(name ? { name } : {}), ...(hours ? { hours } : {}) });
        return { day: shown(day), undo: await apply(c, i, `Put the usual day “${oneLine(was.name, NAME_MAX)}” back as it was`, { change: [["usualdays", was, day]] }) };
      }
      const copied = i.copyOf === undefined ? undefined : list.find((d) => d.id === i.copyOf);
      if (i.copyOf !== undefined && !copied) throw missing("That usual day is gone.");
      const called = name ?? (copied && copyName(copied.name, list)), keep = hours ?? copied?.hours;
      if (!called) throw bad("name is required");
      if (!keep) throw bad("Say which hours it has: hours, or fromDate for a day that is planned.");
      const same = list.find((d) => sameName(d.name, called));
      if (same && desk.assists(c) && JSON.stringify(same.hours.map(({ id: _i, ...h }) => h)) === JSON.stringify(keep.map(({ id: _i, ...h }) => h))) return { day: same, already: true, undo: null };
      if (same) throw conflict(`There is a usual day called “${same.name}” already.`);
      if (list.length >= DAYS_MOST) throw conflict(`There is room for ${DAYS_MOST} usual days. Delete one you no longer use first.`);
      // A copy stands right under the one it was made from.
      const at = copied ? list.indexOf(copied) : list.length - 1, before = list[at]?.place ?? 0, after = list[at + 1]?.place ?? before + 2;
      const day = made({ name: called, hours: keep, place: (before + after) / 2 });
      return { day, undo: await apply(c, i, `Delete the usual day “${called}”`, { make: [["usualdays", day]] }) };
    },

    async "capital.usualday.delete.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const day = await dayFrom(c, i), was = await desk.get(c, "usualdays", day.id, i.expectedWorkspace);
      if (!was) throw missing("That usual day is gone.");
      return { deleted: true, undo: await apply(c, i, `Bring back the usual day “${day.name}”`, { drop: [["usualdays", was]] }) };
    },

    async "capital.usualday.order.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const list = await days(c), ids = Array.isArray(i.ids) ? i.ids.map(String) : [];
      if (!ids.length || new Set(ids).size !== ids.length || ids.some((id) => !list.some((d) => d.id === id))) throw bad("ids must be ids from capital.usualday.list.v1, each once, in the order wanted.");
      const order = [...ids, ...list.map((d) => d.id).filter((id) => !ids.includes(id))], change: [UsualList, Row, Row][] = [];
      for (const [at, id] of order.entries()) {
        const was = await desk.get(c, "usualdays", id, i.expectedWorkspace);
        if (was && was.place !== at + 1) change.push(["usualdays", was, next(was, { place: at + 1 })]);
      }
      return { ids: order, undo: await apply(c, i, "Put the usual days back in their order", { change }) };
    },

    /** Lays a usual day on other days. `picks` is what the person ticked; without it, what clashes is left out unless `anyway`. */
    async "capital.usualday.plan.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const day = await dayFrom(c, i), now = new Date(), today = dayOf(now);
      if (!Array.isArray(i.dates) || !i.dates.length || i.dates.length > LAY_MOST) throw bad(`dates must be a list of 1 to ${LAY_MOST} days, each as YYYY-MM-DD.`);
      const dates = [...new Set(i.dates.map((d) => dateOf(d, "dates")))].sort();
      if ((dates[0] ?? "") < today) throw bad("A usual day goes on today or a later day.");
      const picks = Array.isArray(i.picks) ? new Map(i.picks.map((p) => { const r = (p ?? {}) as Input; return [String(r.date), new Set(Array.isArray(r.hours) ? r.hours.map(String) : [])] as const; })) : null;
      const hours = await desk.all(c, "hours"), events = picks ? [] : await eventsFor(c, dates);
      const make: Row[] = [], left: { date: string; startTime: string; intention: string; why: string }[] = [];
      for (const date of dates) for (const h of day.hours) {
        if (picks && !picks.get(date)?.has(h.id)) continue;
        const fit = fitOf(h, date, { hours, events: events ?? [], now });
        // Never twice, and never at a time the day does not have, whatever was ticked.
        if (fits(fit) || ((picks || i.anyway === true) && (fit.kind === "clash" || (fit.kind === "passed" && !!picks)))) make.push(planned(h, date, { usualDay: day.id, ...inProject(h) }));
        else left.push({ date, startTime: h.startTime, intention: h.intention, why: why(fit) });
      }
      if (make.length > PLAN_MOST) throw bad(`That is ${make.length} hours. Up to ${PLAN_MOST} can be planned at once: choose fewer days.`);
      const undo = await apply(c, i, `Take the ${make.length === 1 ? "hour" : `${make.length} hours`} of “${day.name}” off the plan`, { make: make.map((r) => ["hours", r]) });
      return { planned: make.length, hours: make, left, ...(picks ? {} : { scheduleRead: events !== null }), undo };
    },

    async "capital.repeat.list.v1"(_i: Input, c: WorkerCtx) {
      const [rows, hours] = await Promise.all([desk.all(c, "repeats"), desk.all(c, "hours")]), today = dayOf(new Date());
      return { repeats: rows.flatMap((r) => { const rep = readRepeat(shown(r)); if (!rep) return []; const open = stillToCome(hours, rep.id, today); return [{ ...rep, left: open.length, next: open[0]?.date ?? null }]; }).sort((a, b) => a.startTime.localeCompare(b.startTime)) };
    },

    /** Makes an hour come back: one that is planned (`id`), or a new one. */
    async "capital.hour.repeat.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const now = new Date(), today = dayOf(now), weekdays = onDays(i.weekdays);
      const base = i.id === undefined ? null : await desk.get(c, "hours", String(i.id), i.expectedWorkspace);
      if (i.id !== undefined && !base) throw missing("That hour is not on the plan. capital.hour.list.v1 has the ids.");
      if (base && base.status !== "planned") throw conflict("That hour is done. Repeat one that is still planned, or give intention and startTime for a new one.");
      if (base?.repeatId && readRepeat((await desk.get(c, "repeats", String(base.repeatId))) ?? { id: "" })) throw conflict("That hour repeats already. Change it with capital.repeat.change.v1.");
      const given = fieldsOf(base ? base : i);
      if (!given.intention) throw bad("Say what the hour is for: intention, or the id of a planned hour.");
      if (!given.startTime) throw bad("startTime is required");
      const from = base ? dateOf(base.date, "date") : i.from === undefined ? today : dateOf(i.from, "from"), until = untilOf(i.until, laterOf(from, today));
      const what = { intention: given.intention, startTime: given.startTime, category: given.category ?? USUAL_CATEGORY, workMode: given.workMode ?? "human", expectedOutput: given.expectedOutput ?? "" };
      const hours = await desk.all(c, "hours");
      if (!base && desk.assists(c)) {
        const same = (await desk.all(c, "repeats")).find((r) => r.intention === what.intention && r.startTime === what.startTime && r.until === until && JSON.stringify(r.weekdays) === JSON.stringify(weekdays));
        if (same) return { repeat: shown(same), planned: 0, left: [], already: true, undo: null };
      }
      const leave = Array.isArray(i.leaveOut) ? new Set(i.leaveOut.map(String)) : null;
      const slots = repeatDates(laterOf(from, today), until, weekdays).filter((d) => d !== base?.date);
      if (slots.length > PLAN_MOST) throw bad(`That is ${slots.length} hours. Up to ${PLAN_MOST} can be planned at once: choose an earlier until, or fewer weekdays.`);
      const events = leave ? [] : await eventsFor(c, slots), rep = made({ ...what, weekdays, from, until });
      const make: Row[] = [], left: { date: string; why: string }[] = [];
      for (const date of slots) {
        if (leave?.has(date)) continue;
        const fit = fitOf(what, date, { hours, events: events ?? [], now });
        if (fits(fit) || (fit.kind === "clash" && (leave || i.anyway === true))) make.push(planned(what, date, { repeatId: rep.id, repeatDate: date, ...inProject(base ?? undefined) }));
        else left.push({ date, why: why(fit) });
      }
      if (!make.length) throw bad(slots.length ? "Every one of those days has something at that time." : "None of those weekdays falls between the first day and until.");
      const undo = await apply(c, i, `Stop repeating “${what.intention}”`, {
        make: [["repeats", rep], ...make.map((r): [UsualList, Row] => ["hours", r])],
        change: base ? [["hours", base, next(base, { repeatId: rep.id, repeatDate: base.date })]] : [],
      });
      return { repeat: rep, planned: make.length, left, ...(leave ? {} : { scheduleRead: events !== null }), undo };
    },

    /** Changes a repeating hour from a day on. The ones before it stay as they are, as a repeat that ends the day before. */
    async "capital.repeat.change.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const { row, rep } = await repeatOf(c, i), now = new Date(), today = dayOf(now);
      const from = i.from === undefined ? today : dateOf(i.from, "from");
      const patch: RepeatPatch = { ...fieldsOf(i), ...(i.weekdays === undefined ? {} : { weekdays: onDays(i.weekdays) }), ...(i.until === undefined ? {} : { until: untilOf(i.until, from) }) };
      if (!Object.keys(patch).length) throw bad("Say what to change about the repeating hour.");
      const hours = await desk.all(c, "hours"), plan = planChange(rep, hours, from, patch, today), what = { ...rep, ...patch };
      if (plan.add.length > PLAN_MOST) throw bad(`That is ${plan.add.length} more hours. Up to ${PLAN_MOST} can be planned at once: choose an earlier until.`);
      const split = plan.before.length > 0, before = addDays(from, -1);
      const fresh = split ? made({ intention: what.intention, category: what.category, workMode: what.workMode, expectedOutput: what.expectedOutput, startTime: what.startTime, weekdays: what.weekdays, from, until: what.until }) : null;
      const id = fresh?.id ?? rep.id, leave = Array.isArray(i.leaveOut) ? new Set(i.leaveOut.map(String)) : null, events = leave || !plan.add.length ? [] : await eventsFor(c, plan.add);
      // More of the same hours go where the last of them is now.
      const newest = hours.filter((h) => h.repeatId === rep.id).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      const make: Row[] = [], left: { date: string; why: string }[] = [], patches = new Map(plan.change.map((x) => [x.row.id, x.patch] as const)), gone = new Set(plan.drop.map((r) => r.id));
      for (const date of plan.add) {
        if (leave?.has(date)) continue;
        const fit = fitOf(what, date, { hours, events: events ?? [], now, mine: (r) => r.repeatId === rep.id });
        if (fits(fit) || (fit.kind === "clash" && leave)) make.push(planned(what, date, { repeatId: id, repeatDate: date, ...inProject(newest) }));
        else left.push({ date, why: why(fit) });
      }
      const change: [UsualList, Row, Row][] = [];
      let moved = 0;
      for (const h of hours.filter((r) => r.repeatId === rep.id && r.status === "planned" && !gone.has(r.id) && !plan.before.includes(r))) {
        const p = { ...patches.get(h.id) };
        // A day without that time keeps the hour where it was.
        if (p.startTime && startOn(String(h.date), String(p.startTime)) === null) { delete p.startTime; left.push({ date: String(h.date), why: "The clocks go forward over this time" }); }
        if (Object.keys(p).length) moved++;
        if (Object.keys(p).length || fresh) change.push(["hours", h, next(h, { ...p, ...(fresh ? { repeatId: id } : {}) })]);
      }
      change.push(["repeats", row, next(row, split ? { until: before } : { ...patch })]);
      const undo = await apply(c, i, `Put “${rep.intention}” back as it was`, { make: [...(fresh ? [["repeats", fresh] as [UsualList, Row]] : []), ...make.map((r): [UsualList, Row] => ["hours", r])], change, drop: plan.drop.map((r) => ["hours", r]) });
      return { repeat: shown(fresh ?? (change[change.length - 1]?.[2] as Row)), changed: moved, planned: make.length, removed: plan.drop.length, left, undo };
    },

    /** Takes a repeating hour off the plan from a day on. What was done, and what stands before that day, stays. */
    async "capital.repeat.stop.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const { row, rep } = await repeatOf(c, i), today = dayOf(new Date()), from = i.from === undefined ? today : dateOf(i.from, "from");
      const mine = (await desk.all(c, "hours")).filter((h) => h.repeatId === rep.id && h.status === "planned"), now = Date.now();
      // Without a day given, an hour of today that has begun is left to be closed.
      const drop = mine.filter((h) => String(h.repeatDate ?? h.date) >= from && (i.from !== undefined || (startOn(String(h.date), String(h.startTime)) ?? now) >= now));
      const stays = mine.some((h) => !drop.includes(h) && String(h.date) >= today);
      const undo = await apply(c, i, `Bring back “${rep.intention}” with its days`, { drop: [...drop.map((h): [UsualList, Row] => ["hours", h]), ...(stays ? [] : [["repeats", row] as [UsualList, Row]])], change: stays ? [["repeats", row, next(row, { until: addDays(from, -1) })]] : [] });
      return { removed: drop.length, undo };
    },

    /**
     * Arranges a week: puts items of the backlog on days and moves planned hours, all of it or none, with one way back. An hour can go
     * where another leaves in the same call, so two can change places. With `anyway` one may lie over something else.
     */
    async "capital.week.arrange.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const now = new Date(), today = dayOf(now), listOf = (v: unknown, field: string): Input[] => { if (v === undefined) return []; if (!Array.isArray(v) || v.some((x) => typeof x !== "object" || x === null)) throw bad(`${field} must be a list.`); return v as Input[]; };
      const puts = listOf(i.put, "put"), moves = listOf(i.move, "move");
      if (!puts.length && !moves.length) throw bad("Say what goes where: put for items of the backlog, move for planned hours.");
      if (puts.length + moves.length > ARRANGE_MOST) throw bad(`Up to ${ARRANGE_MOST} hours can be arranged at once.`);
      if (new Set(moves.map((m) => m.hour)).size !== moves.length) throw bad("Each hour can be moved once.");
      const hours = await desk.all(c, "hours"), gone = new Set(moves.map((m) => m.hour)), days = [...puts, ...moves].map((m) => dateOf(m.date, "date"));
      if (days.some((d) => d < today)) throw bad("An hour goes on today or a later day.");
      const anyway = i.anyway === true, events = anyway ? [] : await eventsFor(c, [...new Set(days)]), placed = hours.filter((h) => !gone.has(h.id));
      /** The place asked for, or the first free hour of the day. Refused when something is there, unless `anyway`. */
      const place = (m: Input, intention: string, own?: Row): { date: string; startTime: string } => {
        const date = String(m.date), at = m.startTime === undefined ? freeTime(placed, date, now, { events: events ?? [] }) : timeOf(m.startTime);
        if (!at) throw conflict(`No free hour is left on ${date}. Nothing was changed.`);
        const start = startOn(date, at);
        if (start === null) throw bad("The clocks go forward over this time. Nothing was changed.");
        if (m.startTime !== undefined && start < now.getTime() - 3_600_000) throw bad(`${at} on ${date} has passed. Nothing was changed.`);
        const fit = fitOf({ startTime: at, intention }, date, { hours: placed, events: events ?? [], now });
        if (!anyway && (fit.kind === "clash" || fit.kind === "there")) throw conflict(`${why(fit)}: ${at} on ${date}. Nothing was changed. Choose another time, leave startTime out for the first free hour, or say anyway to keep both.`);
        placed.push({ ...(own ?? {}), id: own?.id ?? `new ${placed.length}`, date, startTime: at, intention, status: "planned" });
        return { date, startTime: at };
      };
      const change: [UsualList, Row, Row][] = [], make: Row[] = [];
      for (const m of moves) {
        const was = hours.find((h) => h.id === m.hour);
        if (!was) throw missing("That hour is not on the plan. capital.hour.list.v1 has the ids.");
        if (was.status !== "planned") throw conflict("That hour is done, so it stays where it is. Nothing was changed.");
        if (!asExpected(m.expectedUpdatedAt, was)) throw conflict("That hour changed since, so nothing was moved.");
        change.push(["hours", was, next(was, place(m, String(was.intention ?? ""), was))]);
      }
      for (const m of puts) {
        const item = typeof m.item === "string" ? await desk.get(c, "backlog", m.item, i.expectedWorkspace) : null;
        if (!item) throw missing("That item is not on the backlog. capital.backlog.list.v1 has the ids.");
        if (item.status !== "open") throw conflict(`“${oneLine(item.title, WORDS_MAX)}” is completed, so nothing was planned.`);
        const what = { intention: oneLine(item.title, WORDS_MAX), category: String(item.category ?? USUAL_CATEGORY), workMode: "human", expectedOutput: String(item.expectedOutput ?? "") }, at = place(m, what.intention);
        make.push(planned({ ...what, startTime: at.startTime }, at.date, { backlogId: item.id, ...inProject(item) }));
      }
      const title = make.length && change.length ? "Put the week back as it was" : make.length ? `Take ${make.length === 1 ? `“${String(make[0]?.intention)}”` : `${make.length} hours`} off the plan` : `Put ${change.length === 1 ? `“${String(change[0]?.[1].intention)}”` : `${change.length} hours`} back`;
      const undo = await apply(c, i, title, { make: make.map((r) => ["hours", r]), change });
      return { planned: make.length, moved: change.length, hours: [...make, ...change.map(([, , r]) => shown(r))], ...(anyway ? {} : { scheduleRead: events !== null }), undo };
    },

    /** Takes back one of the changes above, but for what changed since. */
    async "capital.batch.undo.v1"(i: Input, c: WorkerCtx) {
      desk.guard(i, c);
      const ws = i.expectedWorkspace, id = typeof i.id === "string" && /^[A-Za-z0-9-]{1,80}$/.test(i.id) ? i.id : "";
      const batch = (id ? await desk.read(c, BATCH + id, ws) : null) as Batch | null;
      if (!batch || !Array.isArray(batch.made) || !Array.isArray(batch.changed) || !Array.isArray(batch.dropped)) return { restored: false, back: 0, kept: 0, message: "That can no longer be taken back." };
      const { back, kept } = await takeBack(c, batch, ws);
      const stay = kept ? ` ${kept === 1 ? "One hour changed since, so it stays as it is." : `${kept} hours changed since, so they stay as they are.`}` : "";
      return { restored: back > 0, back, kept, message: `${back ? "Put back as it was." : "Nothing was put back."}${stay}` };
    },
  };
}
