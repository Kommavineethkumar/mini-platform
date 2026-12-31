// Who a person keeps in touch with, and what is worth saying about them today. Pure: the worker, the view, the launcher and the
// widget all go by these rules. How a Person is kept is store.ts's business.
import {
  addDays, addMonths, afterRhythm, agoText, dateText, daysBetween, everyText, fullDate, inDays, isDay, isEvery, isLeapDay, isMonthDay, nextYearly, weekdayText, yearOf,
  type Every,
} from "./days";

export const PEOPLE_MAX = 3000;
export const NAME_MAX = 80;
export const CIRCLE_MAX = 30;
export const CIRCLES_MAX = 8;
export const HOW_MAX = 120;
export const PHONE_MAX = 60;
export const EMAIL_MAX = 120;
/** Most phone numbers, and most email addresses, of one person. */
export const DETAILS_MAX = 12;
export const LABEL_MAX = 30;
export const ADDRESS_MAX = 300;
export const TITLE_MAX = 60;
export const DATES_MAX = 20;
export const NOTE_MAX = 1000;
export const SAID_MAX = 300;
export const IDEA_MAX = 200;
export const NOTES_MAX = 100;
export const GIFTS_MAX = 100;
export const PROMISE_MAX = 200;
export const PROMISES_MAX = 50;
/** Over ten years of talking every few days. Past it the oldest go. */
export const TALKS_MAX = 1000;
/** How far ahead "Coming up" looks. */
export const COMING_DAYS = 30;
/** How long a birthday that went by without a talk is still shown. */
export const PASSED_DAYS = 7;
export const STARTER_CIRCLES = ["Family", "Friends", "Work"] as const;

export interface OtherDate { title: string; date: string; /** Every year, or that one day. */ yearly: boolean }
/** Something worth remembering. */
export interface Note { id: string; text: string }
export interface Gift { id: string; idea: string; /** The day it was given. */ given?: string }
export interface Talk { id: string; date: string; /** What was said. */ note?: string }
/** Something the person said they would do for someone. */
export interface Promised { id: string; text: string; /** The day it is for, when there is one. */ by?: string; /** The day it was done. */ done?: string }

/** One of someone's numbers or addresses. `label`: "mobile", "home", "work", or the person's own words. */
export interface Detail { value: string; label?: string }

export interface Person {
  id: string; name: string;
  circles?: string[]; how?: string; birthday?: string; dates?: OtherDate[];
  every?: Every;
  /** The day `every` was chosen: it counts from there while no talk is noted. */
  since?: string;
  /** Not under "Say hello" before this day. */
  later?: string;
  /** The number and the address used first. `phones` and `emails` are there once somebody has several, or one with a label: all of
   *  them, the first one first. What was kept before they were there, and what only knows the first one, reads as it did. */
  phone?: string; phones?: Detail[]; email?: string; emails?: Detail[]; address?: string;
  notes: Note[]; gifts: Gift[]; promises: Promised[];
  /** Oldest first. */
  talks: Talk[];
}

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" = "invalid_input"): Error => Object.assign(new Error(message), { code });

// ---------------------------------------------------------------- what is given

/** Half of a character that was cut in two cannot be stored. */
const whole = (s: string): string => s.replace(/[\uD800-\uDFFF]/gu, "");
export const oneLine = (s: string): string => whole(s).replace(/[\s\p{Cc}]+/gu, " ").trim();
export const manyLines = (s: string): string => whole(s).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();

/** The start of a text that is too long, never half a character. */
export const cut = (s: string, max: number): string => (s.length <= max ? s : `${whole(s.slice(0, max - 1)).trimEnd()}…`);

function text(v: unknown, max: number, what: string, clean = oneLine): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = clean(v ?? "");
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}
export const parseSaid = (v: unknown): string => text(v, SAID_MAX, "What was said");
export function parseNote(v: unknown): string {
  const s = text(v, NOTE_MAX, "A note", manyLines);
  if (!s) throw problem("Write what is worth remembering, like “Moving in March”.");
  return s;
}
export function parseIdea(v: unknown): string {
  const s = text(v, IDEA_MAX, "A gift idea");
  if (!s) throw problem("Write the gift idea, like “A book about birds”.");
  return s;
}

