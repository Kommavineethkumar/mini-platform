// "Your own templates" (labs): dates and times in a note's words. Finds them in the styles people write (12 Dec 2026,
// December 12, 12/12/26, 2026-12-12, 2026年12月12日, 14:30), says whether one is a given day, and writes another day the
// same way. Pure: month and weekday names come from Intl, in the person's own language and in English.
import { homeDates } from "@mini/types/region";

export interface Day { y: number; m: number; d: number }
type PartKind = "d" | "m" | "y" | "month" | "weekday" | "suffix";
interface Piece { kind: PartKind; from: number; to: number }
/** A date as it stands in a text: `from`..`to`, the day it names (every way it can be read), and which parts it is made of. */
export interface FoundDate { from: number; to: number; text: string; /** "month" is "December 2026", with no day. */ unit: "day" | "month"; reads: { y?: number; m: number; d?: number; pieces: Piece[] }[] }

interface Names { style: string[]; at: number }
interface Words { months: string[][]; weekdays: string[][]; month: Map<string, Names>; weekday: Map<string, Names>; dmy: RegExp; mdy: RegExp; my: RegExp }

const languages = (): string[] => { try { return [homeDates(), ...(navigator.languages ?? []), navigator.language].filter((l): l is string => !!l); } catch { return []; } };
const known = new Map<string, Words>();
const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
const bare = (s: string) => s.normalize("NFC").replace(/\.$/, "").toLowerCase();

/** The names of months and weekdays in `locales` and in English, and the patterns made of them. */
function wordsFor(locales: readonly string[]): Words {
  const key = locales.join("|"), had = known.get(key);
  if (had) return had;
  const months: string[][] = [], weekdays: string[][] = [];
  const month = new Map<string, Names>(), weekday = new Map<string, Names>();
  const add = (list: string[], all: string[][], map: Map<string, Names>) => {
    // "12月" is a number, not a name; the numeric patterns read it.
    if (list.some((n) => !n || /\d/.test(n))) return;
    const style = list.map((n) => n.normalize("NFC").replace(/\.$/, ""));
    all.push(style);
    style.forEach((n, at) => { if (!map.has(bare(n))) map.set(bare(n), { style, at }); });
  };
  for (const locale of new Set([...locales, "en-US", "en-GB"])) {
    const part = (options: Intl.DateTimeFormatOptions, type: "month" | "weekday", d: Date) => new Intl.DateTimeFormat(locale, options).formatToParts(d).find((p) => p.type === type)?.value ?? "";
    try {
      const year = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 5)), week = Array.from({ length: 7 }, (_, i) => new Date(2026, 1, 1 + i));
      // Beside a day some languages bend the name ("12 декабря"); alone they do not ("декабрь 2026").
      for (const style of ["long", "short"] as const) {
        add(year.map((d) => part({ day: "numeric", month: style }, "month", d)), months, month);
        add(year.map((d) => part({ month: style }, "month", d)), months, month);
        add(week.map((d) => part({ weekday: style }, "weekday", d)), weekdays, weekday);
      }
    } catch { /* a language this browser does not know */ }
  }
  add(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"], months, month);
  const any = (map: Map<string, Names>) => [...map.keys()].sort((a, b) => b.length - a.length).map(plain).join("|");
  const M = `(?<month>${any(month)})\\.?`, W = `(?:(?<weekday>${any(weekday)})\\.?,?[ \\u00a0]+)?`, D = "(?<d>\\d{1,2})(?<suffix>st|nd|rd|th)?\\.?", Y = "(?<y>\\d{4})";
  const L = "(?<![\\p{L}\\p{N}_])", R = "(?![\\p{L}\\p{N}_]|:\\d)", S = "[ \\u00a0]+";
  const re = (s: string) => new RegExp(`${L}${s}${R}`, "giud");
  const made = { months, weekdays, month, weekday,
    dmy: re(`${W}${D}(?:${S}(?:de[ \\u00a0]+)?|-)${M}(?:(?:,?${S}(?:de[ \\u00a0]+)?|-)${Y})?`),
    mdy: re(`${W}${M}${S}${D}(?:,?${S}${Y})?`),
    my: re(`(?<!\\d[ \\u00a0.-]{1,2})${M},?${S}(?:de[ \\u00a0]+)?${Y}`) };
  known.set(key, made);
  return made;
}

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const real = (m: number, d?: number) => m >= 1 && m <= 12 && (d === undefined || (d >= 1 && d <= (DAYS[m - 1] ?? 0)));

const YEAR_FIRST = /(?<![\p{L}\p{N}_./-])(\d{4})([./-])(\d{1,2})\2(\d{1,2})(?![\p{L}\p{N}_]|[./-]\d)/gud;
/** 12/12/26 only with slashes: 10.1.26 is as likely a version. */
const YEAR_LAST = /(?<![\p{L}\p{N}_./-])(\d{1,2})(?:([.-])(\d{1,2})\2(\d{4})|\/(\d{1,2})\/(\d{4}|\d{2}))(?![\p{L}\p{N}_]|[./-]\d)/gud;
const CJK = /(?<!\d)(?:(\d{4})[年년][ \u00a0]*)?(\d{1,2})[月월][ \u00a0]*(\d{1,2})[日일]/gud;

