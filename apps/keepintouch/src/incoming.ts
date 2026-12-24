// Someone read from a file, made to fit what the app keeps: too long a text is cut, what cannot be read is left out, and nobody
// is refused because of one odd field. Pure.
import {
  ADDRESS_MAX, CIRCLE_MAX, CIRCLES_MAX, cut, DATES_MAX, EMAIL_MAX, GIFTS_MAX, HOW_MAX, IDEA_MAX, manyLines, NAME_MAX, NOTE_MAX, NOTES_MAX, oneLine, PHONE_MAX, PROMISE_MAX, PROMISES_MAX, SAID_MAX, TALKS_MAX, TITLE_MAX,
  type Incoming, type OtherDate,
} from "./core";
import { isDay, isEvery, isMonthDay, yearOf, type Every } from "./days";

/** What a file says, before any of it is trusted. */
export type Raw = { [K in "name" | "how" | "birthday" | "every" | "phone" | "email" | "address" | "circles" | "dates" | "notes" | "gifts" | "promises" | "talks"]?: unknown };
export type Contact = Incoming & { circles?: string[]; how?: string; birthday?: string; dates?: OtherDate[]; every?: Every; phone?: string; email?: string; address?: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? cut(oneLine(v), max) : "");
const items = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const past = (v: unknown, today: string): string | undefined => (isDay(v) && v <= today ? v : undefined);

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
  const how = line(raw.how, HOW_MAX), phone = line(raw.phone, PHONE_MAX), email = line(raw.email, EMAIL_MAX), address = typeof raw.address === "string" ? cut(manyLines(raw.address), ADDRESS_MAX) : "";
  return {
    name, ...(birthday ? { birthday } : {}), ...(circles.length ? { circles } : {}), ...(how ? { how } : {}), ...(dates.length ? { dates } : {}), ...(isEvery(raw.every) ? { every: raw.every } : {}),
    ...(phone ? { phone } : {}), ...(email ? { email } : {}), ...(address ? { address } : {}), ...(notes.length ? { notes } : {}), ...(gifts.length ? { gifts } : {}), ...(promises.length ? { promises } : {}), ...(talks.length ? { talks } : {}),
  };
}
/** A file's free text as things worth remembering: one for each line. */
export const notesOf = (text: string): string[] => manyLines(text).split("\n").map((l) => l.trim()).filter(Boolean);
