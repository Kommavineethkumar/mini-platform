// `recipes.text.list.v1`: any list as plain Markdown text, one line for each thing, so a recipe can put what one app found into
// a note, a file or a message without an AI model. Pick, sort, group and cut the list here; the words of each line are a
// template: "- {{item.text}} ({{item.note}})".
//
// What a list holds comes from other apps, pages and people: it is data. Each value goes in as one line of text, and one that
// would start a heading, a list item, a quote or a box at the start of a line is escaped, so nothing in it can change the
// shape of the text. Pure: the clock and the time zone are handed in.
import { monthFirst, sayDate, sayDaysOf, SHORT_MONTHS } from "@mini/sdk/days";
import { localParts, lookup } from "./core";
import { itemTitle } from "./readable";

export const LIST_LIMIT = 100;
export const LIST_MOST = 1000;
/** The most a list handed in may hold. */
export const ITEMS_MOST = 20_000;
/** A template cuts what it fills in at 20,000 characters, so the text stays under that and says what it left out. */
export const TEXT_MOST = 18_000;
const VALUE_MOST = 2_000;

export type WhereIs = "some" | "none" | "equals" | "not" | "contains" | "after" | "before";
export interface Where { field: string; is: WhereIs; value?: unknown }
export interface TextListInput {
  items: unknown;
  line?: string;
  groupBy?: string;
  sortBy?: string;
  newestFirst?: boolean;
  limit?: number;
  /** One test, or several that must all fit. */
  where?: Where | Where[];
  empty?: string;
  dateFields?: string[];
  tzOffsetMinutes?: number;
}
export interface TextListOutput { text: string; count: number; shown: number }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const pad = (n: number) => String(n).padStart(2, "0");

// ---------------------------------------------------------------- reading what was given

function itemsOf(raw: unknown): unknown[] {
  let v = raw;
  if (typeof v === "string") {
    if (!v.trim()) return []; // a step before it that had nothing to give
    try { v = JSON.parse(v); } catch { throw bad('"items" must be a list, or the JSON text of one.'); }
  }
  if (v === null) return [];
  if (!Array.isArray(v)) throw bad('"items" must be a list, or the JSON text of one.');
  if (v.length > ITEMS_MOST) throw bad(`"items" holds more than ${ITEMS_MOST.toLocaleString("en-US")} things.`);
  return v;
}

const PATH = /^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/;
/** A field's path, with or without "item." or the braces in front, as people write it. */
function pathOf(raw: unknown, what: string): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const p = typeof raw === "string" ? raw.trim().replace(/^\{\{\s*|\s*\}\}$/g, "").replace(/^item\./, "") : "";
  if (!PATH.test(p) || p.length > 120) throw bad(`"${what}" must be the name of a field, like updatedAt.`);
  return p;
}
const at = (item: unknown, path: string): unknown => (path === "item" ? item : lookup(item as Record<string, unknown>, path));

// ---------------------------------------------------------------- dates

/** A time in milliseconds, and whether the value names only a day (which starts at midnight where the person is). */
function timeOf(v: unknown, tz: number): { ms: number; day: boolean } | undefined {
  if (typeof v === "number") return Number.isFinite(v) && Math.abs(v) < 8.64e15 ? { ms: v, day: false } : undefined;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (/^-?\d{10,16}$/.test(s)) return { ms: Number(s), day: false };
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (day) return { ms: Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])) - tz * 60_000, day: true };
  const full = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (!full) return undefined;
  const wall = Date.UTC(Number(full[1]), Number(full[2]) - 1, Number(full[3]), Number(full[4]), Number(full[5]), Number(full[6] ?? 0));
  const zone = full[7];
  const off = !zone ? tz : /^z$/i.test(zone) ? 0 : (zone.startsWith("-") ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  return { ms: wall - off * 60_000, day: false };
}

/**
 * The start of a thing that also has an end, when both are midnight: it takes whole days, and no time is said. "2 Jan", "2 to 4 Jan",
 * "30 Dec to 2 Jan 2027". Undefined for anything else.
 */
function wholeDays(start: unknown, end: unknown, tz: number, now: number): string | undefined {
  const a = timeOf(start, tz), b = timeOf(end, tz);
  if (!a || !b || a.day || b.day || b.ms <= a.ms) return undefined;
  const midnight = (ms: number) => { const p = localParts(ms, tz); return p.h === 0 && p.min === 0; };
  if (!midnight(a.ms) || !midnight(b.ms)) return undefined;
  const first = shortDate(a.ms, tz, now, true) ?? "", last = shortDate(b.ms - 1, tz, now, true) ?? "";
  if (first === last) return first;
  const p = localParts(a.ms, tz), q = localParts(b.ms - 1, tz);
  const year = q.y === localParts(now, tz).y ? undefined : q.y;
  return p.m === q.m && p.y === q.y ? sayDaysOf(p.d, q.d, SHORT_MONTHS[p.m - 1] ?? "", year) : `${p.y === q.y ? first.replace(/,? \d{4}$/, "") : first} to ${last}`;
}

