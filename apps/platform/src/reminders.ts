// Reminders, timers and the stopwatch: what the actions do with the host's timer and this app's own storage. The rules are pure, in
// reminderKeep.ts. A reminder is a row of the host's timer (`schedule`), which says when, and a record in storage, which says what.
import type { WorkerCtx } from "@mini/sdk/worker";
import { isStill } from "@mini/sdk/undo";
import { minutesAhead, wallAt, type InZone } from "@mini/types/reminderDays";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import { readWidgetWhen } from "@mini/types/widgetWhen";
import { REMINDER_ACTION, REMINDER_PREFIX, bounded, coded, reminderAgain, reminderAt, reminderDue, reminderId, reminderWait, reminderWhen } from "./core";
import { CAME_KEY, CAME_MOST, DONE_KEY, DONE_MOST, LATE_MS, LATER, MIN, MISSED_KEY, MISSED_MOST, MISSED_MS, againWait, lastDaily, missedWords, readDone, readMissed, type Done, type Missed, WATCH_KEY, goingTimer, isHabit, laterAt, laterTimes, longerTimer, moved, nextOf, onward, passed, pausedTimer, readCame, readKept, readWatch, repeating, skipping, timerLength, timerWords, turnWatch, unknown, type Came, type Kept, type Later, type LaterTimes, type Watch } from "./reminderKeep";

type Schedule = { id: string; action: string; describe?: string; nextAt?: number | null; input?: { id?: string; again?: boolean; summary?: boolean } };
export type Reminder = {
  id: string; text: string; when: string; nextAt: number | null; /** How it repeats, as `set` takes it. */ every?: string; daily?: string; days?: number[];
  /** With a moment: again each month or year, on this day of the month. */ repeats?: "month" | "year"; day?: number; timeZone?: string;
  /** This one time was moved: when it would have come. */ movedFrom?: number; /** Its next time was left out, and `nextAt` is the one after it. */ skipped?: true;
  /** A timer of this many minutes; `leftMs` while it is paused. */ timer?: number; leftMs?: number; about?: ReminderAbout;
  /** It is said again until it is marked as done. */ keep?: true;
};
export type SetInput = { id?: string; text: string; at?: string; inMinutes?: number; every?: string; daily?: string; days?: number[]; tzOffsetMinutes?: number; repeats?: "month" | "year"; day?: number; timeZone?: string; timer?: number; /** Leave out only its next time. */ skip?: boolean; about?: ReminderAbout; /** Keep reminding until it is marked as done. */ keep?: boolean; /** With `every` in days: the first time, such as the Monday that every two weeks start on. */ starts?: string };
/** What takes a change back, as the bar and a widget's notice offer it. */
export interface Undo { action: "platform.reminder.restore.v1"; input: { id: string; kept?: Kept | null; came?: Came | null; /** What the change left. Changed again since: it stays as it is. */ expected?: Record<string, unknown> }; /** What it does, in a line. */ title: string }

const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw coded("invalid_input", `${what} is required.`);
  if (v.length > max) throw coded("invalid_input", `${what} is longer than ${max} characters.`);
  return v;
};
const idOf = (v: unknown): string => reminderId(text(v, "The reminder id", 40), 0);
const scheduleId = (id: string) => `reminder-${id}`;
/** The row that says one again, and the one row that tells of all that were missed. */
const againId = (id: string) => `reminder-again-${id}`, SUMMARY_ID = "reminder-missed", SUMMARY = "missed-summary";
/** The person's own time zone: that of the computer Mini runs on. */
export const zoneHere = (): string => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
/** A reminder's words, short enough for a line about it. */
const nameOf = (t: string) => ([...t].length > 40 ? `${[...t].slice(0, 39).join("").trimEnd()}…` : t);
/** `words` are the reminder's own; one that was not there before is taken off again. */
const undoTo = (id: string, words: string, input: Omit<Undo["input"], "id">): Undo => ({ action: "platform.reminder.restore.v1", input: { id, ...input }, title: `${input.kept || input.came ? "Bring back" : "Take off"} “${nameOf(words)}”` });
const GONE = "That reminder is not set any more.";

