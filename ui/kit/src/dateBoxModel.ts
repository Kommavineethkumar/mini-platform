// What a date box shows and what it makes of the words typed in it. Pure logic; dateBox.tsx draws the box.
//
// The browser's own date box writes a day in the order of the computer's language, whatever the person chose under "Where you are":
// with India chosen on an American computer it showed 03/04/2027 beside a list that says "4 Mar", and 3/4/2027 typed as it is written
// in India was kept as the 4th of March. So where Mini knows the country, it reads and writes the day itself, in that country's order.

export type DatePart = "day" | "month" | "year";
export interface DateShape { order: readonly DatePart[]; /** What stands between two parts. */ sep: string }

const two = (n: number, width = 2): string => String(n).padStart(width, "0");
const HOLD: Record<DatePart, string> = { day: "DD", month: "MM", year: "YYYY" };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

let kept: { dates: string; shape: DateShape | null } | undefined;
/** How a date is written in figures where the person is, or null where nothing is chosen: then the browser's own box stands. */
export function dateShape(): DateShape | null {
  const home = (globalThis as { miniHome?: { country?: string; dates: string } }).miniHome;
  if (!home?.country) return null;
  if (kept?.dates !== home.dates) {
    let shape: DateShape | null = null;
    try {
      const said = new Intl.DateTimeFormat(home.dates, { day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(new Date(2026, 11, 26));
      const order = said.map((p) => p.type).filter((t): t is DatePart => t === "day" || t === "month" || t === "year");
      const sep = said.find((p) => p.type === "literal")?.value.trim();
      if (order.length === 3) shape = { order, sep: sep && /^[/.-]$/.test(sep) ? sep : "/" };
    } catch { /* an engine that cannot say: its own box stands */ }
    kept = { dates: home.dates, shape };
  }
  return kept?.shape ?? null;
}

const partsOf = (day: string): Record<DatePart, string> | null => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day);
  return m ? { year: m[1] ?? "", month: m[2] ?? "", day: m[3] ?? "" } : null;
};
/** `2027-04-03` as it is written there: "03/04/2027", "04/03/2027", "2027-04-03". */
export function writeDate(day: string, { order, sep }: DateShape): string {
  const p = partsOf(day);
  return p ? order.map((k) => p[k]).join(sep) : "";
}
/** What an empty box says: "DD/MM/YYYY". */
export const dateHold = ({ order, sep }: DateShape): string => order.map((k) => HOLD[k]).join(sep);

/** `empty`; `ok` with the day; `short`, a year of two figures, with the day it most likely is; `half`, not all there yet; `none`, a day that does not exist. */
export interface ReadDate { is: "empty" | "ok" | "short" | "half" | "none"; day?: string }

function made(y: string, m: string, d: string, thisYear: number): ReadDate {
  if (!y || !m || !d || (y.length !== 4 && y.length !== 2)) return { is: "half" };
  let year = Number(y);
  // Two figures: the year with them that is nearest, up to twenty years ahead.
  if (y.length === 2) { year += Math.floor(thisYear / 100) * 100; if (year > thisYear + 20) year -= 100; else if (year <= thisYear - 80) year += 100; }
  const month = Number(m), day = Number(d);
  const at = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000) return { is: "half" };
  if (month < 1 || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return { is: "none" };
  return { is: y.length === 4 ? "ok" : "short", day: `${two(year, 4)}-${two(month)}-${two(day)}` };
}