/** "24 Dec", "24 Dec 14:30", or "Dec 24", "Dec 24, 14:30", and the year when it is another one. */
export function shortDate(v: unknown, tz: number, now: number, dayOnly = false): string | undefined {
  const t = timeOf(v, tz);
  if (!t) return undefined;
  const p = localParts(t.ms, tz);
  const day = sayDate(p.d, SHORT_MONTHS[p.m - 1] ?? "", p.y === localParts(now, tz).y ? undefined : p.y);
  return t.day || dayOnly ? day : `${day}${monthFirst() ? "," : ""} ${pad(p.h)}:${pad(p.min)}`;
}

// ---------------------------------------------------------------- picking and sorting

const some = (v: unknown): boolean => !(v === undefined || v === null || v === false || v === 0 || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length));
const plain = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).trim().toLowerCase();
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

function picker(where: unknown, tz: number): (item: unknown) => boolean {
  if (where === undefined || where === null || where === "") return () => true;
  if (Array.isArray(where)) { const all = where.slice(0, 10).map((w) => picker(w, tz)); return (i) => all.every((fits) => fits(i)); }
  const field = isRecord(where) ? pathOf(where.field, "where.field") : undefined;
  if (!isRecord(where) || !field) throw bad('"where" needs the name of a field, like {"field": "due", "is": "some"}.');
  const { is, value } = where;
  if (is === "some") return (i) => some(at(i, field));
  if (is === "none") return (i) => !some(at(i, field));
  if (is !== "equals" && is !== "not" && is !== "contains" && is !== "after" && is !== "before") throw bad('"where.is" must be some, none, equals, not, contains, after or before.');
  if (value === undefined || value === null || (value === "" && is !== "equals" && is !== "not")) throw bad(`"where" is missing the value to compare with "${field}".`);
  if (is === "equals") { const want = plain(value); return (i) => plain(at(i, field)) === want; }
  if (is === "not") { const other = plain(value); return (i) => plain(at(i, field)) !== other; }
  if (is === "contains") { const want = plain(value); return (i) => { const v = at(i, field); return Array.isArray(v) ? v.some((x) => plain(x) === want) : plain(v).includes(want); }; }
  // Dates against dates (a time in milliseconds and "2026-12-24" compare too), else numbers. A thing without one is left out.
  const wantTime = timeOf(value, tz)?.ms;
  const wantNum = num(value);
  return (i) => {
    const v = at(i, field);
    const a = num(v), b = wantNum;
    const [x, y] = a !== undefined && b !== undefined ? [a, b] : [timeOf(v, tz)?.ms, wantTime];
    return x !== undefined && y !== undefined && (is === "after" ? x > y : x < y);
  };
}

function compare(a: unknown, b: unknown, tz: number): number {
  const x = num(a) ?? timeOf(a, tz)?.ms, y = num(b) ?? timeOf(b, tz)?.ms;
  if (x !== undefined && y !== undefined) return x - y;
  const s = plain(a), t = plain(b);
  return s < t ? -1 : s > t ? 1 : 0;
}
/** The fields that say when something happened, for "newest first" without a field named. */
const WHEN_FIELDS = ["updatedAt", "modifiedAt", "createdAt", "visitedAt", "at", "start", "startsAt", "due", "date", "mtime"];

function sorted(items: unknown[], path: string | undefined, newest: boolean, tz: number): unknown[] {
  const by = path ?? (newest ? WHEN_FIELDS.find((f) => items.some((i) => timeOf(at(i, f), tz))) : undefined);
  if (!by) return items;
  // Things without the field come last either way, and things that are the same stay in the order given.
  return items.map((item, i) => ({ item, i, v: at(item, by) })).sort((a, b) => {
    const x = a.v === undefined || a.v === null || a.v === "", y = b.v === undefined || b.v === null || b.v === "";
    if (x || y) return x && y ? a.i - b.i : x ? 1 : -1;
    return (newest ? -1 : 1) * compare(a.v, b.v, tz) || a.i - b.i;
  }).map((e) => e.item);
}

// ---------------------------------------------------------------- the text

const BREAKS = /[\s\p{Cc}\p{Zl}\p{Zp}]+/gu;
const HIDDEN = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** A value as one line of plain words. */
function words(v: unknown): string {
  const s = v === undefined || v === null ? "" : typeof v === "boolean" ? (v ? "yes" : "no")
    : Array.isArray(v) ? v.slice(0, 50).map(words).filter(Boolean).join(", ")
    : typeof v === "object" ? itemTitle(v)?.title ?? (typeof (v as { text?: unknown }).text === "string" ? (v as { text: string }).text : "")
    : String(v);
  const t = s.slice(0, VALUE_MOST * 2).replace(HIDDEN, "").replace(BREAKS, " ").trim();
  return t.length > VALUE_MOST ? `${t.slice(0, VALUE_MOST - 1).trimEnd()}…` : t;
}

