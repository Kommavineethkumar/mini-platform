// What other parts of Mini show of the chores: the "Due" widget and the launcher's "Mark a chore done". Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { compareRows, summaryText, type ChoreRow } from "./core";
import { addDays } from "./days";

const APP = "dev.mini.chores";
const WIDGET_ROWS = 12;
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 200;

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "due 3 days ago" in the words every widget uses for what is late (developer/widgets.md): "Overdue 3 days". */
const lateOr = (when: string): string => (when === "due yesterday" ? "Overdue 1 day" : capital(when.replace(/^due (\d.*) ago$/, "overdue $1")));

export function dueWidget(rows: readonly ChoreRow[], today: string): WidgetData {
  const now = rows.filter((r) => r.status === "due" || r.status === "soon").sort(compareRows);
  const due = now.filter((r) => r.status === "due").length;
  const glance = { text: due ? `${due} due` : "Nothing due", icon: "check" };
  if (!now.length) {
    const text = rows.length ? summaryText(rows, today) : "No chores yet. Open Chores to add the first one.";
    return { kind: "empty", title: "Chores", empty: { text }, glance };
  }
  // A card draws how many rows there are, large, with `subtitle` after it: "3" and "due or soon".
  const subtitle = due === now.length ? "due" : due ? "due or soon" : "due soon";
  const more = now.length - WIDGET_ROWS;
  return {
    kind: "list", title: "Chores", subtitle, glance,
    items: now.slice(0, WIDGET_ROWS).map((r) => ({
      id: r.id, title: r.name, subtitle: lateOr(r.when), icon: r.status === "due" ? "bell" : "clock",
      open: { app: APP, view: "main", params: { chore: r.id } },
      // The day is written out, so a card drawn before midnight marks the day it shows, and Undo takes that day back.
      action: { id: "chores.done.v1", label: "Mark done", icon: "check", input: { id: r.id, date: today }, done: "Marked done", undo: { id: "chores.entry.remove.v1", input: { id: r.id, date: today } } },
      // "Not now": from today, or from its own day when that is still ahead. Its rhythm stays, and the answer says how to bring it back.
      more: [
        { id: "chores.putoff.v1", label: "Put off a day", icon: "clock", input: { id: r.id, to: addDays(r.due && r.due > today ? r.due : today, 1) }, done: "Put off a day" },
        { id: "chores.putoff.v1", label: "Put off a week", icon: "clock", input: { id: r.id, by: "week" }, done: "Put off a week" },
      ],
    })),
    ...(more > 0 ? { footer: { text: `${more} more`, open: { app: APP, view: "main" } } } : {}),
  };
}

function item(r: ChoreRow): LauncherItem {
  const open: LauncherAction = { do: "open", title: "Open in Chores", icon: "right", view: "main", params: { chore: r.id } };
  const done: LauncherAction = { do: "run", title: "Mark done today", icon: "check", action: "chores.done.v1", input: { id: r.id }, after: "refresh" };
  const facts = [["How often", capital(r.rhythm)], ["Last done", r.lastDone ? capital((r.last ?? "").replace("last done ", "")) : "Not done yet"], ["Really done", r.usually ? capital(r.usually) : ""], ["Months", r.season ?? ""], ["Place", r.place ?? ""]] as const;
  return {
    id: r.id, title: r.name, subtitle: `${capital(r.when)} · ${r.rhythm}`, icon: r.status === "due" ? "bell" : r.doneToday ? "check" : "clock",
    ...(r.place ? { tags: [{ text: r.place }] } : {}),
    detail: { ...(r.notes ? { text: r.notes } : {}), facts: facts.filter(([, v]) => v).map(([label, value]) => ({ label, value })) },
    actions: [
      ...(r.doneToday ? [open] : [done, open]),
      { do: "run", title: "Put off a week", icon: "clock", action: "chores.putoff.v1", input: { id: r.id, by: "week" }, after: "refresh" },
    ],
  };
}

export function doneScreen(rows: readonly ChoreRow[]): LauncherAnswer {
  const shown = rows.filter((r) => r.status !== "paused").sort(compareRows).slice(0, SCREEN_ROWS);
  const sections = (["due", "soon", "later"] as const).map((s) => ({ title: capital(s), items: shown.filter((r) => r.status === s).map(item) })).filter((s) => s.items.length);
  return { screen: "list", placeholder: "Which chore is done?", sections, empty: { title: "No chores yet", text: "Add one with “Add a chore”, or open Chores and pick from its ideas." } };
}
