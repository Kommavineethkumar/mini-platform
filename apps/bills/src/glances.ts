// What other parts of Mini show of the bills: the "Upcoming bills" widget and the launcher's screen. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, LauncherSection, WidgetData, WidgetItem } from "@mini/types";
import { daysBetween } from "./days";
import { type BillOut, billsWord, capital, groups, type Overview, rowAmount, type Say, toComeText } from "./outlook";
import { type TeamCopy, teamHas, teamSection, teamWaiting } from "./teamGlance";

const APP = "dev.mini.bills";
const WIDGET_ROWS = 10;
/** At most this many of the team's stand above the person's own. */
const TEAM_ROWS = 3;
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 200, TEAM_SCREEN_ROWS = 100;

/** How late something is, in the words every widget uses (developer/widgets.md): "Overdue 3 days", "Overdue 2 weeks". */
const overdue = (days: number): string => { const [n, one] = days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30), "month"]; return `Overdue ${n} ${one}${n === 1 ? "" : "s"}`; };

/** `team`: the list of the team in front, when there is one. `payday`: what is due before it, once the person said when they are paid. */
export function upcomingWidget(o: Overview, say: Say, team?: TeamCopy | null, payday?: string): WidgetData {
  const waits = team ? teamWaiting(team, new Set(o.bills.map((b) => b.id)), o.today).slice(0, TEAM_ROWS) : [];
  const rows = groups(o.bills).flatMap((g) => g.bills), pay = rows.filter((b) => b.group === "to-pay").length, week = pay + rows.filter((b) => b.group === "soon").length;
  // No amount and no name here: it may stand in the menu bar or on a locked screen.
  const glance = { text: pay ? `${pay} to pay` : week ? `${billsWord(week)} this week` : waits.length ? `${waits.length} waiting for you` : "No bills this week", icon: "cal" };
  if (!rows.length && !waits.length) return { kind: "empty", title: "Bills", empty: { text: o.bills.length ? "No bills are running now." : team && teamHas(team, o.today) ? "None of the team's subscriptions wait for you." : "No bills yet. Open Bills to add the first one." }, glance };
  const room = WIDGET_ROWS - waits.length, more = rows.length - room, count = rows.length + waits.length;
  return {
    kind: "list", title: "Bills", unit: count === 1 ? "bill" : "bills", glance,
    items: [...waits, ...rows.slice(0, room).map((b) => ({
      id: b.id, title: b.name, subtitle: `${b.next && b.next < o.today && b.waiting === 1 ? overdue(daysBetween(b.next, o.today)) : capital(b.when)} · ${say(rowAmount(b), b.estimated)}`, icon: b.group === "to-pay" ? "bell" : "cal",
      open: { app: APP, view: "main", params: { bill: b.id } },
      ...(b.group === "to-pay" && b.next ? { action: paidButton(b.id, b.next, b.waiting) } : {}),
    }))],
    footer: { text: payday && rows.length ? payday : toComeText(o, say), open: { app: APP, view: "main" } }, ...(more > 0 ? { value: count } : {}),
  };
}

/** Marks one payment, by its day: the oldest when several wait. So Undo takes back exactly what the press marked. */
function paidButton(id: string, date: string, waiting: number): NonNullable<WidgetItem["action"]> {
  const oldest = waiting > 1;
  return { id: "bills.paid.v1", label: oldest ? "Mark the oldest as paid" : "Mark as paid", icon: "check", input: { id, date }, done: oldest ? "Marked the oldest one as paid" : "Marked as paid", undo: { id: "bills.paid.v1", input: { id, date, paid: false } } };
}

function item(b: BillOut, say: Say): LauncherItem {
  const open: LauncherAction = { do: "open", title: "Open in Bills", icon: "right", view: "main", params: { bill: b.id } };
  const paid: LauncherAction = { do: "run", title: "Mark as paid", icon: "check", action: "bills.paid.v1", input: { id: b.id }, after: "refresh" };
  const facts = [
    ["Amount", say(rowAmount(b), b.estimated)], ["When", capital(b.when)], ["How often", capital(b.howOften)], ["In a year", b.howOften === "once" ? "" : say(b.perYear, b.changesEachTime)], ["Kind", b.kind], ["Paid with", b.paidWith ?? ""],
  ] as const;
  return {
    id: b.id, title: b.name, subtitle: `${capital(b.when)} · ${b.howOften}`, icon: b.group === "to-pay" ? "bell" : "cal", tags: [{ text: say(rowAmount(b), b.estimated) }],
    detail: { ...(b.note ? { text: b.note } : {}), facts: facts.filter(([, v]) => v).map(([label, value]) => ({ label, value })) },
    actions: b.group === "to-pay" ? [paid, open] : b.payMyself ? [open, paid] : [open],
  };
}

/** For the launcher's search: Return opens the bill, since a name typed in passing should pay nothing. */
export function findScreen(o: Overview, say: Say): LauncherAnswer {
  const items = o.bills.slice(0, SCREEN_ROWS).map((b) => item(b, say)).map((i) => ({ ...i, actions: [...(i.actions ?? [])].sort((a, b) => Number(b.do === "open") - Number(a.do === "open")) }));
  return { screen: "list", placeholder: "Find a bill", items, empty: { title: "No bills yet", text: "Add one with “Add a bill”, or open Bills." } };
}

export function upcomingScreen(o: Overview, say: Say, team?: TeamCopy | null): LauncherAnswer {
  const shared = team ? teamSection(team, o.today, TEAM_SCREEN_ROWS) : null;
  let room = SCREEN_ROWS - (shared?.items.length ?? 0);
  const sections: LauncherSection[] = groups(o.bills).map((g) => { const items = g.bills.slice(0, room).map((b) => item(b, say)); room -= items.length; return { title: g.title, items }; }).filter((s) => s.items.length);
  if (shared?.items.length) sections.push(shared);
  return { screen: "list", placeholder: "Search bills", sections, empty: { title: "No bills yet", text: "Add one with “Add a bill”, or open Bills." } };
}
