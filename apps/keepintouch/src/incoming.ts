// Someone read from a file, made to fit what the app keeps: too long a text is cut, what cannot be read is left out, and nobody
// is refused because of one odd field. Pure.
import {
  ADDRESS_MAX, CIRCLE_MAX, CIRCLES_MAX, cleanLabel, cut, DATES_MAX, DETAILS_MAX, EMAIL_MAX, GIFTS_MAX, HOW_MAX, IDEA_MAX, LABEL_MAX, manyLines, NAME_MAX, NOTE_MAX, NOTES_MAX, oneLine, PHONE_MAX, PROMISE_MAX, PROMISES_MAX, SAID_MAX, TALKS_MAX, TITLE_MAX,
  detailsOf, type Detail, type Incoming, type OtherDate, type Person, type PersonFields,
} from "./core";
import { isDay, isEvery, isMonthDay, monthDayOf, yearOf, type Every } from "./days";

/** What a file says, before any of it is trusted. */
export type Raw = { [K in "name" | "how" | "birthday" | "every" | "phone" | "phones" | "email" | "emails" | "address" | "circles" | "dates" | "notes" | "gifts" | "promises" | "talks"]?: unknown };
export type Contact = Incoming & { circles?: string[]; how?: string; birthday?: string; dates?: OtherDate[]; every?: Every; phone?: string; phones?: Detail[]; email?: string; emails?: Detail[]; address?: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? cut(oneLine(v), max) : "");
const items = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const past = (v: unknown, today: string): string | undefined => (isDay(v) && v <= today ? v : undefined);

/** Someone's numbers or addresses in a file: the first one by itself, and all of them when that says more. `one`: from a file with no more than that. */
function details(v: unknown, one: unknown, max: number): { first: string; all: Detail[] | null } {
  const all: Detail[] = [];
  for (const d of [...items(v, 100), ...(Array.isArray(v) ? [] : [{ value: one }])]) {
    const value = isObj(d) ? line(d.value, max) : "", label = isObj(d) ? cut(cleanLabel(line(d.label, 200)), LABEL_MAX) : "", there = all.find((o) => o.value === value);
    if (there) { if (label) there.label ??= label; } else if (value && all.length < DETAILS_MAX) all.push({ value, ...(label ? { label } : {}) });
  }
  return { first: all[0]?.value ?? "", all: all.length > 1 || all[0]?.label ? all : null };
}

/** Null for an entry without a name. */
export function tidy(raw: Raw, today: string): Contact | null {
  const name = line(raw.name, NAME_MAX);
  if (!name) return null;
  const b = raw.birthday, birthday = isMonthDay(b) || past(b, today) ? (b as string) : "";
  const circles = [...new Map(items(raw.circles, 50).map((c) => line(c, CIRCLE_MAX)).filter(Boolean).map((c) => [c.toLowerCase(), c])).values()].slice(0, CIRCLES_MAX);
  const dates = items(raw.dates, DATES_MAX).flatMap((d): OtherDate[] => {
    if (!isObj(d) || !(isDay(d.date) || isMonthDay(d.date))) return [];
    const yearly = d.yearly !== false || yearOf(d.date) === undefined;
    return [{ title: line(d.title, TITLE_MAX) || "Anniversary", date: d.date, yearly }];
  });
  const notes = items(raw.notes, NOTES_MAX).map((n) => (typeof n === "string" ? cut(manyLines(n), NOTE_MAX) : "")).filter(Boolean);
  const gifts = items(raw.gifts, GIFTS_MAX).flatMap((g) => { const idea = isObj(g) ? line(g.idea, IDEA_MAX) : "", given = isObj(g) ? past(g.given, today) : undefined; return idea ? [{ idea, ...(given ? { given } : {}) }] : []; });
  const promises = items(raw.promises, PROMISES_MAX).flatMap((p) => { const text = isObj(p) ? line(p.text, PROMISE_MAX) : "", by = isObj(p) && isDay(p.by) ? p.by : undefined, done = isObj(p) ? past(p.done, today) : undefined; return text ? [{ text, ...(by ? { by } : {}), ...(done ? { done } : {}) }] : []; });
  const talks = items(raw.talks, TALKS_MAX).flatMap((t) => { const date = isObj(t) ? past(t.date, today) : undefined, note = isObj(t) ? line(t.note, SAID_MAX) : ""; return date ? [{ date, ...(note ? { note } : {}) }] : []; });
  const how = line(raw.how, HOW_MAX), phone = details(raw.phones, raw.phone, PHONE_MAX), email = details(raw.emails, raw.email, EMAIL_MAX), address = typeof raw.address === "string" ? cut(manyLines(raw.address), ADDRESS_MAX) : "";
  return {
    name, ...(birthday ? { birthday } : {}), ...(circles.length ? { circles } : {}), ...(how ? { how } : {}), ...(dates.length ? { dates } : {}), ...(isEvery(raw.every) ? { every: raw.every } : {}),
    ...(phone.first ? { phone: phone.first } : {}), ...(phone.all ? { phones: phone.all } : {}), ...(email.first ? { email: email.first } : {}), ...(email.all ? { emails: email.all } : {}), ...(address ? { address } : {}), ...(notes.length ? { notes } : {}), ...(gifts.length ? { gifts } : {}), ...(promises.length ? { promises } : {}), ...(talks.length ? { talks } : {}),
  };
}
/** The digits of a number that count: written with its country or without, it is one. */
const digits = (s: string): string => s.replace(/\D/g, "").replace(/^0+/, "");
const samePhone = (a: string, b: string): boolean => { const [x = "", y = ""] = [digits(a), digits(b)].sort((m, n) => m.length - n.length); return x ? x === y || (x.length >= 7 && y.endsWith(x)) : a === b; };
type Reached = Pick<Person, "birthday" | "dates" | "phone" | "phones" | "email" | "emails" | "address">;
/** What a file knows of somebody who is here already and the app does not: their birthday or its year, other dates, numbers and addresses. Nothing that is there is changed. Null for another person of that name: one with another birthday. */
export function missingFrom(p: Reached, f: Contact): PersonFields | null {
  const out: PersonFields = {}, [mine, theirs] = [p.birthday, f.birthday];
  if (mine && theirs && (monthDayOf(mine) !== monthDayOf(theirs) || (yearOf(mine) ?? yearOf(theirs)) !== (yearOf(theirs) ?? yearOf(mine)))) return null;
  if (theirs && (!mine || (!yearOf(mine) && yearOf(theirs)))) out.birthday = theirs;
  const dates = (f.dates ?? []).filter((d) => !p.dates?.some((x) => monthDayOf(x.date) === monthDayOf(d.date)));
  if (dates.length) out.dates = [...(p.dates ?? []), ...dates].slice(0, DATES_MAX);
  for (const [kind, all, same] of [["phone", "phones", samePhone], ["email", "emails", (a: string, b: string) => a.toLowerCase() === b.toLowerCase()]] as const) {
    const have = detailsOf(p, kind), more = detailsOf(f, kind).filter((d) => !have.some((x) => same(x.value, d.value)));
    if (more.length && have.length < DETAILS_MAX) out[all] = [...have, ...more].slice(0, DETAILS_MAX);
  }
  if (!p.address && f.address) out.address = f.address;
  return out;
}
/** A file's free text as things worth remembering: one for each line. */
export const notesOf = (text: string): string[] => manyLines(text).split("\n").map((l) => l.trim()).filter(Boolean);
