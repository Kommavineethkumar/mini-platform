// Habits outside its own window: the "today" widget and "Tick a habit" in the launcher. Data only: Mini draws both. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetItem } from "@mini/types";
import type { HabitView, Tally } from "./core";

const APP = "dev.mini.habits";
const isOver = (h: Pick<HabitView, "today">): boolean => h.today.state === "done" || h.today.state === "skipped";
const amountText = (h: HabitView): string => (h.amount > 1 ? `${h.today.amount} of ${h.amount}${h.unit ? ` ${h.unit}` : ""}` : "");

/**
 * The habits due today as a ring ("2 of 4") over the rows, those still open first, so a small card shows what is left. One press
 * ticks a habit, or adds one to an amount, with Undo. `today` is written out, so a card drawn before midnight ticks the day it shows.
 */
export function todayWidget(due: readonly HabitView[], t: Tally, today: string, any: boolean): WidgetData {
  const title = "Habits today";
  if (!any) return { kind: "empty", title, empty: { text: "No habits yet. Type your first one here." }, add: { id: "habits.add.v1", label: "Add a habit", field: "name", placeholder: "Add a habit, like Read", done: "Habit added" } };
  if (!due.length) return { kind: "empty", title, glance: { text: "Nothing due", icon: "check" }, empty: { text: "Nothing is due today." } };
  const items = [...due.filter((h) => !isOver(h)), ...due.filter(isOver)].map((h): WidgetItem => {
    const done = h.today.state === "done", skipped = h.today.state === "skipped";
    const sub = amountText(h) || (h.every === "week" ? `${h.week.done} of ${h.week.of} this week` : h.run.count > 1 ? h.run.text : "");
    return {
      id: h.id, title: h.name, ...(sub && !skipped ? { subtitle: sub } : {}), ...(done ? { badge: "Done", tint: "ok" as const } : skipped ? { badge: "Skipped" } : {}),
      open: { app: APP, view: "main", params: { habit: h.id } },
      ...(isOver(h) ? {} : { action: tickButton(h, today) }), more: [otherButton(h, today)],
    };
  });
  const left = t.total - t.done;
  const rows = { title, items, glance: { text: t.total ? `${t.done} of ${t.total}` : "Skipped", icon: "check", ...(t.total && !left ? { tint: "ok" as const } : {}) } };
  // With everything skipped there is nothing to count, so there is no ring.
  if (!t.total) return { kind: "list", subtitle: `${items.length === 1 ? "habit" : "habits"}, skipped`, ...rows };
  return { kind: "progress", progress: { value: t.done, max: t.total, label: left ? `${left} left today` : "All done today" }, ...rows };
}

/** A habit that is just ticked has a tick box; one that counts an amount has "Add 1". No name in what is said: it may show anywhere. */
function tickButton(h: HabitView, today: string): NonNullable<WidgetItem["action"]> {
  const id = "habits.tick.v1", on = { id: h.id, date: today };
  return h.amount > 1
    ? { id, input: { ...on, add: 1 }, label: "Add 1", done: "One added", undo: { id, input: { ...on, add: -1 } } }
    : { id, input: { ...on, done: true }, label: "Mark done", icon: "check", done: "Marked done", undo: { id, input: { ...on, done: false } } };
}

/** The row's other thing: a day to leave out, or a way back from a tick or a skip that was a mistake. */
function otherButton(h: HabitView, today: string): NonNullable<WidgetItem["action"]> {
  const on = { id: h.id, date: today };
  const skip = (label: string, set: boolean, done: string) => ({ id: "habits.skip.v1", label, icon: set ? "right" : "undo", input: { ...on, skip: set }, done, undo: { id: "habits.skip.v1", input: { ...on, skip: !set } } });
  if (h.today.state === "skipped") return skip("Do not skip today", false, "Back for today");
  if (h.today.state !== "done") return skip("Skip today", true, "Skipped today");
  const id = "habits.tick.v1";
  return h.amount > 1
    ? { id, label: "Take one away", icon: "minus", input: { ...on, add: -1 }, done: "One taken away", undo: { id, input: { ...on, add: 1 } } }
    : { id, label: "Not done after all", icon: "undo", input: { ...on, done: false }, done: "Marked not done", undo: { id, input: { ...on, done: true } } };
}

function rowFor(h: HabitView, today: string): LauncherItem {
  const tick = (title: string, input: Record<string, unknown>, icon = "check"): LauncherAction => ({ do: "run", title, icon, action: "habits.tick.v1", input: { id: h.id, date: today, ...input }, after: "refresh" });
  const { state } = h.today, counts = h.amount > 1;
  const first = counts ? [tick("Add one", { add: 1 }, "plus"), ...(h.today.amount > 0 ? [tick("Take one away", { add: -1 }, "minus")] : [])] : state === "done" ? [tick("Untick", { done: false }, "minus")] : [tick("Tick", { done: true })];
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
  return { screen: "list", placeholder: "Find a habit", items, empty: { title: "No habits yet", text: "Use Add a habit to start one." } };
}

/** In the person's own order, so a row stays where it is when it is ticked and the list is asked for again. */
export function tickScreen(habits: readonly HabitView[], today: string): LauncherAnswer {
  const rows = (list: HabitView[]) => list.map((h) => rowFor(h, today));
  const due = habits.filter((h) => h.today.due), rest = habits.filter((h) => !h.today.due);
  return {
    screen: "list", placeholder: "Find a habit",
    sections: [...(due.length ? [{ title: "Today", items: rows(due) }] : []), ...(rest.length ? [{ title: "Not today", items: rows(rest) }] : [])],
    empty: { title: "No habits yet", text: "Use Add a habit to start one." },
  };
}
