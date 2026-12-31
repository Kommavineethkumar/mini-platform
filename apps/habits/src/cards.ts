// Habits outside its own window: the "today" widget and "Tick a habit" in the launcher. Data only: Mini draws both. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetDayMark, WidgetDays, WidgetItem } from "@mini/types";
import { AMOUNT_MAX, type DayState, type HabitView, num, stepOf, stepWords, type Tally } from "./core";

const APP = "dev.mini.habits";
const isOver = (h: Pick<HabitView, "today">): boolean => h.today.state === "done" || h.today.state === "skipped";
const amountText = (h: HabitView): string => (h.amount > 1 ? `${num(h.today.amount)} of ${num(h.amount)}${h.unit ? ` ${h.unit}` : ""}` : "");

/** Rows with their days drawn: more than any card shows at once. */
const STRIPS = 20;
const MARK: Record<DayState, WidgetDayMark> = { done: "done", partly: "partly", notdone: "missed", open: "today", skipped: "off", paused: "off", dayoff: "off", unread: "off", off: "off" };
/** Whether anything was done on a day before today. Until then there is nothing to look back on, and a row of misses helps nobody. */
const begun = (marks: readonly WidgetDayMark[]): boolean => marks.slice(0, -1).some((m) => m === "done" || m === "partly");
const stillOpen = (marks: readonly WidgetDayMark[]): string => (["today", "partly"].includes(marks[marks.length - 1] ?? "") ? ", today still open" : "");
const days = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;

/** The last 7 days of one habit: "5 of the last 7 days". */
export function habitDays(h: HabitView): WidgetDays | undefined {
  const marks = h.recent.map((d) => MARK[d.state]), from = h.recent[0]?.date;
  if (!from || !begun(marks)) return undefined;
  const done = marks.filter((m) => m === "done").length, asked = marks.filter((m) => m !== "off").length;
  // With a number of times a week no one day is due, so the days are simply counted.
  const text = h.every === "week" || asked === marks.length ? `${done} of the last ${days(marks.length)}` : `${done} of ${days(asked)} it was due in the last ${marks.length}`;
  return { text: text + stillOpen(marks), from, marks };
}

/** The last 7 days of all of them together: a day is done when everything it asked for was. */
export function allDays(habits: readonly HabitView[]): WidgetDays | undefined {
  const from = habits[0]?.recent[0]?.date;
  if (!from) return undefined;
  const marks = (habits[0]?.recent ?? []).map((_, i): WidgetDayMark => {
    const all = habits.map((h) => MARK[h.recent[i]?.state ?? "off"]).filter((m) => m !== "off");
    if (!all.length) return "off";
    if (all.every((m) => m === "done")) return "done";
    if (i === (habits[0]?.recent.length ?? 0) - 1) return "today";
    return all.some((m) => m !== "missed") ? "partly" : "missed";
  });
  if (!begun(marks)) return undefined;
  const done = marks.filter((m) => m === "done").length, some = marks.filter((m) => m === "partly").length;
  return { text: `${done ? `All habits done on ${days(done)}` : `Some habits done on ${days(some)}`} of the last ${marks.length}${stillOpen(marks)}`, from, marks };
}

/**
 * The habits due today as a ring ("2 of 4") over the rows, those still open first, so a small card shows what is left. One press
 * ticks a habit, or adds one to an amount, with Undo. `today` is written out, so a card drawn before midnight ticks the day it shows.
 */
export function todayWidget(due: readonly HabitView[], t: Tally, today: string, active: readonly HabitView[]): WidgetData {
  const title = "Habits today";
  if (!active.length) return { kind: "empty", title, empty: { text: "No habits yet. Type your first one here." }, add: { id: "habits.add.v1", label: "Add habit", field: "name", placeholder: "Add habit, like Read", done: "Habit added" } };
  if (!due.length) return { kind: "empty", title, glance: { text: t.text.startsWith("A day off") ? "Day off" : "Nothing due", icon: "check" }, empty: { text: t.text.startsWith("A day off") ? "A day off today. Every run stays as it is." : "Nothing is due today." } };
  const items = [...due.filter((h) => !isOver(h)), ...due.filter(isOver)].map((h, i): WidgetItem => {
    const strip = i < STRIPS ? habitDays(h) : undefined;
    const done = h.today.state === "done", skipped = h.today.state === "skipped";
    // Beside the days there is room for the figure alone: "5 of 8", "12 in a row".
    const run = strip && h.run.unit !== "weeks" ? `${h.run.count} in a row` : h.run.text;
    const sub = (strip && h.amount > 1 ? `${num(h.today.amount)} of ${num(h.amount)}` : amountText(h)) || (h.every === "week" ? `${h.week.done} of ${h.week.of} this week` : h.run.count > 1 ? run : "");
    return {
      id: h.id, title: h.name, ...(sub && !skipped ? { subtitle: sub } : {}), ...(done ? { badge: "Done", tint: "ok" as const } : skipped ? { badge: "Skipped" } : {}), ...(strip ? { days: strip } : {}),
      open: { app: APP, view: "main", params: { habit: h.id } },
      ...(isOver(h) || h.today.state === "unread" ? {} : { action: tickButton(h, today) }), ...(h.today.state === "unread" ? {} : { more: [otherButton(h, today)] }),
    };
  });
  const left = t.total - t.done;
  // A small card has no rows, so it shows one strip for all of them.
  const all = allDays(active);
  const rows = { title, items, ...(all ? { days: all } : {}), glance: { text: !t.total ? (t.skipped ? "Skipped" : "Could not be read") : left ? `${t.done} of ${t.total}` : "All done", icon: "check", ...(t.total && !left ? { tint: "ok" as const } : {}) } };
  // With everything skipped there is nothing to count, so there is no ring.
  if (!t.total) return { kind: "list", subtitle: t.skipped ? `${items.length === 1 ? "habit" : "habits"}, skipped` : t.text, ...rows };
  return { kind: "progress", progress: { value: t.done, max: t.total, label: left ? `${left} left today` : "All done today" }, ...rows };
}