// ---------------------------------------------------------------- keeping them

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown } | null>("storage.kv", "get", { key }))?.value;
const set = (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });
/**
 * Change one of the lists from what is kept now: reminders due in the same minute are each shown by a call of its own, at once, and
 * none may write over what another added. `make` answers null when there is nothing to change; it may run more than once.
 */
async function change<T>(ctx: WorkerCtx, key: string, make: (raw: unknown) => T[] | null): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const value = await get(ctx, key), next = make(value);
    if (!next) return;
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: value == null ? { present: false } : { present: true, value }, replacement: { present: true, value: next } });
    if (swapped) return;
  }
  throw coded("conflict", "Your reminders were being changed somewhere else. Try again.");
}
const keptOf = async (ctx: WorkerCtx, id: string): Promise<Kept | null> => readKept(await get(ctx, REMINDER_PREFIX + id));
const cameOf = async (ctx: WorkerCtx): Promise<Came[]> => readCame(await get(ctx, CAME_KEY), Date.now());
/** The rows that are reminders: not the ones that say one again or tell of the missed ones. */
const schedulesOf = async (ctx: WorkerCtx): Promise<Schedule[]> => ((await ctx.cap<{ schedules?: Schedule[] }>("schedule", "list", {})).schedules ?? []).filter((s) => !s.input?.again && !s.input?.summary);
export const doneOf = async (ctx: WorkerCtx): Promise<Done[]> => readDone(await get(ctx, DONE_KEY), Date.now());

/** Waits for a moment. One missed while Mini was closed is shown when it is open again. */
const waitFor = (ctx: WorkerCtx, id: string, words: string, at: number) =>
  ctx.cap("schedule", "set", { id: scheduleId(id), action: REMINDER_ACTION, input: { id }, label: words.slice(0, 80), every: reminderWait(at, Date.now()), catchUp: true });

/** The host counts a daily time from an offset, so it gets the one there will be when it comes next. */
function offsetFor(k: Kept, now: number): number | undefined {
  if (!k.daily || k.zone === undefined) return undefined;
  return minutesAhead(nextOf(k, now, now, k.zone) ?? now, k.zone);
}
/** Set the host's timer to what is kept. */
async function arm(ctx: WorkerCtx, id: string, k: Kept): Promise<Schedule | undefined> {
  const base = { id: scheduleId(id), action: REMINDER_ACTION, input: { id }, label: k.text.slice(0, 80) };
  if (k.left !== undefined) await ctx.cap("schedule", "set", { ...base, every: 1, enabled: false });
  else if (k.at !== undefined) await waitFor(ctx, id, k.text, k.at);
  else {
    const tz = offsetFor(k, Date.now());
    return (await ctx.cap<{ schedule?: Schedule }>("schedule", "set", { ...base, ...(k.every ? { every: k.every } : { daily: k.daily, ...(k.days ? { days: k.days } : {}) }), ...(tz === undefined ? {} : { tzOffsetMinutes: tz }) })).schedule;
  }
  return undefined;
}
async function keep(ctx: WorkerCtx, id: string, k: Kept): Promise<Schedule | undefined> {
  await set(ctx, REMINDER_PREFIX + id, k);
  return arm(ctx, id, k);
}
async function drop(ctx: WorkerCtx, id: string): Promise<boolean> {
  const r = await ctx.cap<{ removed?: boolean } | null>("schedule", "remove", { id: scheduleId(id) });
  await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
  return r?.removed === true;
}
/** Nobody has to answer for `id` any more, or `now` waits in its place. */
async function putCame(ctx: WorkerCtx, id: string, now: Came | null): Promise<void> {
  let was: Came | undefined;
  await change<Came>(ctx, CAME_KEY, (raw) => {
    const all = readCame(raw, Date.now());
    was = all.find((c) => c.id === id);
    return now || was ? [...all.filter((c) => c.id !== id), ...(now ? [now] : [])].slice(-CAME_MOST) : null;
  });
  // Kept until done: it is said again after a while, and no more once it is answered or was said often enough.
  const wait = now?.keep ? againWait(now.again ?? 0) : null;
  if (now && wait !== null) await ctx.cap("schedule", "set", { id: againId(id), action: REMINDER_ACTION, input: { id, again: true }, label: `Again: ${now.text}`.slice(0, 80), every: reminderWait(Date.now() + wait, Date.now()) });
  else if (was?.keep) await ctx.cap("schedule", "remove", { id: againId(id) }).catch(() => { /* it finds nothing waiting and goes */ });
}
/** Marked as done: it stands in the Done list, newest last. Brought back, it leaves that list. */
async function putDone(ctx: WorkerCtx, id: string, done: Done | null): Promise<void> {
  await change<Done>(ctx, DONE_KEY, (raw) => {
    const all = readDone(raw, Date.now()), rest = all.filter((d) => d.id !== id);
    return done || rest.length < all.length ? [...rest, ...(done ? [done] : [])].slice(-DONE_MOST) : null;
  });
}
const doneNow = (id: string, words: string, about?: ReminderAbout): Done => ({ id, text: words, at: Date.now(), ...(about ? { about } : {}) });