export function parsePromise(v: unknown): string {
  const s = text(v, PROMISE_MAX, "A promise");
  if (!s) throw problem("Write what you promised, like “Send the photos”.");
  return s;
}
/** The day a promise is for: `YYYY-MM-DD`, "today" or "tomorrow". One that has passed is taken: it may still be open. */
export function parseBy(v: unknown, today: string): string {
  const s = v === "today" ? today : v === "tomorrow" ? addDays(today, 1) : v;
  if (!isDay(s)) throw problem("Give the day as a date, like 2027-01-02, or “today” or “tomorrow”.");
  return s;
}

/** A day that has come: `YYYY-MM-DD`, "today" or "yesterday". */
export function parsePast(v: unknown, today: string): string {
  const s = v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v;
  if (!isDay(s)) throw problem("Give the day as a date, like 2026-11-02, or “today” or “yesterday”.");
  if (s > today) throw problem("That day has not come yet. Pick today or a day before it.");
  return s;
}

/** A date with or without its year, as it is kept: `1986-03-14` or `03-14`. A vCard's `--03-14` too. */
function parseDate(v: unknown): string {
  const s = typeof v === "string" ? v.trim().replace(/^--/, "") : v;
  if (isDay(s) || isMonthDay(s)) return s;
  throw problem("Give the date as 1986-03-14, or as 03-14 when the year is not known.");
}
function parseBirthday(v: unknown, today: string): string {
  const date = parseDate(v);
  if (yearOf(date) !== undefined && date > today) throw problem("That birthday has not come yet. Check the year, or leave it out.");
  return date;
}

