// The one gate a card goes through before it is kept: every field checked, tidied and held to the limits. What cannot be kept
// is refused in a sentence for the person. Nothing here is guessed: an odd phone number or email is kept as it was typed.
import { LIMITS, type Contact, type Detail, type Draft, type KeepUp, type NamedDay, type YearDay } from "../types";
import { isRealDay, readDay } from "./days";
import { fold } from "./keys";

/** Control characters, and the invisible marks a number copied from another app carries. The joiners inside words stay. */
const HIDDEN = /[^\P{Cc}\n]|[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

const unhidden = (s: string): string => s.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\t\v\f]/g, " ").replace(HIDDEN, "");

/** One line: no control characters, and one space between words. */
export const oneLine = (s: string): string => unhidden(s).split(/\s+/).filter(Boolean).join(" ");

/** The lines of an address as one line, with commas between them. */
export const addressLine = (s: string): string =>
  unhidden(s).split("\n").map((line, i, all) => { const text = oneLine(line); return i < all.length - 1 ? text.replace(/,$/, "") : text; }).filter(Boolean).join(", ");

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
/** A value of the thing's own. What it inherits ("constructor") is never read. */
const own = (bag: Bag, key: string): unknown => { const v = Object.hasOwn(bag, key) ? bag[key] : undefined; return v === null ? undefined : v; };

function words(v: unknown, what: string, max: number, tidy: (s: string) => string = oneLine): string {
  if (v === undefined) return "";
  if (typeof v !== "string") throw new Error(`The ${what} is not text.`);
  const text = tidy(v);
  if (text.length > max) throw new Error(`The ${what} is too long. Keep it to ${max.toLocaleString("en")} characters.`);
  return text;
}

function list(v: unknown, many: string, max: number): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`The ${many} are not a list.`);
  if (v.length > max * 50) throw new Error(`Keep at most ${max} ${many}.`);
  return v;
}

function atMost<T>(rows: T[], many: string, max: number): T[] {
  if (rows.length > max) throw new Error(`Keep at most ${max} ${many}.`);
  return rows;
}

/** Two words for one value, as one label: "work, home". The same word twice is said once. */
export function joinLabels(a: string | undefined, b: string | undefined): string | undefined {
  if (!a || !b) return a || b || undefined;
  if (`, ${fold(a)}, `.includes(`, ${fold(b)}, `)) return a;
  const both = `${a}, ${b}`;
  return both.length <= LIMITS.short ? both : a;
}

function details(v: unknown, one: string, many: string, tidy = oneLine): Detail[] {
  const kept = new Map<string, Detail>();
  for (const row of list(v, many, LIMITS.details)) {
    if (!isBag(row)) throw new Error(`One of the ${many} cannot be read.`);
    const value = words(own(row, "value"), one, LIMITS.detail, tidy);
    if (!value) continue;
    const label = joinLabels(kept.get(value)?.label, words(own(row, "label"), `label of the ${one}`, LIMITS.short));
    kept.set(value, label ? { value, label } : { value });
  }
  return atMost([...kept.values()], many, LIMITS.details);
}

function yearDay(v: unknown, what: string): YearDay {
  const { month, day, year } = isBag(v) ? { month: own(v, "month"), day: own(v, "day"), year: own(v, "year") } : { month: 0, day: 0, year: undefined };
  const read: YearDay = { month: Number(month), day: Number(day), ...(year === undefined ? {} : { year: Number(year) }) };
  if (typeof month !== "number" || typeof day !== "number" || (year !== undefined && typeof year !== "number") || !isRealDay(read)) {
    throw new Error(`That ${what} is not a day in the calendar.`);
  }
  return read;
}

function namedDays(v: unknown): NamedDay[] {
  const kept = new Map<string, NamedDay>();
  for (const row of list(v, "days to remember", LIMITS.dates)) {
    const day = yearDay(row, "day to remember");
    const label = words(isBag(row) ? own(row, "label") : undefined, "name of the day", LIMITS.short) || "Date";
    kept.set(`${day.month}-${day.day}-${day.year ?? ""} ${label}`, { ...day, label });
  }
  return atMost([...kept.values()], "days to remember", LIMITS.dates);
}