const zoned = (zone: InZone | undefined) => (typeof zone === "string" ? { timeZone: zone } : {});
/** One as it is answered. `s`: the host's row, for one that its own repeat runs. */
function said(id: string, k: Kept, s?: Schedule): Reminder {
  const timer = timerLength(k), at = k.left !== undefined ? null : k.at ?? s?.nextAt ?? null;
  return {
    id, text: k.text, when: k.again ? `Every ${k.again.repeats}` : k.every || k.daily ? (k.at === undefined ? s?.describe : undefined) ?? k.every ?? `Daily at ${k.daily}` : k.at === undefined && k.left === undefined ? s?.describe ?? "" : "Once", nextAt: at,
    ...(k.every ? { every: k.every } : {}), ...(k.daily ? { daily: k.daily, ...(k.days ? { days: k.days } : {}) } : {}),
    ...(k.again ? { repeats: k.again.repeats, day: k.again.day, ...zoned(k.again.zone) } : {}),
    ...(k.from !== undefined && k.from !== k.at ? { movedFrom: k.from } : {}), ...(k.skip !== undefined && k.skip > Date.now() ? { skipped: true as const } : {}), ...(timer && !repeating(k) ? { timer: Math.max(1, Math.round(timer / MIN)) } : {}), ...(k.left === undefined ? {} : { leftMs: k.left }),
    ...(k.about ? { about: k.about } : {}), ...(k.keep ? { keep: true as const } : {}),
  };
}

export async function remindersOf(ctx: WorkerCtx): Promise<Reminder[]> {
  const reminders: Reminder[] = [];
  for (const s of await schedulesOf(ctx)) {
    const id = s.input?.id;
    if (s.action !== REMINDER_ACTION || !id) continue;
    reminders.push(said(id, (await keptOf(ctx, id)) ?? { text: "" }, s));
  }
  return reminders;
}
export const watchOf = async (ctx: WorkerCtx): Promise<Watch | null> => readWatch(await get(ctx, WATCH_KEY));
export const waitingOf = cameOf;