/** The day, month and year boxes of a form as one date. Empty text when all three are empty. */
export function dateOfParts(day: number | null, month: number, year: number | null): string {
  if (day === null && !month && year === null) return "";
  if (day === null || !month) throw problem("Give both the day and the month.");
  const two = (n: number) => String(n).padStart(2, "0"), md = `${two(month)}-${two(day)}`;
  if (!Number.isInteger(day) || !isMonthDay(md)) throw problem("That day is not in the calendar. Check the day and the month.");
  if (year === null) return md;
  const date = `${String(year).padStart(4, "0")}-${md}`;
  if (!isDay(date)) throw problem(isLeapDay(md) && year >= 1800 && year < 2200 ? `There was no ${fullDate("02-29")} in ${year}. Check the year, or leave it out.` : "Give the year with four digits, like 1986, or leave it out.");
  return date;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Circles as they are kept: each once, written the way it is written already (`known`). */
function parseCircles(v: unknown, known: readonly string[]): string[] {
  if (!Array.isArray(v)) throw problem("Give the groups as a list of names, like Family.");
  const out: string[] = [];
  for (const c of v) {
    const name = text(c, CIRCLE_MAX, "A group's name");
    if (name && !out.some((o) => same(o, name))) out.push(known.find((k) => same(k, name)) ?? STARTER_CIRCLES.find((k) => same(k, name)) ?? name);
  }
  if (out.length > CIRCLES_MAX) throw problem(`A person can be in at most ${CIRCLES_MAX} groups.`);
  return out;
}

function parseDates(v: unknown): OtherDate[] {
  if (!Array.isArray(v)) throw problem("Give the other dates as a list, each with a title and a date.");
  if (v.length > DATES_MAX) throw problem(`A person can have at most ${DATES_MAX} other dates.`);
  return v.map((d: Partial<OtherDate> | null) => {
    const title = text(d?.title, TITLE_MAX, "A date's name");
    if (!title) throw problem("Say what the date is, like “Wedding anniversary”.");
    const date = parseDate(d?.date), yearly = d?.yearly !== false;
    if (!yearly && yearOf(date) === undefined) throw problem(`“${title}” is for one day only, so it needs a year.`);
    return { title, date, yearly };
  });
}

// ---------------------------------------------------------------- several numbers and addresses

const DETAILS = { phone: { all: "phones", max: PHONE_MAX, one: "The phone number", many: "phones" }, email: { all: "emails", max: EMAIL_MAX, one: "The email address", many: "emails" } } as const;
export type DetailKind = keyof typeof DETAILS;
/** A label as it is kept. A colon would part it from its number in a table. */
export const cleanLabel = (s: string): string => { const l = oneLine(s.replace(/:/g, " ")); return /^(mobile|home|work)$/i.test(l) ? l.toLowerCase() : l; };
type Reach = Pick<Person, "phone" | "phones" | "email" | "emails">;
/** All of someone's numbers or addresses, the one used first in front. */
export const detailsOf = (p: Reach, kind: DetailKind): Detail[] => { const one = p[kind]; return p[DETAILS[kind].all] ?? (one ? [{ value: one }] : []); };
/** The two fields for these: the list only when it says more than the first one does. */
function detailFields(kind: DetailKind, list: readonly Detail[]): Reach {
  const [first] = list;
  return { ...(first ? { [kind]: first.value } : {}), ...(list.length > 1 || first?.label ? { [DETAILS[kind].all]: [...list] } : {}) };
}
/** The list beside a first one that was changed where only that is known: it takes the place of the one that was first. */
function withFirst(list: readonly Detail[], value: string | undefined): Detail[] {
  const others = list.slice(1);
  // One that stands further down comes to the front with its own label.
  return value === undefined ? others : [list.find((d) => d.value === value) ?? { ...list[0], value }, ...others.filter((d) => d.value !== value)];
}
const without = <T extends Reach>(p: T, kind: DetailKind): T => { const next = { ...p }; delete next[kind]; delete next[DETAILS[kind].all]; return next; };
/** Someone whose first number and list agree, whoever wrote them. */
export function agreeing<T extends Reach>(p: T): T {
  let next = p;
  for (const kind of ["phone", "email"] as const) {
    const list = next[DETAILS[kind].all];
    if (list && list[0]?.value !== next[kind]) next = { ...without(next, kind), ...detailFields(kind, withFirst(list, next[kind])) };
  }
  return next;
}
/** `v`: texts, or values with a label. One without a value is left out, and the same one twice is one. */
function parseDetails(v: unknown, kind: DetailKind): Detail[] {
  const { max, one, many } = DETAILS[kind], out: Detail[] = [];
  if (!Array.isArray(v)) throw problem(`Give ${many} as a list, each with a value and, if you like, a label like work.`);
  for (const d of v as (Partial<Detail> | string | null)[]) {
    const value = text(typeof d === "string" ? d : d?.value, max, one), label = typeof d === "string" ? "" : cleanLabel(text(d?.label, LABEL_MAX, `A label in ${many}`));
    if (value && !out.some((o) => o.value === value)) out.push({ value, ...(label ? { label } : {}) });
  }
  if (out.length > DETAILS_MAX) throw problem(`A person can have at most ${DETAILS_MAX} ${many}.`);
  return out;
}

/** What can be said about someone in one go. A field left out keeps what it was; an empty one is taken away. */
export interface PersonFields {
  name?: unknown; circles?: unknown; how?: unknown; birthday?: unknown; dates?: unknown; every?: unknown; address?: unknown;
  /** The one used first. The others stay. */ phone?: unknown; email?: unknown; /** All of them. */ phones?: unknown; emails?: unknown;
}
export function withFields(base: Person, f: PersonFields, today: string, known: readonly string[] = []): Person {
  let next: Person = { ...base };
  const set = <K extends keyof Person>(k: K, v: Person[K] | "" | undefined) => { if (v && (!Array.isArray(v) || v.length)) next[k] = v as Person[K]; else delete next[k]; };
  if (f.name !== undefined) {
    next.name = text(f.name, NAME_MAX, "The name");
    if (!next.name) throw problem("Give the person's name.");
  }
  if (f.circles !== undefined) set("circles", parseCircles(f.circles, known));
  if (f.how !== undefined) set("how", text(f.how, HOW_MAX, "How you know them"));
  if (f.birthday !== undefined) set("birthday", f.birthday === "" ? "" : parseBirthday(f.birthday, today));
  if (f.dates !== undefined) set("dates", parseDates(f.dates));
  for (const kind of ["phone", "email"] as const) {
    const { all, max, one } = DETAILS[kind], list = f[all] === undefined ? undefined : parseDetails(f[all], kind), first = f[kind] === undefined ? undefined : text(f[kind], max, one);
    if (!list && first === undefined) continue;
    // Both at once is one list, with the one that is named by itself in front.
    const now = !list ? withFirst(detailsOf(next, kind), first || undefined) : first ? [list.find((d) => d.value === first) ?? { value: first }, ...list.filter((d) => d.value !== first)] : list;
    next = { ...without(next, kind), ...detailFields(kind, now) };
  }
  if (f.address !== undefined) set("address", text(f.address, ADDRESS_MAX, "The address", manyLines));
  if (f.every !== undefined) {
    const every = f.every === "none" || f.every === "" ? undefined : f.every;
    if (every !== undefined && !isEvery(every)) throw problem("Say how often you want to talk: week, 2weeks, month, 3months, 6months, year or none.");
    if (every !== next.every) { set("every", every); set("since", every && today); set("later", undefined); }
  }
  return next;
}

export interface NewPerson extends PersonFields { note?: unknown; lastTalked?: unknown }
export function newPerson(id: string, f: NewPerson, today: string, known: readonly string[] = []): Person {
  const p = withFields({ id, name: "", notes: [], gifts: [], promises: [], talks: [] }, { ...f, name: f.name ?? "" }, today, known);
  const note = f.note === undefined || f.note === "" ? null : { id: `${id}n`, text: parseNote(f.note) };
  const talks = f.lastTalked === undefined || f.lastTalked === "" ? [] : [{ id: `${id}t`, date: parsePast(f.lastTalked, today) }];
  return { ...p, notes: note ? [note] : [], talks };
}

/** Someone from a contact file or a table, with what the app's own files hold beside it. */
export interface Incoming extends PersonFields { name: string; notes?: string[]; gifts?: { idea: string; given?: string }[]; promises?: { text: string; by?: string; done?: string }[]; talks?: { date: string; note?: string }[] }
export function fromFile(id: string, f: Incoming, today: string, known: readonly string[]): Person {
  const { notes = [], gifts = [], promises = [], talks = [], ...fields } = f;
  const p = withFields({ id, name: "", notes: [], gifts: [], promises: [], talks: [] }, { ...fields, name: fields.name ?? "" }, today, known);
  if (![notes, gifts, promises, talks].every(Array.isArray)) throw problem("Give the notes, gift ideas, promises and talks as lists.");
  return {
    ...p,
    notes: notes.slice(0, NOTES_MAX).map((t, i) => ({ id: `${id}n${i}`, text: parseNote(t) })),
    gifts: gifts.slice(0, GIFTS_MAX).map((g, i) => ({ id: `${id}g${i}`, idea: parseIdea(g?.idea), ...(g?.given ? { given: parsePast(g.given, today) } : {}) })),
    promises: promises.slice(0, PROMISES_MAX).map((x, i) => ({ id: `${id}p${i}`, text: parsePromise(x?.text), ...(x?.by ? { by: parseBy(x.by, today) } : {}), ...(x?.done ? { done: parsePast(x.done, today) } : {}) })),
    talks: inOrder(talks.map((t, i) => talkOf(`${id}t${i}`, parsePast(t?.date, today), parseSaid(t?.note)))),
  };
}

// ---------------------------------------------------------------- talks, notes, gifts and promises

const talkOf = (id: string, date: string, note: string): Talk => ({ id, date, ...(note ? { note } : {}) });
/** Oldest first, one day's in the order they were noted. */
const inOrder = (talks: readonly Talk[]): Talk[] => talks.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => (a.date === b.date ? i - j : a.date < b.date ? -1 : 1)).map(([t]) => t).slice(-TALKS_MAX);
export const lastTalk = (p: Pick<Person, "talks">): string | undefined => p.talks[p.talks.length - 1]?.date;