/** Whether a day is written before its month here. */
function dayFirst(locales: readonly string[]): boolean {
  try { return new Intl.DateTimeFormat(locales[0], { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(2026, 11, 31)).findIndex((p) => p.type === "day") <= 0 || !/^en-US|^en$/i.test(locales[0] ?? "en-US"); }
  catch { return false; }
}

/** The dates in one line, in order, never one inside another. */
export function findDates(line: string, locales: readonly string[] = languages()): FoundDate[] {
  if (!/\d/.test(line)) return [];
  const out: FoundDate[] = [];
  const free = (from: number, to: number) => !out.some((o) => from < o.to && to > o.from);
  const span = (m: RegExpMatchArray, i: number): [number, number] => (m as unknown as { indices: [number, number][] }).indices[i] ?? [0, 0];
  const push = (m: RegExpMatchArray, unit: "day" | "month", reads: FoundDate["reads"], text = m[0]) => {
    const from = m.index ?? 0, to = from + text.length;
    if (reads.length && free(from, to)) out.push({ from, to, text, unit, reads });
  };
  const numbered = (m: RegExpMatchArray, y: number | null, mo: number, d: number): FoundDate["reads"][number] | null => {
    const M = Number(m[mo]), D = Number(m[d]);
    if (!real(M, D)) return null;
    const pieces: Piece[] = [[d, "d"], [mo, "m"], ...(y === null || m[y] === undefined ? [] : [[y, "y"]])].map(([i, kind]) => { const [from, to] = span(m, i as number); return { kind: kind as PartKind, from: from - (m.index ?? 0), to: to - (m.index ?? 0) }; });
    const Y = y === null ? undefined : m[y];
    return { m: M, d: D, ...(Y ? { y: Y.length === 2 ? 2000 + Number(Y) : Number(Y) } : {}), pieces: pieces.sort((a, b) => a.from - b.from) };
  };
  const some = <T,>(l: (T | null)[]) => l.filter((x): x is T => x !== null);
  for (const m of line.matchAll(CJK)) push(m, "day", some([numbered(m, m[1] ? 1 : null, 2, 3)]));
  for (const m of line.matchAll(YEAR_FIRST)) push(m, "day", some([numbered(m, 1, 3, 4)]));
  for (const m of line.matchAll(YEAR_LAST)) {
    const second = m[3] === undefined ? 5 : 3, year = m[3] === undefined ? 6 : 4;
    const dm = numbered(m, year, second, 1), md = numbered(m, year, 1, second);
    // The point is day first everywhere it is used; a slash goes by where the person is, and is read both ways.
    push(m, "day", some(m[2] === "." ? [dm] : dayFirst(locales) ? [dm, md] : [md, dm]));
  }
  if (/\p{L}/u.test(line)) {
    const w = wordsFor(locales);
    // A point after a short name is part of it ("14 Jan."). After a whole name or a number it ends the sentence ("on 14 January."),
    // but for Hungarian, which writes "január 14.".
    // "May" is whole: it is so in the list with the long names.
    const whole = (name: string, at: number) => w.months.some((l) => bare(l[at] ?? "") === name && l.some((n) => n.length > 5));
    const own = (last: PartKind | undefined, name: string, at: number) => (last === "month" ? !whole(name, at) : /^hu\b/i.test(locales[0] ?? ""));
    for (const [re, unit] of [[w.dmy, "day"], [w.mdy, "day"], [w.my, "month"]] as const) {
      for (const m of line.matchAll(re)) {
        const g = m.groups ?? {}, at = (m as unknown as { indices: { groups: Record<string, [number, number] | undefined> } }).indices.groups;
        const name = w.month.get(bare(g.month ?? ""));
        if (!name || !real(name.at + 1, g.d ? Number(g.d) : undefined)) continue;
        const pieces = (["weekday", "d", "suffix", "month", "y"] as const).flatMap((kind) => (at[kind] ? [{ kind, from: at[kind][0] - (m.index ?? 0), to: at[kind][1] - (m.index ?? 0) }] : [])).sort((a, b) => a.from - b.from);
        push(m, unit, [{ m: name.at + 1, ...(g.d ? { d: Number(g.d) } : {}), ...(g.y ? { y: Number(g.y) } : {}), pieces }],
          m[0].endsWith(".") && !own(pieces.at(-1)?.kind, bare(g.month ?? ""), name.at) ? m[0].slice(0, -1) : m[0]);
      }
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

export const dayOfTime = (at: number): Day => { const d = new Date(at); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }; };

/** How `f` names `day`, or null when it is another day. */
const readAs = (f: FoundDate, day: Day) => f.reads.find((r) => r.m === day.m && (r.d === undefined || r.d === day.d) && (r.y === undefined || r.y === day.y)) ?? null;
export const isDay = (f: FoundDate, day: Day): boolean => readAs(f, day) !== null;

const like = (was: string, now: string) => (was.length > 1 && was === was.toUpperCase() && was !== was.toLowerCase() ? now.toUpperCase() : was === was.toLowerCase() ? now.toLowerCase() : now);
const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

/** `text`, a date written the way `pieces` say, with each piece now that of `day`. `letters`: DD, MM and YYYY in place of numbers. */
function rewrite(text: string, pieces: readonly Piece[], day: Day, locales: readonly string[], letters: boolean): string {
  const w = wordsFor(locales);
  const numbers = pieces.filter((p) => p.kind === "d" || p.kind === "m").map((p) => text.slice(p.from, p.to));
  // 12/12/26 does not say whether a 5 is written 05: with a word for the month it is not, in numbers alone it is.
  const worded = pieces.some((p) => p.kind === "month"), cjk = /[月월]/.test(text);
  const pad = numbers.some((n) => n.startsWith("0")) || (!worded && !cjk && numbers.every((n) => n.length === 2));
  let out = "", at = 0;
  for (const p of pieces) {
    const was = text.slice(p.from, p.to);
    const num = (n: number, letter: string) => (letters ? letter.repeat(pad ? 2 : 1) : String(n).padStart(pad ? 2 : 1, "0"));
    const now = p.kind === "d" ? num(day.d, "D") : p.kind === "m" ? num(day.m, "M")
      : p.kind === "y" ? (letters ? "Y".repeat(was.length) : String(day.y).slice(-was.length))
      : p.kind === "month" ? like(was, w.month.get(bare(was))?.style[day.m - 1] ?? was)
      : p.kind === "weekday" ? like(was, w.weekday.get(bare(was))?.style[new Date(day.y, day.m - 1, day.d, 12).getDay()] ?? was)
      : like(was, ordinal(day.d));
    out += text.slice(at, p.from) + now;
    at = p.to;
  }
  return out + text.slice(at);
}

/** The day a style is shown with: its number has one digit, so whether a zero goes before it can be seen. */
const SHOWN: Day = { y: 2026, m: 12, d: 5 };
const LETTERS = /^(D{1,2}|M{1,2}|YYYY|YY)([^\p{L}\p{N}]|[年년])[ ]?(D{1,2}|M{1,2})([^\p{L}\p{N}]|[月월])[ ]?(D{1,2}|M{1,2}|YYYY|YY)([日일])?$/u;

/** How the date `f`, which names `day`, is written, in words a person can read: "DD/MM/YY" or "5 December 2026". */
export function styleOf(f: FoundDate, day: Day, locales: readonly string[] = languages()): string {
  const r = readAs(f, day);
  if (!r) return "";
  const worded = r.pieces.some((p) => p.kind === "month");
  return rewrite(f.text, r.pieces, SHOWN, locales, !worded && r.pieces.some((p) => p.kind === "y"));
}

/** `day` written the way `style` (of `styleOf`) shows; null for a style that cannot be read. */
export function writeDay(style: string, day: Day, locales: readonly string[] = languages()): string | null {
  const s = style.trim();
  if (LETTERS.test(s) && new Set(s.replace(/[^DMY]/g, "")).size === 3) {
    return s.replace(/YYYY|YY|DD?|MM?/g, (k) => (k[0] === "Y" ? String(day.y).slice(-k.length) : String(k[0] === "D" ? day.d : day.m).padStart(k.length, "0")));
  }
  // A style kept with the point that ended its sentence is still read.
  const f = findDates(s, locales).find((x) => x.from === 0 && (x.to === s.length || s.slice(x.to) === ".")), r = f?.reads[0];
  return f && r ? rewrite(s, r.pieces, day, locales, false) : null;
}

/** Today in full, in the person's own way of writing it. */
export const dayInFull = (day: Day, locale?: string): string => new Date(day.y, day.m - 1, day.d, 12).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });

const CLOCK = "(?:(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?(?:[ \\u00a0]?[ap]\\.?m\\b\\.?)?|(?:1[0-2]|[1-9])[ \\u00a0]?[ap]m\\b)";
const TIME = new RegExp(`(?<![\\p{L}\\p{N}_:./])${CLOCK}(?:[ \\u00a0]?(?:-|–|to)[ \\u00a0]?${CLOCK})?(?![\\p{L}\\p{N}_]|:\\d)`, "giu");
/** The times of day in one line; "14:30–15:00" is one. */
export const findTimes = (line: string): { from: number; to: number; text: string }[] => (/\d/.test(line) ? [...line.matchAll(TIME)].map((m) => ({ from: m.index ?? 0, to: (m.index ?? 0) + m[0].length, text: m[0] })) : []);
