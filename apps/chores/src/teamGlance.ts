// The shared chores where Chores is not open: the launcher's "Mark a chore done", the widget, and an agent that is asked whose turn it is.
// All of it from the copy on this device (@mini/sdk/teamCopy), so each says which day that was read. A worker can not write in the team's list,
// so a shared chore opens in Chores to be marked done. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { LinkedItem } from "@mini/sdk/linked";
import type { LauncherItem, LauncherSection, WidgetItem } from "@mini/types";
import { turnsAhead } from "./ahead";
import { summaryText } from "./core";
import { addDays, capital, dateText, fullDate } from "./days";
import { lastText, partsText, readShared, type SharedChore, type SharedValue, turnText, waitsFor } from "./shared";
import { type Copy, TEAM_WORDS } from "@mini/sdk/teamCopy";

const AHEAD = 28, NEXT = 6;
const APP = "dev.mini.chores";
export type TeamCopy = Copy<SharedValue>;

const listOf = (c: TeamCopy, today: string): SharedChore[] => readShared(c.entries, c.me, today);
const isMine = waitsFor;
/** Someone else asks for a hand with a chore that is due. */
const asked = (c: SharedChore, me: string): boolean => c.row.status === "due" && !c.on && !!c.asks && c.asks.by.id !== me;
const whose = (c: SharedChore, me: string): string => (!c.turn ? "" : c.turn.id === me ? "You" : c.turn.name);

