// Habits' actions: the one place that reads and writes, for the view, the Agent, the launcher and the widget alike.
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill } from "@mini/sdk/undo";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { findScreen, tickScreen, todayWidget } from "./cards";
import { brokenRun, dayWords, type DayState, type Habit, type HabitView, type HistoryView, habitView, historyView, howOften, type Mark, type Marks, planOn, reminderText, type Run, runText, stateOn, tally, type Tally } from "./core";
import { dateText, localDay, longDate } from "./days";
import { type DaysOffInput, type DaysOffView, daysOffText, daysOffView, removeDaysOff, setDaysOff } from "./daysOff";
import { backTo, type Change, changed, changedBack, heldBy, checkNameFree, cleanDay, conflict, type Details, findHabit, invalid, newHabit, skipped, ticked, type TickInput, type Undo, type Which } from "./edits";
import { type Insights, insightsOf, RANGES, type Range } from "./insights";
import { type FileActions, fileActions } from "./fileActions";
import { follow, type Followed } from "./follow";
import { remind } from "./remind";
import { addHabit, allMarks, changeDaysOff, changeHabit, changeMark, deletedHabits, eachHabit, readDaysOff, readHabits, readLetGo, removeHabit, restoreHabit, viewsOf, writeOrder } from "./store";
import { roomHere } from "@mini/sdk/teamCopy";
import { entryProblem, groups, LINKS, oftenOf, ROOM } from "./together";

type OneHabit = { habit: HabitView };
/** `undo: null`: it was so already, and there is nothing to take back. */
type Marked = OneHabit & { undo: Undo | null };
export interface Deleted { id: string; name: string; when: string }
/** A run that ended in the last few days on one day that was not done, and can be put right. */
export interface Mend { id: string; name: string; date: string; run: Run & { text: string } }
/** One habit on one day. */
export interface DayRow { id: string; name: string; state: DayState; amount: number; of: number; unit: string; text: string }
/** Which habit, for an action whose `name` is a new name. */
type Update = Change & { id?: string; habit?: string; /** What the change that this takes back left. */ expected?: Record<string, unknown> };
export type Actions = FileActions & {
  "habits.today.v1": { input: Record<string, never>; output: { date: string; done: number; total: number; skipped: number; text: string; habits: HabitView[]; notToday: HabitView[] } };
  "habits.list.v1": { input: Record<string, never>; output: { date: string; habits: HabitView[]; stopped: HabitView[]; deleted: number; mends: Mend[]; daysOff: DaysOffView[] } };
  "habits.history.v1": { input: Which & { weeks?: number }; output: HistoryView };
  "habits.insights.v1": { input: Which & { range?: Range; map?: boolean }; output: Insights };
  "habits.day.v1": { input: { date?: string }; output: { date: string; done: number; of: number; text: string; habits: DayRow[]; daysOff: DaysOffView[] } };
  "habits.daysoff.list.v1": { input: Record<string, never>; output: { daysOff: DaysOffView[]; past: DaysOffView[] } };
  "habits.daysoff.set.v1": { input: DaysOffInput; output: { daysOff: DaysOffView; undo: Undo | null } };
  "habits.daysoff.remove.v1": { input: { id: string }; output: { id: string; text: string; undo: Undo | null } };
  "habits.add.v1": { input: Details; output: OneHabit & { undo: Undo } };
  "habits.update.v1": { input: Update; output: OneHabit & { /** Left out in the rare case that one change cannot take it back. */ undo?: Undo | null } };
  "habits.tick.v1": { input: Which & TickInput & { date?: string }; output: Marked };
  "habits.skip.v1": { input: Which & { date?: string; skip?: boolean }; output: Marked };
  "habits.order.v1": { input: { ids: string[] }; output: { ids: string[]; undo: Undo | null } };
  "habits.delete.v1": { input: Which; output: { id: string; name: string; undo: Undo } };
  "habits.deleted.v1": { input: Record<string, never>; output: { habits: Deleted[] } };
  "habits.restore.v1": { input: { id: string }; output: OneHabit & { undo: Undo } };
  "habits.follow.v1": { input: Record<string, never>; output: { ticked: Followed[] } };
  "habits.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "habits.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number; unattended?: boolean }; output: { items: LinkedItem[] } };
  "habits.widget.today.v1": { input: Record<string, never>; output: WidgetData };
  "habits.launcher.tick.v1": { input: Record<string, never>; output: LauncherAnswer };
  "habits.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const HISTORY_WEEKS = 13, HISTORY_WEEKS_MAX = 53 * 10;
