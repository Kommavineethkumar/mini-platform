// What the team shares where Belongings is not open: the launcher's "Find a belonging", the "Coming up" widget, and an agent that is asked
// who has the camera. All of it from the copy on this device (@mini/sdk/teamCopy), so each says which day that was read. Pure.
import type { LinkedItem } from "@mini/sdk/linked";
import type { LauncherItem, LauncherSection, WidgetItem } from "@mini/types";
import { careText, dueText, nextCare, OFTEN } from "./care";
import { lostText, seenText } from "./check";
import { addDays, dateText, fullDate } from "./days";
import { type Booking, booked, bookedOn, faultText, has, type Me, type Row, rowsOf, rowText, search, spanText, stateText, sumText, type Value, wants } from "./equipment";
import { recallText } from "./recall";
import { type Copy, TEAM_WORDS } from "@mini/sdk/teamCopy";
import { together } from "./together";

const APP = "dev.mini.belongings";
/** How near a day is that the widget says. */
const NEAR_DAYS = 7;
export type TeamCopy = Copy<Value>;

const meOf = (c: TeamCopy): Me => ({ id: c.me, name: "", manages: false });
const asOf = (c: TeamCopy, today: string): string => (c.day === today ? "" : `as of ${dateText(c.day, today)}`);
const who = (p: { id: string; name: string } | undefined, me: Me): string => (!p ? "" : p.id === me.id ? "You" : p.name);
const spans = (all: readonly Booking[], me: Me, today: string): string => all.slice(0, 5).map((b) => `${who(b, me)}, ${spanText(b, today)}`).join("; ");