/** Notes a talk. A day holds one, unless what was said differs; words for a day that has none yet go to the entry that is there. */
export function addTalk(p: Person, id: string, date: string, note: string): { person: Person; already: boolean } {
  const day = p.talks.filter((t) => t.date === date), bare = day.find((t) => !t.note);
  if (note ? day.some((t) => t.note && same(t.note, note)) : day.length > 0) return { person: p, already: true };
  const talks = bare ? p.talks.map((t) => (t === bare ? { ...t, note } : t)) : inOrder([...p.talks, talkOf(id, date, note)]);
  const { later: _done, ...rest } = p;
  return { person: { ...rest, talks }, already: false };
}
/** Takes back "Talked today": that day's talk goes, unless a line was written with it. Nothing noted is nothing to do. */
export function withoutTalk(p: Person, date: string): Person {
  if (p.talks.some((t) => t.date === date && t.note)) throw problem("You wrote what was said that day. Open the person to change it.", "conflict");
  return p.talks.some((t) => t.date === date) ? { ...p, talks: p.talks.filter((t) => t.date !== date) } : p;
}
export function changeTalk(p: Person, id: string, date: string, note: string): Person {
  if (!p.talks.some((t) => t.id === id)) throw gone("talk");
  if (p.talks.some((t) => t.id !== id && t.date === date && (!note || same(t.note ?? "", note)))) throw problem("You have noted a talk on that day already. Pick another day, or write what was said this time.", "conflict");
  return { ...p, talks: inOrder(p.talks.map((t) => (t.id === id ? talkOf(id, date, note) : t))) };
}