const tracked = (h: Habit): boolean => h.stopped === undefined;
const newId = () => `h_${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, "0")}`;

async function one(ctx: WorkerCtx, h: Habit, today: number): Promise<OneHabit> {
  const [habit] = await viewsOf(ctx, [h], today);
  await pushWidget(ctx, today);
  return { habit: habit as HabitView };
}

/** How a tick is taken back: by as much as it changed, so what was ticked since stays, or the skip it took the place of. */
function untick(h: Habit, day: number, was: Mark, now: Mark, today: number): Undo | null {
  const which = { id: h.id, date: dateText(day) }, on = day === today ? "today" : `on ${longDate(day, today)}`;
  if (was.skip) {
    // Skipping again does not take off what a tick added to part of an amount: then the tick is taken off, and the day skipped with it.
    const back = skipped(h, day, now, true, today), title = `Skip “${h.name}” ${on} again`;
    return back.n === was.n ? { action: "habits.skip.v1", input: which, title } : { action: "habits.tick.v1", input: { ...which, add: was.n - now.n, skip: true }, title };
  }
  return now.n === was.n ? null : { action: "habits.tick.v1", input: { ...which, add: was.n - now.n }, title: now.n > was.n ? `Take back “${h.name}” ${on}` : `Tick “${h.name}” ${on} again` };
}

async function widget(ctx: WorkerCtx, today: number): Promise<WidgetData> {
  const views = await viewsOf(ctx, (await readHabits(ctx)).filter(tracked), today);
  return todayWidget(views.filter((h) => h.today.due), tally(views), dateText(today), views);
}
/** Shows a change at once where the widget is on screen. It is only a nudge: the widget also asks by itself. */
async function pushWidget(ctx: WorkerCtx, today: number): Promise<void> {
  if (!ctx.widgets) return;
  try { await ctx.widgets.update("today", await widget(ctx, today)); } catch { /* the next refresh shows it */ }
}

/** What people keep together here, less what the person keeps as one of `own`. */
async function sharedHere(ctx: WorkerCtx, own: readonly Habit[]): Promise<LinkedItem[]> {
  const here = await roomHere(ctx, ROOM, entryProblem);
  if (!here) return [];
  const { list } = LINKS.parse((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: LINKS.key })).value);
  const known = new Set(list.filter((l) => l.place === here.place && own.some((h) => h.id === l.habit)).map((l) => l.id));
  return groups(here.entries, undefined).filter((g) => !known.has(g.id)).map((g) => ({ key: g.id, title: g.habit.name, kind: "Habit", detail: `${oftenOf({ ...g.habit, amount: 1, unit: "" })}, kept together` }));
}

