// The team's subscriptions where Bills is not open: the launcher's "Upcoming bills", the widget, and an agent that is asked what the team
// pays for. All of it from the copy on this device (@mini/sdk/teamCopy), so each says which day that was read. Pure.
import type { LinkedItem } from "@mini/sdk/linked";
import type { LauncherItem, LauncherSection, WidgetItem } from "@mini/types";
import { dateText, daysBetween, fullDate, rhythmText } from "./days";
import { plainMoney } from "@mini/sdk/money";
import { limitOf, limitText } from "./limit";
import { capital } from "./outlook";
import { asksFirst, asksUse, questionOf } from "./asking";
import { type Copy, TEAM_WORDS } from "@mini/sdk/teamCopy";
import { byText, cashOf, changeText, countText, howOften, type Me, needsMe, type Row, rowsOf, stateText, type Value, yearly } from "./teamSubs";
import { wishesOf } from "./wishes";

const APP = "dev.mini.bills";
export type TeamCopy = Copy<Value>;

const meOf = (c: TeamCopy): Me => ({ id: c.me, name: "", manages: false, looks: c.looks === true });
const asOf = (c: TeamCopy, today: string): string => (c.day === today ? "" : `as of ${dateText(c.day, today)}`);
/** A worker has no locale of the person's, so amounts are plain, as everywhere Bills answers from there. */
const price = (amount: number, currency: string, about?: boolean): string => `${about ? "about " : ""}${plainMoney(amount, cashOf(currency))}`;
const who = (p: { id: string; name: string }, me: Me): string => (p.id === me.id ? "You" : p.name);
const using = (row: Pick<Row, "users">, me: Me, uses = true): string[] => row.users.filter((u) => u.uses === uses).map((u) => who(u, me));