/** What is kept under an id and when it comes, or why nothing can be done with it. */
async function find(ctx: WorkerCtx, id: string): Promise<{ k: Kept; at: number }> {
  const k = await keptOf(ctx, id);
  if (!k) throw coded("not_found", GONE);
  const at = k.at ?? (k.left === undefined ? (await schedulesOf(ctx)).find((s) => s.input?.id === id)?.nextAt : undefined);
  return { k, at: at ?? Date.now() };
}
/** Whether it can be brought back as it was. A daily one from before its zone was kept would come at another time. */
const sure = (k: Kept): boolean => !unknown(k) && !(k.daily && k.at === undefined && k.zone === undefined);
/** What a person sets of one. The next time of one that repeats moves by itself. */
const chosen = (k: Kept | null): Record<string, unknown> => ({ keep: k?.keep ?? null, text: k?.text ?? null, at: k && !repeating(k) ? k.at ?? null : null, every: k?.every ?? null, daily: k?.daily ?? null, days: k?.days ?? null, again: k?.again ?? null, about: k?.about ?? null });
/** As it stands, for Undo: one that the host counts from its last time also keeps when that was to be. */
const asIs = (k: Kept, at: number): Kept => (k.every && k.at === undefined ? { ...k, at, from: at } : k);

// ---------------------------------------------------------------- the actions

/** What `set` is asked for, checked, as it is kept. */
function wanted(input: SetInput, now: number): Kept {
  const words = text(input.text, "The reminder text", 300), length = input.timer === undefined ? undefined : bounded(input.timer, 5, 1, 1440) * MIN;
  if (input.at && input.inMinutes !== undefined) throw coded("invalid_input", "Say when only once: at or inMinutes.");
  const own = input.inMinutes === undefined ? (length !== undefined && !input.at ? now + length : null) : now + bounded(input.inMinutes, 5, 1, 1440) * MIN;
  const at = own ?? reminderAt(input.at, now, input.repeats === "year");
  if (at !== null && (input.every || input.daily)) throw coded("invalid_input", "Say when only once: at, every or daily.");
  if (length !== undefined && (at === null || input.repeats)) throw coded("invalid_input", "A timer runs once.");
  const again = reminderAgain(input, at), about = readAbout(input.about);
  if (input.about != null && !about) throw coded("invalid_input", "about is what the reminder opens: the app, and its params or a web address.");
  // A timer rings once, and a habit comes again by itself: neither is kept until done.
  const more = { ...(about ? { about } : {}), ...(input.keep === true && length === undefined && !/[mh]$/.test(input.every ?? "") ? { keep: true as const } : {}) };
  if (input.starts !== undefined) {
    const first = reminderAt(input.starts, now), { every } = reminderWhen(input);
    if (first === null || at !== null || !every?.endsWith("d")) throw coded("invalid_input", "starts goes with every in days, such as 14d.");
    return { text: words, every, at: first, from: first, ...more };
  }
  if (at !== null) return { text: words, at, ...(again ? { again } : {}), ...(length === undefined ? {} : { timer: length }), ...more };
  const { tzOffsetMinutes: off, ...when } = reminderWhen(input), here = zoneHere();
  // An offset that is this computer's own means its time zone, which the clocks change in; another is kept as it was said.
  return { text: words, ...when, ...(when.daily ? { zone: off === undefined || off === minutesAhead(now, here) ? here : off } : {}), ...more };
}
export async function setReminder(ctx: WorkerCtx, input: SetInput): Promise<Reminder> {
  const now = Date.now(), asked = wanted(input, now), id = reminderId(input.id, now);
  if (input.skip === true && (!repeating(asked) || asked.again?.repeats === "year")) throw coded("invalid_input", "skip goes with every, daily or a reminder for every month.");
  const was = input.id ? await keptOf(ctx, id) : null;
  const k = skipping(asked, was, input.skip === true, was && input.skip === true && was.at === undefined ? (await find(ctx, id)).at : null, now, zoneHere());
  return said(id, k, await keep(ctx, id, k));
}

/** A typed line whose time was read where it was typed (`WidgetAdd.when`). */
export async function addReminder(ctx: WorkerCtx, input: { text: string; when?: unknown }): Promise<Reminder & { undo: Undo }> {
  const w = readWidgetWhen(input.when);
  if (!w) throw coded("invalid_input", "Say when too, such as “Call mum at 6”.");
  const { at, timeZone, minutes, every, daily, days, repeats, day } = w, now = Date.now();
  const made = await setReminder(ctx, { text: input.text, ...(minutes ? { timer: minutes } : every ? { every } : daily ? { daily, days } : { at, ...(repeats ? { repeats, day, timeZone } : {}) }), id: reminderId(undefined, now) });
  return { ...made, undo: undoTo(made.id, made.text, { kept: null }) };
}