export default defineWorker<Actions>({
  async "habits.today.v1"(_input, ctx) {
    const today = localDay(), views = await viewsOf(ctx, (await readHabits(ctx)).filter(tracked), today), t: Tally = tally(views);
    return { date: dateText(today), ...t, habits: views.filter((h) => h.today.due), notToday: views.filter((h) => !h.today.due) };
  },
  async "habits.list.v1"(_input, ctx) {
    const today = localDay(), [habits, gone, off, letGo] = await Promise.all([readHabits(ctx), deletedHabits(ctx, Date.now()), readDaysOff(ctx), readLetGo(ctx)]);
    const looked = await eachHabit(ctx, habits, today, (h, marks) => ({ view: habitView(h, marks, today), broken: brokenRun(h, marks, today) })), views = looked.map((l) => l.view);
    const mends = looked.flatMap(({ view, broken }): Mend[] => (broken && letGo[view.id] !== dateText(broken.day) ? [{ id: view.id, name: view.name, date: dateText(broken.day), run: { ...broken.run, text: runText(broken.run) } }] : [])).sort((a, b) => b.run.count - a.run.count);
    return { date: dateText(today), habits: views.filter((h) => h.status !== "stopped"), stopped: views.filter((h) => h.status === "stopped"), deleted: gone.length, mends, daysOff: off.filter((d) => d.to >= today).map((d) => daysOffView(d, habits, today)) };
  },
  async "habits.history.v1"(input, ctx) {
    const weeks = input?.weeks ?? HISTORY_WEEKS;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > HISTORY_WEEKS_MAX) throw invalid(`Ask for 1 to ${HISTORY_WEEKS_MAX} weeks.`);
    const today = localDay(), h = findHabit(await readHabits(ctx), input ?? {});
    const [all] = await allMarks(ctx, [h], today);
    return historyView(h, (all as { marks: Marks }).marks, today, weeks);
  },
  async "habits.insights.v1"(input, ctx) {
    const range = input?.range ?? "quarter";
    if (!RANGES.includes(range)) throw invalid("Choose month, quarter or year for the range.");
    const today = localDay(), habits = await readHabits(ctx), only = input?.id || input?.name ? findHabit(habits, input) : undefined;
    return insightsOf(await allMarks(ctx, only ? [only] : habits.filter(tracked), today), range, today, { map: input?.map === true, runs: !!only });
  },
  async "habits.day.v1"(input, ctx) {
    const today = localDay(), day = cleanDay(input?.date, today), [habits, off] = await Promise.all([readHabits(ctx), readDaysOff(ctx)]);
    const rows = await eachHabit(ctx, habits, today, (h, marks): DayRow | null => {
      const { n, skip } = marks.at(day), state = stateOn(h, marks, day, today), plan = planOn(h, day);
      if (!n && !skip && (day < h.from || (h.stopped !== undefined && day >= h.stopped))) return null;
      const words = dayWords({ date: dateText(day), state, amount: n }, { amount: plan.amount, unit: plan.unit, every: plan.every, from: dateText(h.from) }, today);
      return { id: h.id, name: h.name, state, amount: n, of: plan.amount, unit: plan.unit, text: words.slice(words.indexOf(": ") + 2) };
    });
    const there = rows.filter((r) => r !== null), done = there.filter((r) => r.state === "done").length, of = done + there.filter((r) => ["notdone", "open", "partly"].includes(r.state)).length;
    return { date: dateText(day), done, of, text: `${longDate(day, today)}: ${of ? `${done} of ${of} done` : there.some((r) => r.state === "dayoff") ? "a day off" : "nothing due"}.`, habits: there, daysOff: off.filter((d) => d.from <= day && day <= d.to).map((d) => daysOffView(d, habits, today)) };
  },
  async "habits.daysoff.list.v1"(_input, ctx) {
    const today = localDay(), [habits, off] = await Promise.all([readHabits(ctx), readDaysOff(ctx)]), views = off.map((d) => daysOffView(d, habits, today));
    return { daysOff: views.filter((d) => d.when !== "past"), past: views.filter((d) => d.when === "past").reverse() };
  },
  async "habits.daysoff.set.v1"(input, ctx) {
    const today = localDay(), habits = await readHabits(ctx), id = newId().replace(/^h/, "d");
    const { set, undo } = await changeDaysOff(ctx, (list) => setDaysOff(list, input ?? {}, habits, id, today));
    await pushWidget(ctx, today);
    return { daysOff: daysOffView(set, habits, today), undo };
  },
  async "habits.daysoff.remove.v1"(input, ctx) {
    const today = localDay(), habits = await readHabits(ctx), { gone, undo } = await changeDaysOff(ctx, (list) => removeDaysOff(list, input?.id, habits, today));
    await pushWidget(ctx, today);
    return { id: gone.id, text: daysOffText(gone, today), undo };
  },
  async "habits.add.v1"(input, ctx) {
    const today = localDay(), habits = await readHabits(ctx);
    // Always later than the ones there are, so two added in the same moment keep their order.
    const h = newHabit(input ?? {}, newId(), today, Math.max(Date.now(), ...habits.map((x) => x.created + 1)));
    checkNameFree(habits, h);
    await addHabit(ctx, h, habits);
    return { ...await one(ctx, h, today), undo: { action: "habits.delete.v1", input: { id: h.id }, title: `Take off “${h.name}”` } };
  },
  async "habits.update.v1"(input, ctx) {
    const { id, habit, expected, ...asked } = input ?? {};
    const today = localDay(), habits = await readHabits(ctx), target = findHabit(habits, { id, name: habit });
    let was = target;
    const h = await changeHabit(ctx, target.id, (stored) => {
      was = stored;
      if (!isStill(expected, heldBy(stored))) throw conflict(`“${stored.name}” was changed again since, so it was left as it is.`);
      const next = changed(stored, asked, today);
      if (next.name !== stored.name) checkNameFree(habits, next);
      return next;
    });
    const undo = changedBack(was, h, today);
    return { ...await one(ctx, h, today), ...(undo === undefined ? {} : { undo }) };
  },
  async "habits.tick.v1"(input, ctx) {
    const today = localDay(), h = findHabit(await readHabits(ctx), input ?? {}), day = cleanDay(input?.date, today);
    const { was, now } = await changeMark(ctx, h, day, (mark) => ticked(h, day, mark, input ?? {}));
    return { ...await one(ctx, h, today), undo: untick(h, day, was, now, today) };
  },
  async "habits.skip.v1"(input, ctx) {
    const today = localDay(), h = findHabit(await readHabits(ctx), input ?? {}), day = cleanDay(input?.date, today);
    const { was, now } = await changeMark(ctx, h, day, (mark) => skipped(h, day, mark, input?.skip !== false, today));
    return { ...await one(ctx, h, today), undo: backTo(h, dateText(day), was, now, false) };
  },
  async "habits.order.v1"(input, ctx) {
    const wanted = Array.isArray(input?.ids) ? input.ids : [], have = (await readHabits(ctx)).map((h) => h.id);
    // Those not named keep their order after the ones that are.
    const first = [...new Set(wanted)].filter((id) => have.includes(id)), ids = [...first, ...have.filter((id) => !first.includes(id))];
    await writeOrder(ctx, ids);
    return { ids, undo: ids.every((id, i) => id === have[i]) ? null : { action: "habits.order.v1", input: { ids: have }, title: "Put your habits back in the order they had" } };
  },
  async "habits.delete.v1"(input, ctx) {
    const h = findHabit(await readHabits(ctx), input ?? {});
    await removeHabit(ctx, h, Date.now());
    await pushWidget(ctx, localDay());
    return { id: h.id, name: h.name, undo: { action: "habits.restore.v1", input: { id: h.id }, title: `Bring back “${h.name}”` } };
  },
  async "habits.restore.v1"(input, ctx) {
    const habits = await readHabits(ctx);
    const back = await restoreHabit(ctx, String(input?.id ?? ""), (h) => {
      const same = habits.find((x) => x.name.toLowerCase() === h.name.toLowerCase());
      if (same) throw conflict(`You have another habit called ${same.name} now. Give that one another name first, then bring this one back.`);
    });
    return { ...await one(ctx, back, localDay()), undo: { action: "habits.delete.v1", input: { id: back.id }, title: `Delete “${back.name}” again` } };
  },
  ...fileActions(newId, pushWidget),
  async "habits.deleted.v1"(_input, ctx) {
    const today = localDay();
    return { habits: (await deletedHabits(ctx, Date.now())).map(({ habit, at }) => { const day = localDay(new Date(at)); return { id: habit.id, name: habit.name, when: day === today ? "Deleted today" : `Deleted on ${longDate(day, today)}` }; }) };
  },
  async "habits.follow.v1"(_input, ctx) {
    const today = localDay(), ticked = await follow(ctx, today);
    if (ticked.length) await pushWidget(ctx, today);
    return { ticked };
  },
  async "habits.remind.v1"(_input, ctx) { return remind(ctx, async () => { await follow(ctx, localDay()); return reminderText(await viewsOf(ctx, (await readHabits(ctx)).filter(tracked), localDay())); }); },
  // A name and how often, never how it goes or who keeps it: the list it is shown in may be on a shared screen. What people
  // keep together is named to the person alone: no action here tells an agent of it.
  async "habits.linked.items.v1"(input, ctx) {
    const person = whoAsksLinked(ctx.actor, ctx.task) === "person" && input?.unattended !== true;
    const today = localDay(), habits = await readHabits(ctx);
    // Found by a word, one that the person keeps too is one habit, theirs.
    const shared = person ? await sharedHere(ctx, input?.query === undefined ? [] : habits) : [];
    return linkedItems(input, [...habits.map((h) => ({ key: mineKey(h.id), title: h.name, kind: "Habit", detail: tracked(h) ? howOften({ ...planOn(h, today), amount: 1, unit: "" }) : "Stopped" })), ...shared]);
  },
  async "habits.widget.today.v1"(_input, ctx) { return widget(ctx, localDay()); },
  async "habits.launcher.tick.v1"(_input, ctx) {
    const today = localDay();
    return tickScreen(await viewsOf(ctx, (await readHabits(ctx)).filter(tracked), today), dateText(today));
  },
  // Every habit: Mini picks the ones that have the words.
  async "habits.launcher.find.v1"(_input, ctx) {
    const today = localDay();
    return findScreen(await viewsOf(ctx, (await readHabits(ctx)).filter(tracked), today), dateText(today));
  },
});