export const gone = (what: "talk" | "note" | "gift idea" | "promise" | "entry"): Error => problem(`That ${what} is not there any more.`, "not_found");
export function addNote(p: Person, id: string, note: string): Person {
  if (p.notes.length >= NOTES_MAX) throw problem(`A person can have at most ${NOTES_MAX} notes. Remove one you no longer need first.`, "conflict");
  return { ...p, notes: [...p.notes, { id, text: note }] };
}
export function addGift(p: Person, id: string, idea: string, given?: string): Person {
  if (p.gifts.length >= GIFTS_MAX) throw problem(`A person can have at most ${GIFTS_MAX} gift ideas. Remove one you no longer need first.`, "conflict");
  return { ...p, gifts: [...p.gifts, { id, idea, ...(given ? { given } : {}) }] };
}
export function addPromise(p: Person, id: string, said: string, by?: string): Person {
  if (p.promises.length >= PROMISES_MAX) throw problem(`A person can have at most ${PROMISES_MAX} promises. Remove one you no longer need first.`, "conflict");
  return { ...p, promises: [...p.promises, { id, text: said, ...(by ? { by } : {}) }] };
}
/** An empty `by` or `done` takes that day away; one left out stays. */
export function changePromise(p: Person, id: string, set: { text?: string; by?: string; done?: string }): Person {
  if (!p.promises.some((x) => x.id === id)) throw gone("promise");
  return { ...p, promises: p.promises.map((x) => {
    if (x.id !== id) return x;
    const by = set.by ?? x.by, done = set.done ?? x.done;
    return { id, text: set.text ?? x.text, ...(by ? { by } : {}), ...(done ? { done } : {}) };
  }) };
}
/** Takes away one talk, note, gift idea or promise, whichever has this id. */
export function removeEntry(p: Person, id: string): Person {
  const without = <T extends { id: string }>(list: T[]) => list.filter((x) => x.id !== id);
  const next = { ...p, notes: without(p.notes), gifts: without(p.gifts), promises: without(p.promises), talks: without(p.talks) };
  const count = (x: Person) => x.notes.length + x.gifts.length + x.promises.length + x.talks.length;
  if (count(next) === count(p)) throw gone("entry");
  return next;
}

export type NotNow = "week" | "month";
export const notNowUntil = (by: NotNow, today: string): string => (by === "week" ? addDays(today, 7) : addMonths(today, 1));

// ---------------------------------------------------------------- what is shown

