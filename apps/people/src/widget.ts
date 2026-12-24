// The "Days to remember" widget: birthdays, dates and people to talk with again in the next two weeks, as `WidgetData`
// (CONTRACT § 3.7). Every row is `private`, and the glance names nobody, so a locked or shared screen shows no one. Pure.
//
// A widget refresh may use 50 ms of processor time (mini-contract `widgets::budget`) and is paused after three that use more.
// Reading a large address book costs more than that, so the worker keeps the days of a contact that has some in a small record
// of its own (`DayCard`), and the widget reads only those.
import { coming, whenWords } from "./core/days";
import { PEOPLE_APP, type Contact } from "./types";

export const WIDGET_DAYS = 14;
export const WIDGET_ROWS = 5;

/** One line without control characters, at most `max` long. */
export const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).trim();

/** Something a person can see: a letter, a digit, a sign or an emoji. */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** What to call a card in a row or a label: its name, or the first other thing known about it. */
export function nameOf(p: Pick<Contact, "name"> & Partial<Contact>): string {
  for (const s of [p.name, p.nickname, p.company, p.emails?.[0]?.value, p.phones?.[0]?.value]) {
    const line = oneLine(s ?? "", 120);
    if (VISIBLE.test(line)) return line;
  }
  return "Someone without a name";
}

/** The parts of a contact that can make a day, kept apart from it. */
export type DayCard = Pick<Contact, "id" | "name" | "birthday" | "dates" | "keepUp">;

export function dayCardOf(p: Contact): DayCard | null {
  if (!p.birthday && !p.dates.length && !p.keepUp) return null;
  return { id: p.id, name: nameOf(p), dates: p.dates, ...(p.birthday ? { birthday: p.birthday } : {}), ...(p.keepUp ? { keepUp: p.keepUp } : {}) };
}

/** A real day written YYYY-MM-DD. */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** The day it is on this device. */
export const localDay = (at: Date): string => `${String(at.getFullYear()).padStart(4, "0")}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

const ICON = { birthday: "star", date: "cal", talk: "clock" } as const;
const TITLE = "Days to remember";

/** `any`: there are contacts at all, so an empty widget says the right thing. */
export function soonWidget(cards: readonly DayCard[], today: string, now: number, any: boolean): Record<string, unknown> {
  const people = cards.map((c): Contact => ({ ...c, emails: [], phones: [], links: [], addresses: [], tags: [], createdAt: 0, updatedAt: 0 }));
  const days = coming(people, today, WIDGET_DAYS).sort((a, b) => a.inDays - b.inDays);
  const [first] = days;
  const base = { title: TITLE, updatedAt: now };
  if (!first) {
    const text = any ? "No birthdays, dates or people to talk with in the next two weeks." : "No contacts yet. Add someone in People and their days show up here.";
    return { ...base, kind: "empty", empty: { text }, glance: { text: "Nothing soon", icon: "users" } };
  }
  const week = new Set(days.filter((d) => d.inDays >= 0 && d.inDays < 7).map((d) => d.day)).size;
  const glance = week ? `${week} ${week === 1 ? "day" : "days"} this week` : first.inDays < 0 ? "Time to talk again" : `Next in ${first.inDays} days`;
  const more = days.length - WIDGET_ROWS;
  return {
    ...base, kind: "list", glance: { text: glance, icon: "users" },
    items: days.slice(0, WIDGET_ROWS).map((d) => ({
      id: `${d.id}:${d.kind}:${d.day}:${oneLine(d.label, 40)}`,
      title: nameOf(d),
      subtitle: oneLine(subtitleOf(d.label, whenWords(d)), 120),
      icon: ICON[d.kind], private: true,
      open: { app: PEOPLE_APP, view: "main", params: { person: d.id } },
    })),
    ...(more > 0 ? { footer: { text: `${more} more in People`, open: { app: PEOPLE_APP, view: "main" } } } : {}),
  };
}

const subtitleOf = (label: string, when: string) => (!when || when.toLowerCase().includes(label.toLowerCase()) ? when || label : `${label} · ${when}`);