/** Is this the start of a line, or after a mark that a line starts with ("- ", "1. ", "> ", "# ", "- [ ] ")? */
const LINE_START = /^\s*(?:(?:[-*+]|\d{1,9}[.)]|>|#{1,6})\s+)*(?:\[[ xX]\]\s+)?$/;
const MARK = /^(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|>|`{3}|~{3}|\[[ xX]?\]|[-*_=](?=(?:\s*[-*_=])*$)|\|)/;
/** One line of an item's words, with a mark at its start made plain when it stands at the start of a line. */
function safe(text: string, before: string): string {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if (!text || !LINE_START.test(line)) return text;
  return MARK.test(text) ? `\\${text}` : text.replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}

const TEMPLATE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function textList(input: TextListInput | undefined, o: { tz: number; now: number }): TextListOutput {
  const { now } = o;
  const tz = typeof input?.tzOffsetMinutes === "number" && Number.isFinite(input.tzOffsetMinutes) ? Math.max(-840, Math.min(840, Math.round(input.tzOffsetMinutes))) : o.tz;
  if (input?.items === undefined) throw bad('"items" is required: the list to turn into text.');
  const line = input.line === undefined || input.line === "" ? "- {{item}}" : input.line;
  if (typeof line !== "string" || line.length > 2000) throw bad('"line" must be text of at most 2,000 characters, like "- {{item.title}}".');
  const limit = input.limit === undefined || input.limit === null || (input.limit as unknown) === "" ? LIST_LIMIT : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > LIST_MOST) throw bad(`"limit" must be a whole number from 1 to ${LIST_MOST.toLocaleString("en-US")}.`);
  const group = pathOf(input.groupBy, "groupBy");
  const dates = new Set((Array.isArray(input.dateFields) ? input.dateFields : input.dateFields ? [input.dateFields] : []).map((f) => pathOf(f, "dateFields")));
  const newest = input.newestFirst === true || (input.newestFirst as unknown) === "true";
  const found = sorted(itemsOf(input.items).filter(picker(input.where, tz)), pathOf(input.sortBy, "sortBy"), newest, tz);
  if (!found.length) return { text: typeof input.empty === "string" ? input.empty : "", count: 0, shown: 0 };

  const value = (item: unknown, path: string, dayOnly = false) => {
    const v = at(item, path);
    const span = dates.has(path) && !dayOnly && path === "start" ? wholeDays(v, at(item, "end"), tz, now) : undefined;
    return span ?? (dates.has(path) ? shortDate(v, tz, now, dayOnly) : undefined) ?? words(v);
  };
  const lineOf = (item: unknown, n: number): string => {
    let out = "", last = 0;
    for (const m of line.matchAll(TEMPLATE)) {
      out += line.slice(last, m.index);
      last = (m.index ?? 0) + m[0].length;
      const path = m[1] ?? "";
      const said = path === "itemNumber" ? String(n) : path === "item" ? words(item) : path.startsWith("item.") ? value(item, path.slice(5)) : "";
      // "[[{{item.title}}]]" links to a note. A title with brackets of its own, or one that was cut, stands there as plain words:
      // no link finds that note (Notes' own lists do the same).
      if ((!said || /[[\]|]|…$/.test(said)) && out.endsWith("[[") && line.startsWith("]]", last)) { out = out.slice(0, -2); last += 2; }
      out += path === "itemNumber" ? said : safe(said, out);
    }
    return (out + line.slice(last)).trimEnd();
  };

  // Grouped things keep the order they have, each group where its first thing stands; the ones without the field come last.
  const picked = found.slice(0, limit);
  const groups = new Map<string, unknown[]>();
  for (const item of picked) {
    const key = group ? value(item, group, true) : "";
    const list = groups.get(key);
    if (list) list.push(item); else groups.set(key, [item]);
  }
  if (group && groups.size > 1) { const none = groups.get(""); if (none) { groups.delete(""); groups.set("", none); } }
  const parts: string[] = [];
  let size = 0, shown = 0;
  fill: for (const [name, items] of groups) {
    for (const [i, item] of items.entries()) {
      const head = group && i === 0 ? `${parts.length ? "\n" : ""}### ${safe(name || "Other", "### ")}\n\n` : "";
      const next = head + lineOf(item, shown + 1);
      if (shown > 0 && size + next.length > TEXT_MOST) break fill;
      parts.push(next);
      size += next.length + 1;
      shown++;
    }
  }
  // Said when it was cut without being asked to: a list somebody limited to five is what they wanted.
  const left = Math.min(found.length, input.limit ? limit : found.length) - shown;
  if (left > 0) parts.push(`${group ? "\n" : ""}And ${left.toLocaleString("en-US")} more.`);
  return { text: parts.join("\n"), count: found.length, shown };
}
