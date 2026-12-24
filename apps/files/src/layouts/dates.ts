// Folder layouts (Labs): the dates in a folder's name. Finds one, says in which form it is written ("2026", "2026-03", "March 2026"),
// and writes another day the same way. Pure.

export interface Day { y: number; m: number; d: number }
/** How a date is written. `lang` is the language of its month's name, where it has one. */
export interface DateForm { form: string; lang?: string }
export interface FoundDate extends DateForm { at: number; text: string }
interface Months { lang: string; long: string[]; short: string[] }

// yyyy year, NNNN and NN the year after it (2025-26), MM month, MMMM and MMM its name, dd and d day, q quarter. The longer ones first, so
// that a whole date is not read as a year with something behind it.
const FORMS = [
  "yyyy-MM-dd", "yyyy.MM.dd", "yyyy_MM_dd", "yyyy MM dd", "dd-MM-yyyy", "dd.MM.yyyy", "dd_MM_yyyy", "yyyyMMdd",
  "d MMMM yyyy", "d MMM yyyy", "MMMM d, yyyy", "MMMM yyyy", "MMM yyyy", "yyyy MMMM", "yyyy MMM", "yyyy-MMMM", "yyyy-MMM",
  "yyyy-NNNN", "yyyy-MM", "yyyy.MM", "yyyy_MM", "MM-yyyy", "MM.yyyy", "yyyy-NN", "Qq yyyy", "yyyy Qq", "yyyy-Qq", "yyyy",
];
const TOKEN = /yyyy|NNNN|NN|MMMM|MMM|MM|dd|d|q/g;
const two = (n: number) => String(n).padStart(2, "0");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const known = new Map<string, Months>();
function monthsOf(lang: string): Months {
  let got = known.get(lang);
  if (!got) {
    const names = (month: "long" | "short") => {
      const say = new Intl.DateTimeFormat(lang, { month, timeZone: "UTC" });
      return Array.from({ length: 12 }, (_, i) => say.format(Date.UTC(2024, i, 15)));
    };
    try { got = { lang, long: names("long"), short: names("short") }; } catch { got = lang === "en" ? { lang, long: [], short: [] } : { ...monthsOf("en"), lang }; }
    known.set(lang, got);
  }
  return got;
}

/** What a form looks like, with a group for each of its pieces. */
function patternOf(form: string, lang: string): string {
  const names = monthsOf(lang), any = (list: string[]) => list.map(escaped).sort((a, b) => b.length - a.length).join("|");
  let out = "", at = 0;
  for (const token of form.matchAll(TOKEN)) {
    out += escaped(form.slice(at, token.index));
    at = token.index + token[0].length;
    const t = token[0];
    out += t === "yyyy" ? "(?<y>(?:19|20)\\d\\d)" : t === "NNNN" ? "(?<n>(?:19|20)\\d\\d)" : t === "NN" ? "(?<n>\\d\\d)" : t === "MM" ? "(?<m>\\d\\d)" : t === "MMMM" ? `(?<name>${any(names.long)})`
      : t === "MMM" ? `(?<name>${any(names.short)})` : t === "dd" ? "(?<d>\\d\\d)" : t === "d" ? "(?<d>\\d\\d?)" : "(?<q>[1-4])";
  }
  return out + escaped(form.slice(at));
}
const named = (form: string) => form.includes("MMM");
const edges = (form: string, pattern: string) => `(?<!${/^MMM/.test(form) ? "[\\p{L}\\p{N}]" : /^Q/.test(form) ? "[\\p{L}\\p{N}]" : "\\p{N}"})${pattern}(?!${/MMM$/.test(form) ? "[\\p{L}\\p{N}]" : "\\p{N}"})`;

function holds(form: string, g: Record<string, string | undefined>): boolean {
  if (g.m && (Number(g.m) < 1 || Number(g.m) > 12)) return false;
  if (g.d && (Number(g.d) < 1 || Number(g.d) > 31)) return false;
  return !g.n || Number(g.n) === (form.includes("NNNN") ? Number(g.y) + 1 : (Number(g.y) + 1) % 100);
}

/** The dates in `text`, in the order they stand in it. `langs` are the languages a month may be named in. */
export function findDates(text: string, langs: readonly string[] = ["en"]): FoundDate[] {
  const out: FoundDate[] = [];
  for (const form of FORMS) for (const lang of named(form) ? new Set(langs) : ["en"]) {
    for (const hit of text.matchAll(new RegExp(edges(form, patternOf(form, lang)), "giu"))) {
      const to = hit.index + hit[0].length;
      if (!holds(form, hit.groups ?? {}) || out.some((o) => hit.index < o.at + o.text.length && to > o.at)) continue;
      out.push({ at: hit.index, text: hit[0], form, ...(named(form) ? { lang } : {}) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** `day` written in this form. */
export function writeDate({ form, lang }: DateForm, day: Day): string {
  const names = monthsOf(lang ?? "en");
  return form.replace(TOKEN, (t) => t === "yyyy" ? String(day.y) : t === "NNNN" ? String(day.y + 1) : t === "NN" ? two((day.y + 1) % 100) : t === "MMMM" ? names.long[day.m - 1] ?? two(day.m)
    : t === "MMM" ? names.short[day.m - 1] ?? two(day.m) : t === "MM" ? two(day.m) : t === "dd" ? two(day.d) : t === "d" ? String(day.d) : String(Math.ceil(day.m / 3)));
}

const span = ({ form }: DateForm): "day" | "month" | "quarter" | "year" => /d/.test(form) ? "day" : /M/.test(form) ? "month" : /q/.test(form) ? "quarter" : "year";

/** What to call a blank that holds such a date. */
export const dateName = (form: DateForm): string => ({ day: "Date", month: "Month", quarter: "Quarter", year: "Year" })[span(form)];

/** What is offered for it: today in this form, and what comes after it, the next year or month. */
export function offerDates(form: DateForm, today: Day): string[] {
  const kind = span(form), by = kind === "month" ? 1 : kind === "quarter" ? 3 : 0;
  if (kind === "day") {
    const next = new Date(Date.UTC(today.y, today.m - 1, today.d + 1));
    return [writeDate(form, today), writeDate(form, { y: next.getUTCFullYear(), m: next.getUTCMonth() + 1, d: next.getUTCDate() })];
  }
  const m = today.m - 1 + by;
  return [writeDate(form, today), writeDate(form, by ? { y: today.y + Math.floor(m / 12), m: (m % 12) + 1, d: 1 } : { ...today, y: today.y + 1 })];
}

/** A pattern for text in this form, to find what an old name had there. */
export const dateSource = ({ form, lang }: DateForm): string => patternOf(form, lang ?? "en").replace(/\?<\w+>/g, "?:");
export const isForm = (form: unknown): form is string => typeof form === "string" && FORMS.includes(form);