/** The reminder that is there with these words for this time. `slack`: how far apart two moments counted from now may be. */
async function alreadySet(ctx: WorkerCtx, asked: Kept, slack: number): Promise<Reminder | undefined> {
  const how = (k: Kept) => JSON.stringify([k.text, k.every, k.daily, k.days, k.zone, k.again && [k.again.repeats, k.again.day, k.again.zone], k.about, k.keep]);
  for (const s of await schedulesOf(ctx)) {
    const id = s.input?.id, k = s.action === REMINDER_ACTION && id ? await keptOf(ctx, id) : null;
    if (!id || !k || k.timer !== undefined || k.skip !== undefined || how(k) !== how(asked)) continue;
    if (asked.at === undefined ? k.at === undefined : k.at !== undefined && Math.abs(k.at - asked.at) <= slack) return said(id, k, s);
  }
  return undefined;
}

/** `set` as the assistant and the bar call it, with how to go back: the one that was there under this id, or none. */
export async function changeReminder(ctx: WorkerCtx, input: SetInput): Promise<Reminder & { /** It was there already, so nothing was added. */ already?: true; undo?: Undo | null | { action: "platform.reminder.remove.v1"; input: { id: string }; title: string } }> {
  // Asked for again with the same words for the same time: one is enough, and the answer is the one that is there.
  const same = input.id || input.skip === true || input.timer !== undefined ? undefined : await alreadySet(ctx, wanted(input, Date.now()), input.inMinutes === undefined ? 0 : MIN);
  if (same) return { ...same, already: true, undo: null };
  const was = input.id ? await keptOf(ctx, reminderId(input.id, 0)) : null;
  const kept = was && sure(was) ? asIs(was, was.every && was.at === undefined ? (await find(ctx, reminderId(input.id, 0))).at : 0) : null;
  const made = await setReminder(ctx, input);
  if (!was) return { ...made, undo: { action: "platform.reminder.remove.v1", input: { id: made.id }, title: `Take off “${nameOf(made.text)}”` } };
  return { ...made, ...(kept ? { undo: undoTo(made.id, kept.text, { kept, expected: chosen(await keptOf(ctx, made.id)) }) } : {}) };
}

export async function removeReminder(ctx: WorkerCtx, input: { id: string }): Promise<{ removed: boolean; undo?: Undo }> {
  const id = idOf(input.id), k = await keptOf(ctx, id), at = k?.every && k.at === undefined ? (await find(ctx, id)).at : 0;
  await putCame(ctx, id, null);
  const removed = await drop(ctx, id);
  return { removed, ...(removed && k && sure(k) ? { undo: undoTo(id, k.text, { kept: asIs(k, at) }) } : {}) };
}

/** Finish one: what has come stops waiting, a one-time reminder is over, and one that repeats goes on to its next time. */
export async function doneReminder(ctx: WorkerCtx, input: { id: string }): Promise<{ done: boolean; next?: { at: number }; undo: Undo | null }> {
  const id = idOf(input.id), came = (await cameOf(ctx)).find((c) => c.id === id), k = await keptOf(ctx, id);
  if (came) {
    await putCame(ctx, id, null);
    await putDone(ctx, id, doneNow(id, came.text, came.about));
    return { done: true, ...(k && repeating(k) ? { next: { at: (await find(ctx, id)).at } } : {}), undo: undoTo(id, came.text, { came }) };
  }
  if (!k || unknown(k)) return { done: false, undo: null };
  if (!repeating(k)) { await drop(ctx, id); await putDone(ctx, id, doneNow(id, k.text, k.about)); return { done: true, undo: undoTo(id, k.text, { kept: k }) }; }
  const { at } = await find(ctx, id), next = passed(k, at, Date.now(), zoneHere());
  if (!next?.at) return { done: false, undo: null };
  await keep(ctx, id, next);
  await putDone(ctx, id, doneNow(id, k.text, k.about));
  return { done: true, next: { at: next.at }, undo: undoTo(id, k.text, { kept: asIs(k, at) }) };
}