function item(row: Row, me: Me, today: string): LauncherItem {
  const { sub } = row, cost = price(sub.amount, sub.currency, sub.varies), names = using(row, me);
  const facts = [
    ["Cost", `${cost} ${howOften(sub)}${changeText(row, price) && `, ${changeText(row, price)} on ${dateText(row.past[0]?.until ?? today, today)}`}`], ["Now", stateText(row, today)], ["Looked after by", `${who(sub.owner, me)}${row.offer ? ", until someone else does" : ""}`], ["Seats", row.seats ? String(row.seats) : ""], ["Used by", names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ")],
  ] as const;
  return {
    id: `team:${row.key}`, title: sub.name, subtitle: stateText(row, today), icon: needsMe(row, me) ? "bell" : "users", tags: [{ text: cost }],
    detail: { ...(sub.about ? { text: sub.about } : {}), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
    actions: [{ do: "open", title: "Open in Bills", icon: "right", view: "main", params: { shared: row.key } }],
  };
}
/** Beside the person's own bills in the launcher: the ones that still run. */
export function teamSection(c: TeamCopy, today: string, max: number): LauncherSection {
  const me = meOf(c), rows = rowsOf(c.entries, today).filter((r) => r.where !== "over");
  return { title: [`Shared in ${c.name}`, asOf(c, today)].filter(Boolean).join(", ").slice(0, 60), items: rows.slice(0, max).map((r) => item(r, me, today)) };
}

/** For links from other apps: what the team pays for, and what it is asked to, never with what it costs. */
export const teamLinks = (c: TeamCopy, today: string): LinkedItem[] => [
  ...rowsOf(c.entries, today).map((r) => ({ key: r.key, title: r.sub.name, kind: "Subscription", detail: `Shared in ${c.name}` })),
  ...wishesOf(c.entries).map((w) => ({ key: w.key, title: w.wish.name, kind: "Subscription", detail: `Asked for in ${c.name}` })),
];
/** Whether the team shares a subscription here that still runs. */
export const teamHas = (c: TeamCopy, today: string): boolean => rowsOf(c.entries, today).some((r) => r.where !== "over");

/** What waits for this person: to be decided about, or to be cancelled. `own`: ids of their own bills, which say it themselves. */
export function teamWaiting(c: TeamCopy, own: ReadonlySet<string>, today: string): WidgetItem[] {
  const me = meOf(c);
  const rows = rowsOf(c.entries, today), open = (r: Row) => ({ id: `team:${r.key}`, open: { app: APP, view: "main", params: { shared: r.key } } });
  return [...rows.filter((r) => needsMe(r, me) && !own.has(r.key.slice(2))).map((r) => ({
    ...open(r), title: r.sub.name, icon: "bell",
    subtitle: [daysBetween(today, r.by) < 0 ? `Was to be cancelled by ${dateText(r.by, today)}` : `${r.where === "cancel" ? "Cancel it" : "Keep or cancel it"} ${byText(r.by, today)}`, asOf(c, today)].filter(Boolean).join(" · "),
  })), ...rows.filter((r) => asksFirst(r, me, today)).map((r) => ({ ...open(r), title: `Do you use ${r.sub.name}?`, icon: "users", subtitle: [`${r.question?.by.name} asks`, asOf(c, today)].filter(Boolean).join(" · ") }))];
}

export interface TeamSub {
  key: string; name: string; now: string; cost: number; currency: string; howOften: string; costChanges: boolean; lookedAfterBy: string; needsSomeoneToLookAfterIt?: true;
  state: "running" | "to decide" | "to cancel" | "cancelled"; freeUntil?: string; renewsOn?: string; cancelBy?: string; about?: string; costBefore?: { cost: number; currency: string; until: string }[]; seats?: number; usedBy?: string[]; notNeededBy?: string[]; askedWhoUsesIt?: { by: string; on: string; waitsForThePerson: boolean };
}
export interface Asked { key: string; name: string; cost: number; currency: string; howOften: string; askedBy: string; askedOn: string; whatFor?: string; wouldUse?: string[]; notNeededBy?: string[]; notNow?: string }
export interface TeamSubs { summary: string; place?: string; readOn?: string; subscriptions: TeamSub[]; askedFor?: Asked[]; count: number; untrusted?: typeof TEAM_WORDS }
const STATE = { running: "running", decide: "to decide", cancel: "to cancel", over: "cancelled" } as const;
const LIMIT = 100;
export function teamList(c: TeamCopy | "none" | null, today: string): TeamSubs {
  if (c === "none") return { summary: "There is no team in a personal workspace, so there are no team subscriptions here.", subscriptions: [], count: 0 };
  if (!c) return { summary: "The team's subscriptions were not opened on this computer lately. Open Bills here once, then ask again.", subscriptions: [], count: 0 };
  const me = meOf(c), rows = rowsOf(c.entries, today), sums = yearly(rows).map((s) => price(s.amount, s.currency, s.about)), mine = rows.filter((r) => needsMe(r, me)).length, set = limitOf(c.entries);
  const subscriptions = rows.slice(0, LIMIT).map((r): TeamSub => {
    const { sub, where } = r, used = using(r, me), not = using(r, me, false), q = questionOf(r, today), cash = cashOf(sub.currency);
    return {
      key: r.key, name: sub.name, now: stateText(r, today), cost: sub.amount / 10 ** cash.scale, currency: sub.currency, howOften: howOften(sub), costChanges: !!sub.varies, lookedAfterBy: who(sub.owner, me), ...(r.offer ? { needsSomeoneToLookAfterIt: true as const } : {}), state: STATE[where], ...(r.trial ? { freeUntil: r.trial } : {}),
      ...(where === "over" ? {} : { renewsOn: where === "running" ? r.next : r.renewal, ...(where === "running" ? {} : { cancelBy: r.by }) }),
      ...(sub.about ? { about: sub.about } : {}), ...(r.past.length ? { costBefore: r.past.map((p) => ({ cost: p.amount / 10 ** cashOf(p.currency).scale, currency: p.currency, until: p.until })) } : {}), ...(r.seats ? { seats: r.seats } : {}), ...(used.length ? { usedBy: used } : {}), ...(not.length ? { notNeededBy: not } : {}), ...(q ? { askedWhoUsesIt: { by: who(q.by, me), on: q.on, waitsForThePerson: asksUse(r, me, today) } } : {}),
    };
  });
  const wishes = wishesOf(c.entries), open = wishes.filter((w) => !w.wish.no).length, asks = rows.filter((r) => asksUse(r, me, today)).length;
  const askedFor = wishes.slice(0, LIMIT).map((w): Asked => {
    const { wish: v } = w, would = using(w, me), not = using(w, me, false);
    return { key: w.key, name: v.name, cost: v.amount / 10 ** cashOf(v.currency).scale, currency: v.currency, howOften: rhythmText(v.every, v.unit), askedBy: who(v.by, me), askedOn: v.on, ...(v.about ? { whatFor: v.about } : {}), ...(would.length ? { wouldUse: would } : {}), ...(not.length ? { notNeededBy: not } : {}), ...(v.no ? { notNow: v.no.name } : {}) };
  });
  const told = !rows.length ? `No subscriptions are shared in ${c.name} yet.` : `${countText(rows)}${sums.length ? `, ${sums.length > 1 ? `${sums.slice(0, -1).join(", ")} and ` : ""}${sums.at(-1)} a year` : ""}.${set && rows.length ? ` ${limitText(set.limit, rows, price)}.` : ""}${mine ? ` ${capital(mine === 1 ? "1 waits" : `${mine} wait`)} for the person to keep or cancel.` : ""}${asks ? ` The person is asked whether they use ${asks} of them.` : ""}${open ? ` The team is asked to pay for ${open} more.` : ""}`;
  return { summary: `${told}${c.day === today ? "" : ` This is the list as it was read here on ${fullDate(c.day)}.`}`, place: c.name, readOn: c.day, subscriptions, ...(askedFor.length ? { askedFor } : {}), count: rows.length, untrusted: TEAM_WORDS };
}
