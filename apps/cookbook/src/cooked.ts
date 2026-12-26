// Each time a dish was cooked, and how it went. Finishing the steps writes one down; the person can add a day by hand. What was
// loved comes first when they look for it, and what they do not want again is not planned for them. Pure.
import { dayInWords, isDay, monthOf } from "./days";
import { counted } from "./sentences";

export const VERDICTS = [{ id: "loved", label: "Loved it" }, { id: "good", label: "Good" }, { id: "no", label: "Not again" }] as const;
export type Verdict = (typeof VERDICTS)[number]["id"];
export const isVerdict = (v: unknown): v is Verdict => VERDICTS.some((x) => x.id === v);
export const verdictText = (v: Verdict | null | undefined): string => VERDICTS.find((x) => x.id === v)?.label ?? "";

/** `name`: the dish as it was called then, so that the day still says something once the dish is deleted. */
export interface Cooked { id: string; dish: string; name: string; date: string; at: number; serves?: number; verdict?: Verdict }
export interface CookedOut { id: string; dish: string; name: string; date: string; when: string; servings: number | null; verdict: Verdict | null }
/** What is known of one dish from the days it was cooked. */
export interface History { times: number; last: string; verdict: Verdict | null }

/** The oldest days are let go past this many. */
export const COOKED_MAX = 1500;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readOne = (v: unknown): Cooked | null => (isObj(v) && typeof v.id === "string" && v.id && typeof v.dish === "string" && typeof v.name === "string" && isDay(v.date)
  ? { id: v.id, dish: v.dish, name: v.name, date: v.date, at: typeof v.at === "number" ? v.at : 0, ...(typeof v.serves === "number" && Number.isInteger(v.serves) && v.serves > 0 ? { serves: v.serves } : {}), ...(isVerdict(v.verdict) ? { verdict: v.verdict } : {}) } : null);

/** The newest day first. */
export const newestFirst = <T extends Pick<Cooked, "date" | "at">>(all: Iterable<T>): T[] => [...all].sort((a, b) => (a.date === b.date ? b.at - a.at : a.date < b.date ? 1 : -1));
export const cookedOut = (c: Cooked, today: string, name = c.name): CookedOut => ({ id: c.id, dish: c.dish, name, date: c.date, when: dayInWords(c.date, today), servings: c.serves ?? null, verdict: c.verdict ?? null });

/** By dish: how often, when last, and what they said the last time they said something. */
export function histories(all: Iterable<Pick<Cooked, "dish" | "date" | "at"> & { verdict?: Verdict | null }>): Map<string, History> {
  const out = new Map<string, History>();
  for (const c of newestFirst(all)) { const h = out.get(c.dish); if (h) { h.times++; h.verdict ??= c.verdict ?? null; } else out.set(c.dish, { times: 1, last: c.date, verdict: c.verdict ?? null }); }
  return out;
}
/** "Cooked 3 times, last on Thursday 3 December" */
export function historyText(h: Pick<History, "times" | "last"> | undefined, today: string): string {
  if (!h) return "";
  const day = dayInWords(h.last, today), on = /^(?:today|tomorrow|yesterday)$/.test(day) ? day : `on ${day}`;
  return h.times === 1 ? `Cooked once, ${on}` : `Cooked ${h.times} times, last ${on}`;
}

export interface Month { month: string; days: CookedOut[] }
export function months(all: readonly CookedOut[]): Month[] {
  const out: Month[] = [];
  for (const c of all) { const month = monthOf(c.date), last = out.at(-1); if (last?.month === month) last.days.push(c); else out.push({ month, days: [c] }); }
  return out;
}
/** The dishes made most often, the ones that were loved first among as many. */
export const mostOften = (all: ReadonlyMap<string, History>, most: number): [string, History][] => [...all].filter(([, h]) => h.times > 1 && h.verdict !== "no").sort(([, a], [, b]) => b.times - a.times || Number(b.verdict === "loved") - Number(a.verdict === "loved") || (a.last < b.last ? 1 : -1)).slice(0, most);
export const timesText = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : counted(n, "time"));
