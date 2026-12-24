// Make a table from these files (Labs): every day a line of text names, in seven languages. 03/04/2026 is kept as both days it can be;
// which one it is, the other dates of the file and of its neighbours tell. Pure.
import { monthOf, realDay, type Day } from "../inside/dates";
import { fold } from "./paper";

export interface FoundDay { from: number; to: number; /** "2026-04-03", read with the day first where both are possible. */ iso: string; /** The other day it could be. */ swap?: string;
  /** What it says about the way the file writes its dates. */ order?: "day" | "month" }

const SHORT: Record<string, number> = { janv: 1, ene: 1, gen: 1, fevr: 2, fev: 2, feb: 2, febr: 2, marz: 3, mrz: 3, mar: 3, mrt: 3, mars: 3, avr: 4, abr: 4, apr: 4, mai: 5, mag: 5, mei: 5, may: 5, maj: 5, juin: 6, jun: 6, giu: 6, juil: 7, jul: 7, lug: 7, aout: 8, ago: 8, aug: 8, set: 9, sep: 9, sept: 9, out: 10, oct: 10, okt: 10, ott: 10, nov: 11, dez: 12, dec: 12, dic: 12 };
const months = new Map<string, number | undefined>();
function monthNamed(word: string): number | undefined {
  const key = word.toLowerCase();
  if (!months.has(key)) months.set(key, monthOf(key) ?? SHORT[fold(key)]);
  return months.get(key);
}
const iso = ({ y, m, d }: Day) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const year = (text: string) => (text.length === 2 ? 2000 : 0) + Number(text);

const YMD = /(?<![\d.])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/g;
const NUMS = /(?<![\d./-])(\d{1,2})( ?[-/.] ?)(\d{1,2})\2(\d{4}|\d{2})(?![\d/-]|[.,]\d)/g;
const DMY = /(?<![\p{L}\d.,/])(\d{1,2})(?:st|nd|rd|th|er|\.|º|°)?(?: |-| ?\/ ?)?(?:de |of |d')?(\p{L}{3,12})\.?,?(?: |-|\/)?(?:de |del |of )?'?(\d{4}|\d{2})(?![\d\p{L}])/giu;
const MDY = /(?<![\p{L}\d])(\p{L}{3,12})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/gu;

export function daysIn(given: string): FoundDay[] {
  const text = given.replace(/[\u00a0\u202f]/g, " "), out: FoundDay[] = [];
  const add = (m: RegExpMatchArray, day: Day | undefined, more: Partial<FoundDay> = {}) => {
    const from = m.index ?? 0, to = from + m[0].length;
    if (day && !out.some((o) => from < o.to && to > o.from)) out.push({ from, to, iso: iso(day), ...more });
  };
  for (const m of text.matchAll(YMD)) add(m, realDay(Number(m[1]), Number(m[3]), Number(m[4])));
  for (const m of text.matchAll(DMY)) { const month = monthNamed(m[2] ?? ""); if (month) add(m, realDay(year(m[3] ?? ""), month, Number(m[1]))); }
  for (const m of text.matchAll(MDY)) { const month = monthNamed(m[1] ?? ""); if (month) add(m, realDay(Number(m[3]), month, Number(m[2]))); }
  for (const m of text.matchAll(NUMS)) {
    const a = Number(m[1]), b = Number(m[3]), y = year(m[4] ?? ""), dots = m[2]?.includes(".");
    // "1.2.10" is a version, or a section. A short year with points needs two figures each.
    if (dots && m[4]?.length === 2 && ((m[1]?.length ?? 0) < 2 || (m[3]?.length ?? 0) < 2)) continue;
    const day = realDay(y, b, a), month = dots ? undefined : realDay(y, a, b);
    if (day && month && a !== b) add(m, day, { swap: iso(month) });
    else if (day) add(m, day, a > 12 && !dots ? { order: "day" } : {});
    else add(m, month, { order: "month" });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** What a person typed into a date's cell. */
export function typedDay(text: string, monthFirst: boolean): string | undefined {
  const s = text.trim(), all = daysIn(s), [one] = all;
  return one && all.length === 1 && one.from === 0 && one.to === s.length ? (monthFirst && one.swap) || one.iso : undefined;
}
export const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