/** Someone as every place shows them. Never a phone number, an email or an address: those are asked for one person at a time. */
export interface PersonRow {
  id: string; name: string; circles?: string[]; how?: string;
  /** `1986-03-14`, or `03-14` when the year is not known. */
  birthday?: string;
  every?: Every;
  /** "every month" */
  rhythm?: string;
  /** The day of the last talk. */
  last?: string;
  /** "last talked 5 weeks ago" */
  lastText?: string;
  talkedToday: boolean;
  /** Since when it is time to say hello. Absent: not now. */
  hello?: string;
  /** Not under "Say hello" before this day, because the person said not now. */
  later?: string;
}
/** What of a person their row and the dates ahead are made of. */
export type Card = Pick<Person, "id" | "name" | "circles" | "how" | "birthday" | "dates" | "every" | "since" | "later"> & { last?: string; /** Their promises that are not done yet. */ open?: Promised[] };
export const cardOf = ({ phone: _p, phones: _ps, email: _e, emails: _es, address: _a, notes: _n, gifts: _g, promises, talks, ...card }: Person): Card => { const last = lastTalk({ talks }), open = promises.filter((x) => !x.done); return { ...card, ...(last ? { last } : {}), ...(open.length ? { open } : {}) }; };

/** The day it is time to talk again, or undefined for someone with no rhythm. */
export const helloDay = (c: Card): string | undefined => { const from = c.last ?? c.since; return c.every && from ? afterRhythm(from, c.every) : undefined; };

export function rowOf(c: Card, today: string): PersonRow {
  const due = helloDay(c), waiting = !!c.later && c.later > today;
  return {
    id: c.id, name: c.name, ...(c.circles ? { circles: c.circles } : {}), ...(c.how ? { how: c.how } : {}), ...(c.birthday ? { birthday: c.birthday } : {}),
    ...(c.every ? { every: c.every, rhythm: everyText(c.every) } : {}), ...(c.last ? { last: c.last, lastText: `last talked ${agoText(c.last, today)}` } : {}),
    talkedToday: c.last === today, ...(due && due <= today && !waiting ? { hello: due } : {}), ...(waiting && c.later ? { later: c.later } : {}),
  };
}

/** Accents and capitals say nothing when people look for a name. */
export const fold = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const byName = (a: { name: string; id: string }, b: { name: string; id: string }): number => { const x = fold(a.name), y = fold(b.name); return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1; };
/** Those whose time came first are first. */
export const byHello = (a: PersonRow, b: PersonRow): number => ((a.hello ?? "") === (b.hello ?? "") ? byName(a, b) : (a.hello ?? "") < (b.hello ?? "") ? -1 : 1);

/** A birthday or another date that is on its way. */
export interface Coming {
  id: string; name: string;
  /** "Ravi's birthday", or the date's own name. */
  title: string;
  kind: "birthday" | "date";
  date: string;
  /** Days from today; 0 is today. */
  days: number;
  /** "turns 40", "12 years" */
  years?: string;
  /** Said about 29 February in a year without one. */
  hint?: string;
  /** "Ravi's birthday, Saturday 2 Jan, turns 40" */
  text: string;
}

export function comingFor(c: Card, today: string, days: number): Coming[] {
  const until = addDays(today, days), out: Coming[] = [];
  const put = (kind: Coming["kind"], title: string, date: string, yearly: boolean) => {
    const on = yearly ? nextYearly(date, today) : date;
    if (on < today || on > until) return;
    const year = yearOf(date), n = yearly && year !== undefined ? Number(on.slice(0, 4)) - year : 0;
    // A yearly date set for a year still ahead has not begun.
    if (n < 0) return;
    const years = n > 0 ? (kind === "birthday" ? `turns ${n}` : `${n} ${n === 1 ? "year" : "years"}`) : undefined;
    const hint = yearly && isLeapDay(date) && !isLeapDay(on) ? (kind === "birthday" ? `born on ${fullDate("02-29")}` : `on ${fullDate("02-29")} in a leap year`) : undefined;
    const left = daysBetween(today, on);
    const when = left < 2 ? inDays(on, today) : weekdayText(on, today);
    out.push({
      id: c.id, name: c.name, title, kind, date: on, days: left, ...(years ? { years } : {}), ...(hint ? { hint } : {}),
      text: [kind === "birthday" ? title : `${title} (${c.name})`, when, years, hint].filter(Boolean).join(", "),
    });
  };
  if (c.birthday) put("birthday", `${c.name}'s birthday`, c.birthday, true);
  for (const d of c.dates ?? []) put("date", d.title, d.date, d.yearly);
  return out;
}
export const comingAll = (cards: readonly Card[], today: string, days: number): Coming[] =>
  cards.flatMap((c) => (c.birthday || c.dates ? comingFor(c, today, days) : [])).sort((a, b) => a.days - b.days || (a.text < b.text ? -1 : 1));