function item(c: SharedChore, me: string, today: string): LauncherItem {
  const { row } = c, turn = turnText(c, me), last = lastText(c, me);
  const away = c.line.filter((p) => c.back.has(p.id)).map((p) => `${p.id === me ? "You" : p.name}, back ${dateText(c.back.get(p.id) ?? "", today)}`);
  const facts = [["Whose turn", whose(c, me)], [c.asks ? "Asks for a hand" : "", c.asks?.note ?? ""], ...c.notes.map((n) => [`Note from ${n.by.id === me ? "you" : n.by.name}`.slice(0, 40), n.note] as const), ["Parts", partsText(c)?.replace(" parts", "") ?? ""], ["How often", capital(row.rhythm)], ["Last done", last ? capital(last.replace("last done ", "")) : "Not done yet"], ["Away", away.join("; ")], ["Place", row.place ?? ""]] as const;
  return {
    id: `team:${row.id}`, title: row.name, subtitle: `${capital(row.when)} · ${turn ?? row.rhythm}`, icon: isMine(c, me) || asked(c, me) ? "bell" : row.doneToday ? "check" : "users", ...(row.place ? { tags: [{ text: row.place }] } : {}),
    detail: { ...(row.notes ? { text: row.notes } : {}), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
    actions: [{ do: "open", title: "Open in Chores", icon: "right", view: "main", params: { shared: row.id } }],
  };
}
const asOf = (c: TeamCopy, today: string): string => (c.day === today ? "" : `as of ${dateText(c.day, today)}`);
/** Under the person's own chores in the launcher. */
export const teamSection = (c: TeamCopy, today: string): LauncherSection =>
  ({ title: [`Shared in ${c.name}`, asOf(c, today)].filter(Boolean).join(", ").slice(0, 60), items: listOf(c, today).map((x) => item(x, c.me, today)) });

/** For links from other apps. */
export const teamLinks = (c: TeamCopy, today: string): LinkedItem[] => listOf(c, today).map(({ row }) => ({ key: row.id, title: row.name, kind: "Chore", detail: `Shared in ${c.name}` }));
/** "due 3 days ago" as the person's own rows say what is late (glances.ts). */
const late = (when: string): string => (when === "due yesterday" ? "overdue 1 day" : when.replace(/^due (\d.*) ago$/, "overdue $1"));

/** The shared chores that are due and wait for this person, then those someone asks for a hand with. */
export const teamWaiting = (c: TeamCopy, today: string): WidgetItem[] => ((all) => [...all.filter((x) => isMine(x, c.me)), ...all.filter((x) => asked(x, c.me))])(listOf(c, today)).map(({ row, ...x }) => ({
  id: `team:${row.id}`, title: row.name, subtitle: [turnText(x, c.me) ?? "Your turn", late(row.when), asOf(c, today)].filter(Boolean).join(" · "), icon: "bell", open: { app: APP, view: "main", params: { shared: row.id } },
}));

/** Whether the team shares any chore here. */
export const teamHas = (c: TeamCopy, today: string): boolean => listOf(c, today).length > 0;

/** For Schedule: the next day it is this person's turn on each shared chore, in the four weeks to come. Whoever else has a turn is nobody's calendar. */
export const teamDates = (c: TeamCopy, today: string): DateItem[] => listOf(c, today).flatMap((x): DateItem[] => {
  const { row } = x, next = turnsAhead(c.entries, row.id, c.me, today, addDays(today, AHEAD)).find((t) => t.who?.id === c.me);
  if (!next) return [];
  return [{ id: `team:${row.id}`, title: row.name, day: next.day, detail: [`Your turn in ${c.name}`, row.due && row.due < today && next.day === today ? row.when : row.rhythm].join(", "), open: { view: "main", params: { shared: row.id } } }];
});

export interface TeamChore {
  key: string; name: string; status: "due" | "soon" | "later" | "paused"; pausedBy?: string; when: string; howOften: string; due?: string; lastDone?: string; lastDoneBy?: string[]; turn?: string; onItNow?: string; asksForHand?: { name: string; note?: string }; doneFor?: string; notesForNext?: { name: string; note: string }[]; takeTurns?: string[]; next?: { day: string; who: string }[]; away?: { name: string; back: string }[]; parts?: { name: string; doneBy?: string[] }[]; place?: string; notes?: string;
}
export interface TeamChores { summary: string; place?: string; readOn?: string; chores: TeamChore[]; count: number; untrusted?: typeof TEAM_WORDS }
export function teamList(c: TeamCopy | "none" | null, today: string): TeamChores {
  if (c === "none") return { summary: "There is no team in a personal workspace, so there are no shared chores here.", chores: [], count: 0 };
  if (!c) return { summary: "The shared chores were not opened on this computer lately. Open Chores here once, then ask again.", chores: [], count: 0 };
  const list = listOf(c, today);
  // So an agent can say who is on next week. Only a few: a daily chore would say the same over and over.
  const next = (id: string) => turnsAhead(c.entries, id, c.me, today, addDays(today, AHEAD)).slice(0, NEXT).flatMap((t) => (t.who ? [{ day: t.day, who: name(t.who) }] : []));
  const name = (p: { id: string; name: string }) => (p.id === c.me ? "You" : p.name), mine = list.filter((x) => isMine(x, c.me)).length, hands = list.filter((x) => x.asks && x.asks.by.id !== c.me).length;
  const chores = list.map((x): TeamChore => {
    const { row } = x, by = x.history.filter((h) => h.day === row.lastDone).flatMap((h) => [...(h.by ? [name(h.by)] : []), ...(h.with ?? []).map(name)]), away = x.line.flatMap((p) => { const back = x.back.get(p.id); return back ? [{ name: name(p), back }] : []; });
    return {
      key: row.id, name: row.name, status: row.status, ...(x.pausedBy ? { pausedBy: name(x.pausedBy) } : {}), when: row.when, howOften: row.rhythm, ...(row.due && row.status !== "paused" ? { due: row.due } : {}), ...(row.lastDone ? { lastDone: row.lastDone } : {}), ...(by.length ? { lastDoneBy: by } : {}),
      ...(x.turn ? { turn: name(x.turn) } : {}), ...(x.on ? { onItNow: name(x.on) } : {}), ...(x.asks ? { asksForHand: { name: name(x.asks.by), ...(x.asks.note ? { note: x.asks.note } : {}) } } : {}), ...(x.helps ? { doneFor: name(x.helps) } : {}), ...(x.notes.length ? { notesForNext: x.notes.map((n) => ({ name: name(n.by), note: n.note })) } : {}), ...(x.line.length ? { takeTurns: x.line.map(name) } : {}), ...(x.line.length > 1 && row.status !== "paused" ? { next: next(row.id) } : {}), ...(away.length ? { away } : {}), ...(x.parts.length ? { parts: x.parts.map((p) => ({ name: p.name, ...(p.by.length ? { doneBy: p.by.map(name) } : {}) })) } : {}), ...(row.place ? { place: row.place } : {}), ...(row.notes ? { notes: row.notes } : {}),
    };
  });
  const told = list.length ? `${summaryText(list.map((x) => x.row), today).replace(/\.$/, "")}.${mine ? ` ${mine === 1 ? "1 waits" : `${mine} wait`} for the person, whose turn it is.` : ""}${hands ? ` Teammates ask for a hand with ${hands}.` : ""}` : `No chores are shared in ${c.name} yet.`;
  return { summary: `${told}${c.day === today ? "" : ` This is the list as it was read here on ${fullDate(c.day)}.`}`, place: c.name, readOn: c.day, chores, count: list.length, untrusted: TEAM_WORDS };
}