/** A habit that is just ticked has a tick box; one that counts an amount has "Add 1", or a round part of a large amount. No name in what is said: it may show anywhere. */
function tickButton(h: HabitView, today: string): NonNullable<WidgetItem["action"]> {
  const id = "habits.tick.v1", on = { id: h.id, date: today }, by = stepOf(h.amount);
  return h.amount > 1
    ? { id, input: { ...on, add: by }, label: `Add ${num(by)}`, done: `${by === 1 ? "One" : num(by)} added`, undo: { id, input: { ...on, add: -Math.min(by, AMOUNT_MAX - h.today.amount) } } }
    : { id, input: { ...on, done: true }, label: "Mark done", icon: "check", done: "Marked done", undo: { id, input: { ...on, done: false } } };
}

/** The row's other thing: a day to leave out, or a way back from a tick or a skip that was a mistake. */
function otherButton(h: HabitView, today: string): NonNullable<WidgetItem["action"]> {
  const on = { id: h.id, date: today };
  const skip = (label: string, set: boolean, done: string) => ({ id: "habits.skip.v1", label, icon: set ? "right" : "undo", input: { ...on, skip: set }, done, undo: { id: "habits.skip.v1", input: { ...on, skip: !set } } });
  if (h.today.state === "skipped") return skip("Do not skip today", false, "Back for today");
  if (h.today.state !== "done") return skip("Skip today", true, "Skipped today");
  const id = "habits.tick.v1", by = stepOf(h.amount);
  return h.amount > 1
    ? { id, label: stepWords(h.amount, true), icon: "minus", input: { ...on, add: -by }, done: `${by === 1 ? "One" : num(by)} taken away`, undo: { id, input: { ...on, add: by } } }
    : { id, label: "Not done after all", icon: "undo", input: { ...on, done: false }, done: "Marked not done", undo: { id, input: { ...on, done: true } } };
}

function rowFor(h: HabitView, today: string): LauncherItem {
  const tick = (title: string, input: Record<string, unknown>, icon = "check"): LauncherAction => ({ do: "run", title, icon, action: "habits.tick.v1", input: { id: h.id, date: today, ...input }, after: "refresh" });
  const { state } = h.today, counts = h.amount > 1, by = stepOf(h.amount);
  const first = counts ? [tick(stepWords(h.amount), { add: by }, "plus"), ...(h.today.amount > 0 ? [tick(stepWords(h.amount, true), { add: -by }, "minus")] : [])] : state === "done" ? [tick("Untick", { done: false }, "minus")] : [tick("Tick", { done: true })];
  return {
    id: h.id, title: h.name, subtitle: h.note, icon: state === "done" ? "check" : "clock",
    tags: state === "done" ? [{ text: "Done", tone: "ok" }] : state === "skipped" ? [{ text: "Skipped" }] : [],
    actions: [
      ...first,
      ...(state === "done" || !h.today.due ? [] : [{ do: "run", title: state === "skipped" ? "Do not skip today" : "Skip today", icon: state === "skipped" ? "undo" : "right", action: "habits.skip.v1", input: { id: h.id, date: today, ...(state === "skipped" ? { skip: false } : {}) }, after: "refresh" } satisfies LauncherAction]),
      { do: "open", title: "Open in Habits", icon: "window", view: "main", params: { habit: h.id } },
    ],
  };
}

/** For the launcher's search: Return opens the habit, since a name typed in passing should tick nothing. */
export function findScreen(habits: readonly HabitView[], today: string): LauncherAnswer {
  const items = habits.map((h) => rowFor(h, today)).map((r) => ({ ...r, actions: [...(r.actions ?? [])].sort((a, b) => Number(b.do === "open") - Number(a.do === "open")) }));
  return { screen: "list", placeholder: "Find a habit", items, empty: { title: "No habits yet", text: "Use Add habit to start one." } };
}

/** In the person's own order, so a row stays where it is when it is ticked and the list is asked for again. */
export function tickScreen(habits: readonly HabitView[], today: string): LauncherAnswer {
  const rows = (list: HabitView[]) => list.map((h) => rowFor(h, today));
  const due = habits.filter((h) => h.today.due), rest = habits.filter((h) => !h.today.due);
  return {
    screen: "list", placeholder: "Find a habit",
    sections: [...(due.length ? [{ title: "Today", items: rows(due) }] : []), ...(rest.length ? [{ title: "Not today", items: rows(rest) }] : [])],
    empty: { title: "No habits yet", text: "Use Add habit to start one." },
  };
}