/** A promise that is not done yet, as the lists show it. */
export interface Owed {
  /** The person's id. */
  id: string; name: string;
  /** The promise's id. */
  promise: string; text: string;
  by?: string;
  /** Days from today; below 0 its day has passed. */
  days?: number;
  /** "for tomorrow", "was for 2 Dec". */
  when?: string;
}
export const byText = (by: string, today: string): string => { const n = daysBetween(today, by); return n < 0 ? `was for ${dateText(by, today)}` : `for ${n < 2 ? inDays(by, today) : weekdayText(by, today)}`; };
/** Open promises: the ones whose day has passed first, then by day, then those without one. `days`: how far ahead a day may be. */
export const owedAll = (cards: readonly Card[], today: string, days = Number.POSITIVE_INFINITY): Owed[] =>
  cards.flatMap((c) => (c.open ?? []).map((x): Owed => ({ id: c.id, name: c.name, promise: x.id, text: x.text, ...(x.by ? { by: x.by, days: daysBetween(today, x.by), when: byText(x.by, today) } : {}) })))
    .filter((o) => (o.days ?? 0) <= days).sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || byName(a, b));

/** A birthday of the last few days, while there was no talk on it or since. */
export interface Passed { id: string; name: string; /** "Ravi's birthday" */ title: string; date: string; /** "yesterday", "3 days ago" */ when: string; /** "turned 40" */ years?: string }
export const passedAll = (cards: readonly Card[], today: string): Passed[] =>
  cards.flatMap((c): Passed[] => {
    if (!c.birthday) return [];
    const date = nextYearly(c.birthday, addDays(today, -PASSED_DAYS)), year = yearOf(c.birthday), n = year === undefined ? undefined : Number(date.slice(0, 4)) - year;
    if (date >= today || (c.last && c.last >= date) || (n !== undefined && n < 1)) return [];
    return [{ id: c.id, name: c.name, title: `${c.name}'s birthday`, date, when: agoText(date, today), ...(n ? { years: `turned ${n}` } : {}) }];
  }).sort((a, b) => (a.date === b.date ? byName(a, b) : a.date > b.date ? -1 : 1));

/** A birthday on the person's own page: "14 March 1986, turns 41 in 80 days". */
export function birthdayText(birthday: string, today: string): string {
  const on = nextYearly(birthday, today), year = yearOf(birthday), n = year === undefined ? 0 : Number(on.slice(0, 4)) - year;
  const when = inDays(on, today);
  return `${fullDate(birthday)} · ${n > 0 ? `turns ${n} ${when}` : when}`;
}
/** Where 29 February goes in a year without one, for the form and the person's page. */
export const leapText = (date: string): string => (isLeapDay(date) ? `In a year without a ${fullDate("02-29")} it shows on ${fullDate("02-28")}.` : "");
/** An other date on the person's page: "2 June 2014 · 13 years in 160 days", or only its day once it is past. */
export function otherDateText(d: OtherDate, today: string): string {
  if (!d.yearly) return `${fullDate(d.date)}${d.date >= today ? ` · ${inDays(d.date, today)}` : ""}`;
  const on = yearOf(d.date) !== undefined && d.date > today ? d.date : nextYearly(d.date, today), n = Number(on.slice(0, 4)) - (yearOf(d.date) ?? Number(on.slice(0, 4)));
  return `${fullDate(d.date)} · ${n > 0 ? `${n} ${n === 1 ? "year" : "years"} ${inDays(on, today)}` : inDays(on, today)}`;
}