/** Put this one time off, or let it go by. One that has come already comes once more. */
export async function moveReminder(ctx: WorkerCtx, input: { id: string; to: string }): Promise<{ next: { at: number }; undo: Undo }> {
  if (input.to === "next") {
    const { done, next, undo } = await doneReminder(ctx, input);
    // Let go by is not done.
    if (done) await putDone(ctx, idOf(input.id), null);
    if (!done || !undo || !next) throw coded("invalid_input", "Only a reminder that repeats has a next time.");
    return { next, undo };
  }
  if (!LATER.includes(input.to as Later)) throw coded("invalid_input", "to is soon, hour, evening, morning, week or next.");
  const id = idOf(input.id), now = Date.now(), to = laterAt(input.to as Later, now, zoneHere(), laterTimes(ctx.settings));
  const came = (await cameOf(ctx)).find((c) => c.id === id), k = await keptOf(ctx, id);
  if (came) {
    // One that repeats was for the time it came at, so its next times stay as they are.
    await keep(ctx, id, k && repeating(k) ? { ...k, at: to, from: came.at } : { text: came.text, at: to, ...(came.about ? { about: came.about } : {}), ...(came.keep ? { keep: true as const } : {}) });
    await putCame(ctx, id, null);
    return { next: { at: to }, undo: undoTo(id, came.text, { kept: k && repeating(k) ? asIs(k, (await find(ctx, id)).at) : null, came }) };
  }
  const found = await find(ctx, id);
  if (unknown(found.k)) throw coded("invalid_input", "Set this reminder again to change when it comes.");
  await keep(ctx, id, moved(found.k, found.at, to));
  return { next: { at: to }, undo: undoTo(id, found.k.text, { kept: asIs(found.k, found.at), expected: chosen(await keptOf(ctx, id)) }) };
}

/** Undo: exactly what was kept, and what was waiting. */
export async function restoreReminder(ctx: WorkerCtx, input: { id: string; kept?: unknown; came?: unknown; expected?: unknown }): Promise<{ restored: boolean }> {
  const id = idOf(input.id), kept = input.kept == null ? null : readKept(input.kept), came = input.came == null ? null : readCame([input.came], Date.now())[0] ?? null;
  if (input.kept != null && !kept) throw coded("invalid_input", "That is not a reminder Mini kept.");
  if (input.expected != null && !isStill(input.expected, chosen(await keptOf(ctx, id)))) throw coded("conflict", "This reminder was changed again since, so it was left as it is.");
  if (kept) await keep(ctx, id, kept);
  else if (input.kept === null) await drop(ctx, id);
  if (came || input.came === null) await putCame(ctx, id, came && { ...came, id });
  // Brought back, it is not done after all.
  if (kept || came) await putDone(ctx, id, null);
  return { restored: !!(kept || came) };
}

