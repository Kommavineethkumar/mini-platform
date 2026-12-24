// What other parts of Mini show of the chores: the "Due" widget and the launcher's "Mark a chore done". Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { compareRows, putOffTo, summaryText, type ChoreRow } from "./core";
import { addDays, capital, weekdayDate } from "./days";
import { type TeamCopy, teamHas, teamSection, teamWaiting } from "./teamGlance";

const APP = "dev.mini.chores";
const WIDGET_ROWS = 12;
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 200;
/** At most this many shared ones stand above the person's own. */
const TEAM_ROWS = 4;

/** "due 3 days ago" in the words every widget uses for what is late (developer/widgets.md): "Overdue 3 days". */
const lateOr = (when: string): string => (when === "due yesterday" ? "Overdue 1 day" : capital(when.replace(/^due (\d.*) ago$/, "overdue $1")));

/** `team`: the shared chores of the team in front, when there is one. */
export function dueWidget(rows: readonly ChoreRow[], today: string, team?: TeamCopy | null): WidgetData {
  const turns = team ? teamWaiting(team, today) : [], waits = turns.slice(0, TEAM_ROWS);
  const now = rows.filter((r) => r.status === "due" || r.status === "soon").sort(compareRows);
  const due = now.filter((r) => r.status === "due").length + turns.length, all = now.length + turns.length;
  const glance = { text: due ? `${due} due` : "Nothing due", icon: "check" };
  if (!all) {
    const text = rows.length ? summaryText(rows, today) : team && teamHas(team, today) ? "None of the team's chores wait for you." : "No chores yet. Open Chores to add the first one.";
    return { kind: "empty", title: "Chores", empty: { text, icon: rows.length || team && teamHas(team, today) ? "check" : "list" }, glance };
  }
  // A card draws how many rows there are, large, with `subtitle` after it: "3" and "due or soon".
  const subtitle = due === all ? "due" : due ? "due or soon" : "due soon";
  // Both days are written out: a press after midnight, or a second one, does what the row says.
  const dayOn = (r: ChoreRow) => addDays(r.due && r.due > today ? r.due : today, 1);
  const room = WIDGET_ROWS - waits.length, more = all - waits.length - Math.min(room, now.length);
  return {
    kind: "list", title: "Chores", subtitle, glance,
    items: [...waits, ...now.slice(0, room).map((r) => ({
      id: r.id, title: r.name, subtitle: lateOr(r.when), icon: r.status === "due" ? "bell" : "clock",
      open: { app: APP, view: "main", params: { chore: r.id } },
      // The day is written out, so a card drawn before midnight marks the day it shows, and Undo takes that day back.
      action: { id: "chores.done.v1", label: "Mark done", icon: "check", input: { id: r.id, date: today }, done: "Marked done", undo: { id: "chores.entry.remove.v1", input: { id: r.id, date: today } } },
      // "Not now": from today, or from its own day when that is still ahead. Its rhythm stays, and the answer says how to bring it back.
      more: [
        { id: "chores.putoff.v1", label: "Put off a day", hint: weekdayDate(dayOn(r)), icon: "clock", input: { id: r.id, to: dayOn(r) }, done: "Put off a day" },
        { id: "chores.putoff.v1", label: "Put off a week", hint: weekdayDate(putOffTo(r, "week", today)), icon: "clock", input: { id: r.id, to: putOffTo(r, "week", today) }, done: "Put off a week" },
      ],
    }))],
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

/** For the launcher's search: Return opens the chore, since a name typed in passing should mark nothing done. */
export function findScreen(rows: readonly ChoreRow[], today: string, team?: TeamCopy | null): LauncherAnswer {
  const shared = team ? teamSection(team, today) : null;
  const items = [...rows].sort(compareRows).slice(0, SCREEN_ROWS - (shared?.items.length ?? 0)).map(item).map((i) => ({ ...i, actions: [...(i.actions ?? [])].sort((a, b) => Number(b.do === "open") - Number(a.do === "open")) }));
  return { screen: "list", placeholder: "Find a chore", sections: [...(items.length ? [{ title: "Your chores", items }] : []), ...(shared?.items.length ? [shared] : [])], empty: { title: "No chores yet", text: "Add one with “Add a chore”, or open Chores and pick from its ideas." } };
}

export function doneScreen(rows: readonly ChoreRow[], today: string, team?: TeamCopy | null): LauncherAnswer {
  const shared = team ? teamSection(team, today) : null;
  const shown = rows.filter((r) => r.status !== "paused").sort(compareRows).slice(0, SCREEN_ROWS - (shared?.items.length ?? 0));
  const sections = (["due", "soon", "later"] as const).map((s) => ({ title: capital(s), items: shown.filter((r) => r.status === s).map(item) })).filter((s) => s.items.length);
  return { screen: "list", placeholder: "Which chore is done?", sections: [...sections, ...(shared?.items.length ? [shared] : [])], empty: { title: "No chores yet", text: "Add one with “Add a chore”, or open Chores and pick from its ideas." } };
}