/** The home screen in one line. */
export function summaryText(coming: readonly Coming[], people: number, hello = 0): string {
  const now = coming.filter((c) => c.days === 0);
  if (now.length === 1 && now[0]) return now[0].kind === "birthday" ? `${now[0].title} is today` : `Today: ${now[0].title}`;
  if (now.length) return `${now.length} dates today`;
  if (coming.length) return `${coming.length} ${coming.length === 1 ? "date" : "dates"} in the next ${COMING_DAYS} days`;
  if (hello) return toGreet(hello);
  return people ? `No birthdays or dates in the next ${COMING_DAYS} days` : "Nobody here yet";
}
const toGreet = (n: number): string => `${n === 1 ? "1 person" : `${n} people`} to say hello to`;

/** The morning reminder: dates and promises for today and tomorrow, and how many people to say hello to. It can be seen by others, so it holds no name. */
export function reminderText(coming: readonly { kind: Coming["kind"] | "promise"; days: number }[], hello: number): string | null {
  const on = (days: number, when: string): string[] => {
    const n = (kind: Coming["kind"] | "promise") => coming.filter((c) => c.days === days && c.kind === kind).length, b = n("birthday"), d = n("date"), p = n("promise");
    const what = [b ? (b === 1 ? "a birthday" : `${b} birthdays`) : "", d ? (d === 1 ? "a date to remember" : `${d} dates to remember`) : "", p ? (p === 1 ? "a promise" : `${p} promises`) : ""].filter(Boolean).join(" and ");
    return what ? [`${what} ${when}`] : [];
  };
  const said = [...on(0, "today"), ...on(1, "tomorrow"), ...(hello ? [toGreet(hello)] : [])].join(", ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : null;
}

/** "last talked 5 weeks ago · every month"; what a row says about talking. */
export const talkFacts = (r: PersonRow): string[] => [r.lastText ?? (r.every ? "no talk noted yet" : ""), r.rhythm ?? ""].filter(Boolean);

// ---------------------------------------------------------------- finding someone

export const wordsOf = (query: string): string[] => fold(query).split(/\s+/).filter(Boolean);
/** Whether every word is in the name, the circles or how they are known. */
export const matches = (r: Pick<PersonRow, "name" | "circles" | "how">, words: readonly string[]): boolean => { const all = fold(`${r.name} ${r.circles?.join(" ") ?? ""} ${r.how ?? ""}`); return words.every((w) => all.includes(w)); };

/** The others whose name holds every word of `name`: someone of exactly that name was taken, and they may have been meant. */
export function alsoCalled<T extends { id: string; name: string }>(people: readonly T[], name: string, taken: string): string[] {
  const words = wordsOf(name);
  return people.filter((p) => { const n = wordsOf(p.name); return p.id !== taken && words.every((w) => n.includes(w)); }).sort(byName).map((p) => p.name).slice(0, 5);
}

/** The person meant by `name`: the exact name, else the only one that holds every word of it. */
export function findByName<T extends { id: string; name: string; circles?: string[]; how?: string }>(people: readonly T[], name: string): T {
  const words = wordsOf(name), q = words.join(" ");
  if (!q) throw problem("Say who, by their name.");
  const exact = people.filter((p) => wordsOf(p.name).join(" ") === q);
  const hits = exact.length ? exact : people.filter((p) => { const n = fold(p.name); return words.every((w) => n.includes(w)); });
  const only = hits[0];
  if (only && hits.length === 1) return only;
  if (!only) throw problem(people.length ? `There is nobody called “${name.trim()}” here.` : "There is nobody here yet. Add someone first.", "not_found");
  const names = hits.slice(0, 5).map((p) => { const by = p.how ?? p.circles?.[0]; return `“${p.name}”${by && exact.length ? ` (${by})` : ""}`; });
  throw problem(`Several people fit “${name.trim()}”: ${names.join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}. Say which one.`, "conflict");
}

/** Every circle in use, the fullest first. */
export function circlesOf(people: readonly Pick<Card, "circles">[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>();
  for (const p of people) for (const c of p.circles ?? []) { const k = c.toLowerCase(), have = all.get(k); if (have) have.count++; else all.set(k, { name: c, count: 1 }); }
  return [...all.values()].sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}
