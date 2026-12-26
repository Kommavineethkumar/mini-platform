// What other parts of Mini show of the person's things: the "Coming up" widget and the launcher's "Find a belonging". Data only: Mini
// draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetItem } from "@mini/types";
import { dateText, daysBetween, fullDate } from "./days";
import { plainMoney, toKept } from "./money";
import { coming, countsOf, type Coming, search, type ThingRow } from "./rows";
import { type TeamCopy, teamComing, teamHas, teamSection } from "./teamGlance";
import { compareNames } from "./thing";

const APP = "dev.mini.belongings";
const WIDGET_ROWS = 12;
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 100;

const KIND_ICON: Record<Coming["kind"], string> = { return: "history", warranty: "shield", back: "users" };

/** How late something is, in the words every widget uses (developer/widgets.md): "Overdue 3 days", "Overdue 2 weeks". */
const overdue = (days: number): string => { const [n, one] = days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30), "month"]; return `Overdue ${n} ${one}${n === 1 ? "" : "s"}`; };

/** `have`: how many things there are in all, so an empty list can say what to do. `team`: what the team in front shares, when there is one. */
export function comingWidget(rows: readonly ThingRow[], have: number, today: string, team?: TeamCopy | null): WidgetData {
  const soon = coming(rows, today), shared = team ? teamComing(team, today) : [], told = new Set(soon.filter((c) => c.kind === "back").map((c) => c.id));
  const lent = rows.filter((r) => r.lent && !r.gone && !told.has(r.id)).sort(compareNames);
  const open = (id: string) => ({ app: APP, view: "main", params: { thing: id } });
  const loans = new Map(rows.flatMap((r) => (r.lent ? [[r.id, r.lent] as const] : [])));
  // Undo lends it out again as it was. Who has it stays inside the button: nothing that is said names them.
  const back = (id: string) => {
    const loan = loans.get(id);
    return loan ? { action: { id: "belongings.returned.v1", label: "It's back", icon: "check", input: { id, loan: { to: loan.to, since: loan.since } }, done: "Marked as back", undo: { id: "belongings.lend.v1", input: { id, to: loan.to, since: loan.since, ...(loan.back ? { back: loan.back } : {}) } } } } : {};
  };
  const late = (c: Coming) => { const loan = c.kind === "back" && c.date < today ? loans.get(c.id) : undefined; return loan && `${overdue(daysBetween(c.date, today))} · ${loan.to} has it`; };
  const items: WidgetItem[] = [
    ...soon.map((c) => ({ id: `${c.kind}:${c.id}`, title: c.name, subtitle: late(c) ?? c.text, icon: KIND_ICON[c.kind], open: open(c.id), ...(c.kind === "back" ? back(c.id) : {}) })),
    ...shared,
    ...lent.flatMap((r) => (r.lent ? [{ id: `lent:${r.id}`, title: r.name, subtitle: `Lent to ${r.lent.to} since ${dateText(r.lent.since, today)}`, icon: "users", open: open(r.id), ...back(r.id) }] : [])),
  ];
  const out = countsOf(rows).lent, near = soon.length + shared.length;
  const glance = { icon: "box", text: near ? `${near} coming up` : out ? `${out} lent out` : "Nothing coming up" };
  if (!items.length) return { kind: "empty", title: "Belongings", glance, empty: { text: have ? "Nothing to return, no warranty ending soon and nothing lent out." : team && teamHas(team, today) ? "Nothing the team shares waits for you." : "Nothing written down yet. Open Belongings to add the first thing." } };
  const more = items.length - WIDGET_ROWS;
  return {
    kind: "list", title: "Belongings", value: near || out, subtitle: near ? "coming up" : "lent out", glance,
    items: items.slice(0, WIDGET_ROWS), ...(more > 0 ? { footer: { text: `${more} more`, open: { app: APP, view: "main" } } } : {}),
  };
}

const untilFact = (day: string | undefined, today: string): string => (!day ? "" : day >= today ? `Until ${fullDate(day)}` : `Ended ${fullDate(day)}`);

function item(r: ThingRow, today: string, currency: string): LauncherItem {
  const facts = [
    ["Place", r.place], ["Lent to", r.lent && `${r.lent.to}, since ${fullDate(r.lent.since)}`], ["Warranty", untilFact(r.warrantyUntil, today)],
    ["Return by", r.canReturn && r.returnUntil ? fullDate(r.returnUntil) : ""], ["Serial number", r.serial], ["Maker and model", [r.maker, r.model].filter(Boolean).join(" ")],
    ["Bought", [r.bought && fullDate(r.bought), r.from].filter(Boolean).join(", ")], ["Price", r.price ? plainMoney(toKept(r.price), currency) : ""],
  ] as const;
  const actions: LauncherAction[] = [
    { do: "open", title: "Open in Belongings", icon: "right", view: "main", params: { thing: r.id } },
    ...(r.serial ? [{ do: "copy" as const, title: "Copy serial number", icon: "copy", text: r.serial }] : []),
    ...(r.lent ? [{ do: "run" as const, title: "It's back", icon: "check", action: "belongings.returned.v1", input: { id: r.id }, after: "refresh" as const }] : []),
  ];
  return {
    id: r.id, title: r.name, icon: r.lent ? "users" : "box", ...(r.line ? { subtitle: r.line } : {}),
    detail: { ...(r.notes ? { text: r.notes } : {}), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) }, actions,
  };
}

export function findScreen(rows: readonly ThingRow[], query: string, today: string, currency: string, team?: TeamCopy | null): LauncherAnswer {
  const shared = team?.entries.length ? teamSection(team, query, today, SCREEN_ROWS) : null;
  const found = search(rows, { query }).sort((a, b) => Number(!!a.gone) - Number(!!b.gone) || compareNames(a, b));
  const mine = found.slice(0, SCREEN_ROWS).map((r) => item(r, today, currency));
  return {
    screen: "list", search: "app", placeholder: shared ? "Name, place, or who has it" : "Name, place, maker, serial number",
    ...(shared ? { sections: [{ title: "Yours", items: mine }, shared] } : { items: mine }),
    empty: rows.length || shared ? { title: "Nothing fits", text: "Try fewer words, or part of the name." } : { title: "Nothing written down yet", text: "Add the first thing with “Add a belonging”, or open Belongings." },
  };
}