export async function startTimer(ctx: WorkerCtx, input: { name?: string; minutes?: number }): Promise<(Reminder & { undo: Undo }) | { stopwatch: Watch }> {
  const name = (input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (input.minutes === undefined && /^(?:start\s+)?(?:the\s+|a\s+)?stopwatch$/i.test(name)) return { stopwatch: await setWatch(ctx, { do: "start" }) };
  if (input.minutes === undefined) throw coded("invalid_input", "Say how long, such as “Pasta 9 min”.");
  const minutes = bounded(input.minutes, 5, 1, 1440), now = Date.now();
  const made = await setReminder(ctx, { text: name && !/^timer$/i.test(name) ? name : timerWords(minutes), timer: minutes });
  return { ...made, nextAt: made.nextAt ?? now, undo: undoTo(made.id, made.text, { kept: null }) };
}

export async function changeTimer(ctx: WorkerCtx, input: { id: string; do: string; minutes?: number }): Promise<Reminder & { undo: Undo }> {
  const id = idOf(input.id), now = Date.now(), k = await keptOf(ctx, id), came = (await cameOf(ctx)).find((c) => c.id === id);
  if (input.do === "again") {
    const was = k ?? came, length = was && timerLength(was);
    if (!was || !length) throw coded("not_found", "That timer is not there any more.");
    const next: Kept = { text: was.text, at: now + length, timer: length, ...(was.about ? { about: was.about } : {}) };
    await keep(ctx, id, next);
    await putCame(ctx, id, null);
    return { ...said(id, next), undo: undoTo(id, was.text, { kept: k, came: came ?? null }) };
  }
  if (!k || repeating(k)) throw coded("not_found", "That timer is not there any more.");
  const change = { pause: () => pausedTimer(k, now), resume: () => goingTimer(k, now), add: () => longerTimer(k, bounded(input.minutes, 1, 1, 1440) * MIN, now) }[input.do];
  if (!change) throw coded("invalid_input", "do is pause, resume, add or again.");
  const next = change();
  await keep(ctx, id, next);
  return { ...said(id, next), undo: undoTo(id, k.text, { kept: k }) };
}

/** The one stopwatch. `state`: the shell's own copy, which counts where it was changed later than this one. */
export async function setWatch(ctx: WorkerCtx, input: { do?: string; state?: unknown }): Promise<Watch> {
  const mine = await watchOf(ctx), theirs = readWatch(input.state);
  const w = input.do ? turnWatch(mine, input.do, Date.now()) : theirs && (!mine || theirs.set > mine.set) ? theirs : mine;
  if (!w) return turnWatch(null, "stop", Date.now());
  if (w !== mine) await set(ctx, WATCH_KEY, w);
  return w;
}

/** In the window, and as the computer's own notification when Mini is not in front: a reminder nobody sees is no reminder. */
const tell = (ctx: WorkerCtx, words: string, about?: ReminderAbout, kept?: boolean) => ctx.cap("notify", "toast", { text: `Reminder: ${words}`, deliver: true, ...(about || kept ? { view: { viewId: "reminder", params: { ...(about ? { about } : {}), ...(kept ? { keep: true } : {}) } } } : {}) });

/** One came much later than its time: it is not told by itself. A minute on, one notice tells of all of them. */
async function missedOne(ctx: WorkerCtx, m: Missed): Promise<void> {
  await change<Missed>(ctx, MISSED_KEY, (raw) => [...readMissed(raw).filter((x) => x.id !== m.id), m].slice(-MISSED_MOST));
  await ctx.cap("schedule", "set", { id: SUMMARY_ID, action: REMINDER_ACTION, input: { id: SUMMARY, summary: true }, label: "Reminders you missed", every: 1 });
}
/** The one notice for what was missed. Each of them waits in the list to be answered, as one that came on time does. */
async function tellMissed(ctx: WorkerCtx): Promise<{ shown: boolean }> {
  await ctx.cap("schedule", "remove", { id: SUMMARY_ID });
  const waiting = await cameOf(ctx), all = readMissed(await get(ctx, MISSED_KEY)).filter((m) => waiting.some((c) => c.id === m.id));
  await ctx.cap("storage.kv", "delete", { key: MISSED_KEY });
  const words = missedWords(all);
  if (!words) return { shown: false };
  if (all.length === 1) { const c = waiting.find((x) => x.id === all[0].id); await tell(ctx, all[0].text, c?.about, c?.keep); }
  else await ctx.cap("notify", "toast", { text: words, deliver: true });
  return { shown: true };
}
/** Kept until done and still not answered: said once more, and after a few times it only waits in the list. */
async function sayAgain(ctx: WorkerCtx, id: string): Promise<{ shown: boolean }> {
  await ctx.cap("schedule", "remove", { id: againId(id) });
  const came = (await cameOf(ctx)).find((c) => c.id === id);
  if (!came?.keep || againWait(came.again ?? 0) === null) return { shown: false };
  await tell(ctx, came.text, came.about, true);
  // It waits from now on: a window that shows this notice finds it by that time.
  await putCame(ctx, id, { ...came, at: Date.now(), again: (came.again ?? 0) + 1 });
  return { shown: true };
}

export async function fireReminder(ctx: WorkerCtx, input: { id: string; due?: boolean; again?: boolean; summary?: boolean }): Promise<{ shown: boolean }> {
  if (input.summary === true) return tellMissed(ctx);
  if (input.again === true) return sayAgain(ctx, idOf(input.id));
  const id = idOf(input.id), k = await keptOf(ctx, id), now = Date.now();
  if (!k || k.left !== undefined) return { shown: false };
  const { text: words, at, about } = k;
  // Only the timer moves a one-time reminder on: shown by hand, it still comes at its time.
  const timer = ctx.actor.kind === "app";
  if (at && timer && !reminderDue(at, now)) {
    await waitFor(ctx, id, words, at);
    return { shown: false };
  }
  // An open window counts a timer down to the second and says when it is over; it moves a reminder on only once its time has come.
  const over = timer || (input.due === true && !!at && at <= now + 1_000);
  if (input.due === true && !over) return { shown: false };
  if (!over) { await tell(ctx, words, about, k.keep); return { shown: true }; }
  const length = timerLength(k), waits: Came | null = isHabit(k) ? null : { id, text: words, at: now, ...(length && !repeating(k) ? { timer: length } : {}), ...(about ? { about } : {}), ...(k.keep ? { keep: true as const } : {}) };
  if (!at) {
    // The host's own repeat runs it, and has moved it on already. Its time long gone, Mini was closed: it is told with the others.
    // (A day back less a moment is today's own, come a breath early.)
    const was = lastDaily(k, now, zoneHere()), late = waits !== null && was !== null && now - was > LATE_MS && now - was < 24 * 60 * MIN - LATE_MS;
    if (!late) await tell(ctx, words, about, k.keep);
    if (waits) await putCame(ctx, id, late ? { ...waits, missed: true } : waits);
    if (late) await missedOne(ctx, { id, text: words, at: was });
    const next = onward(k, now, now, zoneHere());
    if (next?.at || (k.zone !== undefined && offsetFor(k, now) !== minutesAhead(now, k.zone))) await keep(ctx, id, next ?? k);
    return { shown: !late };
  }
  // Two windows and the timer can all come for it: the one that takes it off is the one that shows it.
  const gone = await ctx.cap<{ removed?: boolean } | null>("schedule", "remove", { id: scheduleId(id) });
  if (gone?.removed === false) return { shown: false };
  // A daily one from the day before yesterday is passed over, as the host does with its own.
  const stale = !!(k.daily || k.every) && now - at > MISSED_MS;
  // Long past its time, Mini was closed or the computer slept: one notice tells of all of those, a minute on. A timer says so itself.
  const late = !stale && !length && now - at > LATE_MS;
  if (!stale && !late) {
    try { await tell(ctx, words, about, k.keep); } catch (e) { await waitFor(ctx, id, words, now); throw e; }
  }
  // Months it missed while Mini was closed are one reminder, not one each.
  const next = onward(k, at, now, zoneHere());
  if (next) await keep(ctx, id, next);
  else await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
  if (waits && !stale) await putCame(ctx, id, late ? { ...waits, missed: true } : waits);
  if (waits && late) await missedOne(ctx, { id, text: words, at });
  return { shown: !stale && !late };
}

/** It is before this evening, so that is still somewhere to put a reminder. */
export const beforeEvening = (now: number, times: LaterTimes): boolean => wallAt(now, zoneHere()).minute < times.evening;