/** A longest repeat of two years: longer than that is a date, not a habit. */
export const MAX_EVERY_DAYS = 730;

function keepUpOf(v: unknown): KeepUp {
  const bag: Bag = isBag(v) ? v : {};
  const by = own(bag, "by"), last = own(bag, "lastTalked"), every = own(bag, "everyDays");
  if (typeof by !== "string" || !readDay(by)) throw new Error("The day to talk again is not a day in the calendar.");
  if (last !== undefined && (typeof last !== "string" || !readDay(last))) throw new Error("The day you last talked is not a day in the calendar.");
  if (every !== undefined && (typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > MAX_EVERY_DAYS)) {
    throw new Error(`Talk again can repeat every 1 to ${MAX_EVERY_DAYS} days.`);
  }
  return { by, ...(every === undefined ? {} : { everyDays: every }), ...(last === undefined ? {} : { lastTalked: last }) };
}

function fromOf(v: unknown): NonNullable<Contact["from"]> {
  const kind = isBag(v) ? own(v, "kind") : undefined;
  if (kind === "typed") return { kind };
  const name = isBag(v) ? own(v, "name") : undefined;
  if (kind !== "file" || typeof name !== "string") throw new Error("Where this card came from cannot be read.");
  // A long file name is no fault of the person's, so it is cut and not refused.
  return { kind, name: oneLine(name).slice(0, LIMITS.name) };
}

/** One tag as it is kept: one line, without the "#". Empty when there is nothing in it. */
export const cleanTag = (v: unknown): string => words(v, "tag", LIMITS.tag, (s) => oneLine(oneLine(s).replace(/^#+/, "")));

function tagsOf(v: unknown): string[] {
  const kept = new Map<string, string>();
  for (const row of list(v, "tags", LIMITS.tags)) {
    const tag = cleanTag(row);
    if (tag && !kept.has(fold(tag))) kept.set(fold(tag), tag);
  }
  return atMost([...kept.values()], "tags", LIMITS.tags);
}

/** Checks a card and answers a tidy copy, or throws a sentence for the person. Fields it does not know are left behind. */
export function cleanDraft(value: unknown): Draft {
  if (!isBag(value)) throw new Error("That is not a contact.");
  const get = (key: keyof Draft): unknown => own(value, key);
  const emails = details(get("emails"), "email", "emails");
  const phones = details(get("phones"), "phone number", "phone numbers");
  const company = words(get("company"), "company", LIMITS.short);
  const name = words(get("name"), "name", LIMITS.name) || (emails[0]?.value ?? phones[0]?.value ?? company).slice(0, LIMITS.name);
  if (!name) throw new Error("Add a name first.");
  const nickname = words(get("nickname"), "nickname", LIMITS.short);
  const role = words(get("role"), "role", LIMITS.short);
  const about = words(get("about"), "note about them", LIMITS.about, (s) => unhidden(s).trim());
  const birthday = get("birthday"), keepUp = get("keepUp"), starred = get("starred"), from = get("from");
  if (starred !== undefined && typeof starred !== "boolean") throw new Error("The star is either on or off.");
  return {
    name,
    ...(nickname ? { nickname } : {}),
    emails, phones,
    links: details(get("links"), "link", "links"),
    addresses: details(get("addresses"), "address", "addresses", addressLine),
    ...(company ? { company } : {}),
    ...(role ? { role } : {}),
    ...(about ? { about } : {}),
    tags: tagsOf(get("tags")),
    ...(birthday === undefined ? {} : { birthday: yearDay(birthday, "birthday") }),
    dates: namedDays(get("dates")),
    ...(keepUp === undefined ? {} : { keepUp: keepUpOf(keepUp) }),
    ...(starred ? { starred } : {}),
    ...(from === undefined ? {} : { from: fromOf(from) }),
  };
}

export const emptyDraft = (name = ""): Draft => ({ name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [] });

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** "c_" and 16 characters. `random` answers from 0 up to 1, as Math.random does. */
export const newId = (random: () => number): string =>
  `c_${Array.from({ length: 16 }, () => ID_CHARS[Math.min(ID_CHARS.length - 1, Math.floor(random() * ID_CHARS.length))]).join("")}`;
