// Habits outside its own window: the "today" widget and "Tick a habit" in the launcher. Data only: Mini draws both. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetItem } from "@mini/types";
import type { HabitView, Tally } from "./core";

const APP = "dev.mini.habits";
const isOver = (h: Pick<HabitView, "today">): boolean => h.today.state === "done" || h.today.state === "skipped";
const amountText = (h: HabitView): string => (h.amount > 1 ? `${h.today.amount} of ${h.amount}${h.unit ? ` ${h.unit}` : ""}` : "");

/** The habits due today: those still open first, so a small card shows what is left. `today` is written out, so a card drawn before midnight ticks the day it shows. */
export function todayWidget(due: readonly HabitView[], t: Tally, today: string, any: boolean): WidgetData {
  const title = "Habits today";
  if (!any) return { kind: "empty", title, empty: { text: "No habits yet. Open Habits to add your first one." } };
  if (!due.length) return { kind: "empty", title, glance: { text: "Nothing due", icon: "check" }, empty: { text: "Nothing is due today." } };
  const items = [...due.filter((h) => !isOver(h)), ...due.filter(isOver)].map((h): WidgetItem => {
    const done = h.today.state === "done", skipped = h.today.state === "skipped";
    const sub = amountText(h) || (h.every === "week" ? `${h.week.done} of ${h.week.of} this week` : "");
    return {
      id: h.id, title: h.name, ...(sub && !skipped ? { subtitle: sub } : {}), ...(done ? { badge: "Done", tint: "ok" as const } : skipped ? { badge: "Skipped" } : {}),
      open: { app: APP, view: "main", params: { habit: h.id } },
      ...(isOver(h) ? {} : { action: { id: "habits.tick.v1", input: { id: h.id, date: today }, label: h.amount > 1 ? "Add one" : "Tick" } }),
    };
  });
  // A card draws how many rows there are, large, with `subtitle` after it: "4" and "habits, 2 done".
  const word = items.length === 1 ? "habit" : "habits";
  return { kind: "list", title, subtitle: t.done ? `${word}, ${t.done} done` : t.total ? `${word} to do` : `${word}, skipped`, items, glance: { text: t.total ? `${t.done} of ${t.total}` : "Skipped", icon: "check", ...(t.total && t.done === t.total ? { tint: "ok" as const } : {}) } };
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
      ...(state === "done" || !h.today.due ? [] : [{ do: "run", title: state === "skipped" ? "Do not skip today" : "Skip today", icon: "right", action: "habits.skip.v1", input: { id: h.id, date: today, ...(state === "skipped" ? { skip: false } : {}) }, after: "refresh" } satisfies LauncherAction]),
      { do: "open", title: "Open in Habits", icon: "window", view: "main", params: { habit: h.id } },
    ],
  };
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