const BETWEEN = "[\\s/.,-]+";
const YEAR_FIRST = new RegExp(`^(\\d{4})${BETWEEN}(\\d{1,2})${BETWEEN}(\\d{1,2})$`);
const FIGURES = new RegExp(`^(\\d{1,2})${BETWEEN}(\\d{1,2})${BETWEEN}(\\d{1,4})$`);
const DAY_WORD = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?${BETWEEN}([a-z]{3,})${BETWEEN}(\\d{2,4})$`);
const WORD_DAY = new RegExp(`^([a-z]{3,})${BETWEEN}(\\d{1,2})(?:st|nd|rd|th)?${BETWEEN}(\\d{2,4})$`);
const monthNamed = (w: string): string => { const i = FULL.findIndex((m, n) => (w === "sept" ? n === 8 : w === MONTHS[n] || w === m)); return i < 0 ? "" : String(i + 1); };

/** The day the words name, in the order used there. A year written first, and a month by its name, say themselves which is which. */
export function readDate(text: string, { order }: DateShape, now = Date.now()): ReadDate {
  const t = text.replace(/[\u200e\u200f]/g, "").trim().toLowerCase(), thisYear = new Date(now).getFullYear();
  if (!t) return { is: "empty" };
  const first = YEAR_FIRST.exec(t);
  if (first) return made(first[1] ?? "", first[2] ?? "", first[3] ?? "", thisYear);
  const word = DAY_WORD.exec(t), other = word ? null : WORD_DAY.exec(t);
  if (word) return made(word[3] ?? "", monthNamed(word[2] ?? ""), word[1] ?? "", thisYear);
  if (other) return made(other[3] ?? "", monthNamed(other[1] ?? ""), other[2] ?? "", thisYear);
  if (/^\d{8}$/.test(t)) {
    const got: Record<DatePart, string> = { day: "", month: "", year: "" };
    let at = 0;
    for (const k of order) { const n = k === "year" ? 4 : 2; got[k] = t.slice(at, at + n); at += n; }
    return made(got.year, got.month, got.day, thisYear);
  }
  const f = FIGURES.exec(t);
  if (!f) return { is: "half" };
  const [, a = "", b = "", y = ""] = f;
  // Where the year comes first the month is still written before the day.
  return order.indexOf("day") < order.indexOf("month") ? made(y, b, a, thisYear) : made(y, a, b, thisYear);
}

/** Whether no further figure can belong to the part: "4" is a whole month, "1" may be the start of "12". */
function whole(part: string, kind: DatePart | undefined): boolean {
  if (kind === "year") return part.length === 4;
  return part.length === 2 || (part.length === 1 && Number(part) > (kind === "day" ? 3 : 1));
}

export interface Typed { text: string; /** What is selected now, from and to. */ from: number; to: number }

/** Where the parts of a text of three figures stand. */
export function partAt(text: string, caret: number): { index: number; from: number; to: number } {
  let from = 0, index = 0;
  for (;;) {
    const cut = text.slice(from).search(/[/.-]/), to = cut < 0 ? text.length : from + cut;
    if (caret <= to || cut < 0) return { index, from, to };
    from = to + 1; index++;
  }
}

/** One character just typed at `caret - 1`: the mark between two parts comes by itself, and one typed where there is one goes on to the next part. */
export function afterTyping(text: string, caret: number, { order, sep }: DateShape): Typed {
  const as = (t: string, at: number): Typed => ({ text: t, from: at, to: at });
  const ch = text[caret - 1] ?? "";
  if (/[^\d/.\-\s]/.test(text)) return as(text, caret);
  const mark = /[/.-]/.test(ch);
  if (mark && caret === text.length) {
    // "3/4/" already has its mark: the one typed after it is the same one.
    const had = text.slice(0, -1);
    if (!had || /[/.-]$/.test(had) || (had.match(/[/.-]/g)?.length ?? 0) >= 2) return as(had, had.length);
    return as(had + sep, had.length + 1);
  }
  if (mark && (/[/.-]/.test(text[caret] ?? "") || /[/.-]/.test(text[caret - 2] ?? ""))) {
    const without = text.slice(0, caret - 1) + text.slice(caret), next = partAt(without, /[/.-]/.test(text[caret - 2] ?? "") ? caret - 1 : caret);
    return { text: without, from: next.from, to: next.to };
  }
  if (!/\d/.test(ch)) return as(text, caret);
  const at = partAt(text, caret), part = text.slice(at.from, at.to);
  if (caret !== at.to || !whole(part, order[at.index]) || at.index >= 2) return as(text, caret);
  if (at.to === text.length) return as(text + sep, text.length + 1);
  const next = partAt(text, at.to + 1);
  return { text, from: next.from, to: next.to };
}

/** The day with one part one step on or back, as the arrow keys do. A month keeps the day it can: 31 January goes to 28 February. */
export function stepDate(day: string, part: DatePart, by: 1 | -1): string {
  const p = partsOf(day);
  if (!p) return day;
  let y = Number(p.year), m = Number(p.month), d = Number(p.day);
  if (part === "day") { const at = new Date(Date.UTC(y, m - 1, d + by)); return at.toISOString().slice(0, 10); }
  if (part === "month") { m += by; if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; } } else y += by;
  d = Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());
  return y < 1000 || y > 9999 ? day : `${two(y, 4)}-${two(m)}-${two(d)}`;
}