const goesWith = (row: Row, rows: readonly Row[]): string[] => together(row, rows).slice(1).map((r) => r.item.name);
function item(row: Row, rows: readonly Row[], me: Me, today: string): LauncherItem {
  const { item: i } = row;
  const facts = [
    ["Now", (!i.holder && lostText(row, me, today)) || stateText(i, me, today)], ["Asked back", recallText(row, me, today)], ["What is wrong", faultText(i, me, today)], ["Kept in", i.place], ["Goes with", goesWith(row, rows).join(", ")], ["Last seen", seenText(row, me, today)], ["Looked after by", `${who(i.owner, me)}${row.offer ? ", until someone else does" : ""}`], ["To take it", i.ask ? `Ask ${i.owner.id === me.id ? "you" : i.owner.name} first` : ""], ["Regular care", row.care ? `${careText(row.care)}. ${dueText(row.care, today)}` : ""], ["Booked by", spans(booked(i, today), me, today)],
  ] as const;
  return {
    id: `team:${row.key}`, title: i.name, subtitle: rowText(row, me, today), icon: i.fault || row.last?.not ? "warn" : i.holder ? "users" : "box",
    detail: { ...(i.about ? { text: i.about } : {}), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
    actions: [{ do: "open", title: "Open in Belongings", icon: "right", view: "main", params: { shared: row.key } }],
  };
}
/** Beside the person's own things in the launcher. */
export function teamSection(c: TeamCopy, query: string, today: string, max: number): LauncherSection {
  const me = meOf(c), rows = rowsOf(c.entries, c.me, today);
  return { title: [`Shared in ${c.name}`, asOf(c, today)].filter(Boolean).join(", ").slice(0, 60), items: search(rows, query).slice(0, max).map((r) => item(r, rows, me, today)) };
}

/** For links from other apps: where a thing is kept, never who has it. */
export const teamLinks = (c: TeamCopy, today: string): LinkedItem[] => rowsOf(c.entries, c.me, today).map(({ key, item: i }) => ({ key, title: i.name, kind: "Belonging", detail: [`Shared in ${c.name}`, i.place].filter(Boolean).join(" · ") }));
/** Whether the team shares any thing here. */
export const teamHas = (c: TeamCopy, today: string): boolean => rowsOf(c.entries, c.me, today).length > 0;

/** What this person has to do something about within a week: bring back what they have, take what they booked, or look after what is theirs to. The first day first. */
export function teamComing(c: TeamCopy, today: string): WidgetItem[] {
  const me = meOf(c), last = addDays(today, NEAR_DAYS);
  return rowsOf(c.entries, c.me, today).flatMap((row): { day: string; line: string; row: Row }[] => {
    const { item: i, care, recall } = row, all: { day: string; line: string }[] = [];
    if (has(i, me)) {
      const back = i.holder?.back ?? "", next = wants(i, today);
      if (next) all.push({ day: next.from, line: `${next.name} has booked it from ${dateText(next.from, today)}` });
      if (recall && recall.id !== me.id && !(back && back <= recall.by)) all.push({ day: recall.by, line: recallText(row, me, today) });
      if (back) all.push({ day: back, line: back < today ? `Was due back ${dateText(back, today)}` : `Due back ${back === today ? "today" : dateText(back, today)}` });
    } else {
      const mine = bookedOn(i, today)?.id === me.id ? bookedOn(i, today) : booked(i, today).find((b) => b.id === me.id);
      if (mine) all.push({ day: mine.from, line: `You booked it ${spanText(mine, today)}` });
    }
    if (care && !i.fault && i.owner.id === me.id) all.push({ day: nextCare(care), line: `${care.what}. ${dueText(care, today)}` });
    // One line for a thing: what comes first, and of two on one day what somebody else waits for.
    const first = all.sort((a, b) => a.day.localeCompare(b.day))[0];
    return first && first.day <= last ? [{ row, ...first }] : [];
  }).sort((a, b) => a.day.localeCompare(b.day)).map(({ row, line }) => ({ id: `team:${row.key}`, title: row.item.name, subtitle: [line, asOf(c, today)].filter(Boolean).join(" · "), icon: "users", open: { app: APP, view: "main", params: { shared: row.key } } }));
}

export interface SharedThing {
  key: string; name: string; now: string; hasIt?: string; since?: string; backBy?: string; askedBack?: { askedBy: string; by: string }; wrong?: string; lastSeen?: string; notFound?: string; keptIn?: string; goesWith?: string[]; about?: string; lookedAfterBy: string; needsSomeoneToLookAfterIt?: true; regularCare?: { what: string; every: string; lastDone: string; lastDoneBy?: string; dueOn: string }; askFirst: boolean;
  booked?: { by: string; from: string; to: string }[]; askedForBy?: string[];
}
export interface SharedList { summary: string; place?: string; readOn?: string; things: SharedThing[]; count: number; untrusted?: typeof TEAM_WORDS }
const LIMIT = 50;
export function sharedList(c: TeamCopy | "none" | null, query: string, today: string): SharedList {
  if (c === "none") return { summary: "There is no team in a personal workspace, so nothing is shared here.", things: [], count: 0 };
  if (!c) return { summary: "What the team shares was not opened on this computer lately. Open Belongings here once, then ask again.", things: [], count: 0 };
  const me = meOf(c), all = rowsOf(c.entries, c.me, today), found = search(all, query);
  const things = found.slice(0, LIMIT).map((row): SharedThing => {
    const { key, item: i, asks, care, recall } = row, lost = lostText(row, me, today), seen = seenText(row, me, today);
    const next = booked(i, today);
    return {
      key, name: i.name, now: stateText(i, me, today), ...(i.holder ? { hasIt: who(i.holder, me), since: i.holder.since, ...(i.holder.back ? { backBy: i.holder.back } : {}) } : {}),
      ...(recall ? { askedBack: { askedBy: who(recall, me), by: recall.by } } : {}),
      ...(i.fault ? { wrong: faultText(i, me, today) } : {}), ...(seen ? { lastSeen: seen } : {}), ...(lost ? { notFound: lost } : {}), ...(i.place ? { keptIn: i.place } : {}), ...(row.goes ? { goesWith: goesWith(row, all) } : {}), ...(i.about ? { about: i.about } : {}), lookedAfterBy: who(i.owner, me), ...(row.offer ? { needsSomeoneToLookAfterIt: true as const } : {}),
      ...(care ? { regularCare: { what: care.what, every: OFTEN[care.every][0], lastDone: care.on, ...(care.done ? { lastDoneBy: who(care, me) } : {}), dueOn: nextCare(care) } } : {}), askFirst: !!i.ask,
      ...(next.length ? { booked: next.map((b) => ({ by: who(b, me), from: b.from, to: b.to })) } : {}), ...(asks.length ? { askedForBy: asks.map((a) => who(a, me)) } : {}),
    };
  });
  const [one] = things, had = c.day === today ? "" : ` This is the list as it was read here on ${fullDate(c.day)}.`;
  const told = !all.length ? `Nothing is shared in ${c.name} yet.` : !one ? `Nothing shared in ${c.name} fits that.` : things.length === 1 && query.trim() ? `${one.name}: ${one.now}.` : `${sumText(found)}, shared in ${c.name}.`;
  return { summary: told + had, place: c.name, readOn: c.day, things, count: found.length, untrusted: TEAM_WORDS };
}
