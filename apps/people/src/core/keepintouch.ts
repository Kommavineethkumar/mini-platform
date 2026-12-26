// What People and Keep in touch say to each other about one person: who is meant there, what goes there when the person asks
// for it, and what everyone there brings back as cards. Pure. What Keep in touch answers is another app's word: checked here.
import type { Contact, FileRead, NamedDay, YearDay } from "../types";
import { readDay } from "./days";
import { fold } from "./keys";
import { sameYearDay } from "./same";
import type { Why } from "./together";
import { Card, nothingRead, readDay as readWritten } from "./vcard";

/** Most people one search there gives. */
export const SEARCH_MOST = 200;
/** The longest name of a date there, and the first year it takes. */
const TITLE_MAX = 60, FIRST_YEAR = 1800;

/** Someone in Keep in touch, as far as a page shows it. */
export interface InTouch {
  id: string; name: string; birthday?: string;
  /** The day of the last talk, YYYY-MM-DD. */
  last?: string;
  /** "every month" */
  rhythm?: string;
  talkedToday: boolean;
}
export type Meant =
  | { at: "found"; who: InTouch }
  | { at: "none" }
  /** Someone of this name is there, and nothing says that it is this person. */
  | { at: "unsure"; why: "several" | "birthday" | "namesake" }
  /** The app is not here, or is turned off. */
  | { at: "away" }
  | { at: "failed"; why: Exclude<Why, "absent"> };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function inTouch(v: unknown): InTouch | null {
  if (!isObj(v) || !text(v.id) || !text(v.name).trim()) return null;
  const last = readDay(text(v.last)) ? text(v.last) : "", rhythm = text(v.rhythm).trim().slice(0, 40), birthday = text(v.birthday);
  return { id: text(v.id), name: text(v.name), ...(birthday ? { birthday } : {}), ...(last ? { last } : {}), ...(rhythm ? { rhythm } : {}), talkedToday: v.talkedToday === true };
}

const nameOnly = (s: string): string => fold(s).split(/\s+/).filter(Boolean).join(" ");
/** "1986-03-14", or "03-14" when the year is not known. */
const dayOf = (s: string): YearDay | undefined => { const d = readDay(s) ?? readDay(`2000-${s}`); return d ? { month: d.month, day: d.day, ...(s.length === 10 ? { year: d.year } : {}) } : undefined; };

/** A card without a name carries an email or a number in its place, and that is not a name to look for or to pass on. */
export const hasOwnName = (c: Contact): boolean => /\p{L}/u.test(c.name) && !c.name.includes("@") && !c.phones.some((p) => p.value === c.name);

/**
 * Who of those the search found is this person: the one of that name, and among several of that name the one with the birthday.
 * `namesake`: someone else in People has this name too, so the one there may be theirs, and only the birthday tells.
 */
export function whoIs(contact: Contact, answer: unknown, namesake = false): Meant {
  const rows = list(isObj(answer) ? answer.people : undefined).flatMap((v) => inTouch(v) ?? []);
  const total = isObj(answer) && typeof answer.total === "number" ? answer.total : rows.length;
  const name = nameOnly(contact.name), same = rows.filter((r) => nameOnly(r.name) === name);
  const birthday = (r: InTouch): "same" | "other" | "" => {
    const day = r.birthday ? dayOf(r.birthday) : undefined;
    return !day || !contact.birthday ? "" : sameYearDay(day, contact.birthday) ? "same" : "other";
  };
  const [first, second] = same;
  if (!first) return total > rows.length ? { at: "unsure", why: "several" } : { at: "none" };
  if (!second) return birthday(first) === "other" ? { at: "unsure", why: "birthday" } : namesake && birthday(first) !== "same" ? { at: "unsure", why: "namesake" } : { at: "found", who: first };
  const [born, another] = same.filter((r) => birthday(r) === "same");
  return born && !another ? { at: "found", who: born } : { at: "unsure", why: "several" };
}

// ---------------------------------------------------------------- what goes there

/** All that is ever sent: never a phone number, an email, an address, a note or a tag. */
export interface Sent { name: string; birthday?: string; dates?: { title: string; date: string }[] }

const two = (n: number): string => String(n).padStart(2, "0");
/** A day as it is written there. A year that it does not take (before 1800, or still to come for a birthday) is left out. */
function dateFor(d: YearDay, until?: string): string {
  const date = `${two(d.month)}-${two(d.day)}`, whole = `${d.year}-${date}`;
  return d.year === undefined || d.year < FIRST_YEAR || d.year > 2199 || (until !== undefined && whole > until) ? date : whole;
}

export function sentFor(c: Contact, today: string): Sent {
  const dates = c.dates.map((d: NamedDay) => ({ title: d.label.slice(0, TITLE_MAX).trim(), date: dateFor(d) }));
  return { name: c.name, ...(c.birthday ? { birthday: dateFor(c.birthday, today) } : {}), ...(dates.length ? { dates } : {}) };
}
/** What a press would send, said before it. */
export function sentWords({ birthday, dates }: Sent): string {
  const what = birthday && dates ? "Their name, birthday and other dates go" : birthday ? "Their name and birthday go" : dates ? "Their name and dates go" : "Their name goes";
  return `${what} to Keep in touch, which the Agent can read.`;
}

// ---------------------------------------------------------------- taking a talk back

/** The one action there that takes a change back. Any other one named as a way back is another app's word, and is never run. */
export const TAKE_BACK = "keepintouch.undo.v1";
export interface Back { id: string; change: string }
/** The way back that Keep in touch gave with a talk, or null when it is not exactly that action, for this person, with a change. */
export function backOf(undo: unknown, id: string): Back | null {
  if (!isObj(undo) || undo.action !== TAKE_BACK || !isObj(undo.input)) return null;
  const change = text(undo.input.change);
  return change && change.length <= 200 && undo.input.id === id ? { id, change } : null;
}

// ---------------------------------------------------------------- what comes from there

/** Everyone there as cards. Notes, gift ideas, talks and how they are known stay there; a date of one day only has no place on a card. */
export function cardsFrom(people: readonly unknown[]): FileRead {
  const read = nothingRead();
  let once = 0;
  for (const p of people) {
    if (!isObj(p)) continue;
    const card = new Card(read, "Keep in touch"), contact = isObj(p.contact) ? p.contact : {};
    const day = (v: unknown, label?: string) => { const s = text(v); if (s) card.day(readWritten(s.length === 5 ? `--${s}` : s), label); };
    card.text("name", text(p.name));
    day(p.birthday);
    for (const d of list(p.dates)) if (isObj(d)) { if (d.yearly === false) once++; else day(d.date, text(d.title)); }
    card.detail("phones", text(contact.phone));
    card.detail("emails", text(contact.email));
    card.detail("addresses", text(contact.address));
    for (const c of list(p.circles)) card.tag(text(c));
    card.done();
  }
  if (once) read.left["one-time date"] = once;
  return read;
}
