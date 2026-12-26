// Rows put under the values of a column: the columns of the board, the headings of the cards. Which values there are, in what order, and
// which rows stand under each. Pure; drawing and moving are the views' own.
import type { Column, Sheet } from "@mini/tables";
import { canMeasure, compareWords, figure, keysOf, OTHER, showNumber, wordsOf } from "@mini/tables/ask";
import { huesAmong } from "../hues";
import { sample } from "./calendar/months";
import { colOf, type Ref, refOf } from "./look";

export interface Lane {
  /** The value without its case and outer spaces; "" for the rows that have none. REST for the values that have no place of their own. */
  key: string;
  /** The value as it is written, and as it is typed into a row that comes here. */
  label: string;
  /** What to call it: the value, or "No Status". */
  name: string;
  /** The rows that are looked at, in their order. */
  rows: number[];
  /** Only for REST: how many values share it. */
  values?: number;
}
export const REST = "\n";
/** So many values get a place of their own; with more, the most common ones do. */
export const MOST = 30;
/** What is kept of an order that was set by hand. */
const KEEP = 40, LONG = 80;
export const foldOf = (s: string): string => s.trim().toLowerCase();

// Well known words in the order they are gone through, so that "Done" does not stand before "Open" because of the alphabet.
const SCALES: readonly (readonly RegExp[])[] = [
  [/^(idea|ideas|backlog|someday|wish ?list|draft|lead)$/, /^(to.?do|todo|open|new|not started|planned|requested|no|applied|received|unpaid)$/, /^(next|ready|scheduled|assigned|accepted|approved|contacted|booked|sent|invited|qualified)$/, /^(in progress|doing|started|active|working on it|ongoing|under way|interview|processing|proposal|negotiation|partly paid)$/, /^(waiting|blocked|on hold|paused|late|overdue|stuck|pending)$/, /^(review|in review|testing|to review|check|shipped|offer)$/, /^(done|complete|completed|closed|finished|resolved|paid|yes|delivered|won|hired|published|confirmed)$/, /^(cancelled|canceled|rejected|declined|lost|archived|refunded|won't do|dropped)$/],
  [/^(urgent|critical|highest|very high)$/, /^high$/, /^(medium|normal|middle|moderate)$/, /^low$/, /^(lowest|very low|none)$/],
  [/^(xxs|extra extra small)$/, /^(xs|extra small)$/, /^(s|small)$/, /^(m|medium)$/, /^(l|large)$/, /^(xl|extra large)$/, /^xxl$/],
];
/** The order values stand in before the person sets one: a known scale, numbered steps by their number, or as they come in the table. */
export function usual(folds: readonly string[]): string[] {
  const out = [...folds];
  for (const scale of SCALES) {
    const at = new Map(out.map((f) => [f, scale.findIndex((x) => x.test(f))])), known = out.filter((f) => (at.get(f) ?? -1) >= 0).length;
    if (known < 2 || known * 2 < out.length) continue;
    // One that is not known stands behind the known one it comes after in the table.
    let last = 0;
    const place = new Map(out.map((f) => { const p = at.get(f) as number; if (p >= 0) last = p; return [f, p >= 0 ? p : last + 0.5]; }));
    return out.sort((a, b) => (place.get(a) as number) - (place.get(b) as number));
  }
  return out.length > 1 && out.every((f) => /\d/.test(f)) ? out.sort(compareWords) : out;
}

/**
 * The rows under each value of a column. `order`: the values as the person has them, also ones no row has now; others stand behind them.
 * A row without a value goes last unless "" has a place in the order.
 */
export function lanesOf(sheet: Sheet, rows: readonly number[], col: number, order: readonly string[] = []): Lane[] {
  const { code, folds, labels, counts } = wordsOf(sheet, col), none = `No ${sheet.columns[col].name}`, there = new Map<string, number>();
  for (let i = 0; i < folds.length; i++) if (counts[i] > 0) there.set(folds[i], i);
  const put = new Map<string, string>();
  for (const label of order.slice(0, KEEP)) { const f = foldOf(label), i = there.get(f); if (!put.has(f)) put.set(f, i === undefined ? label.trim() : labels[i]); }
  const others = [...there.keys()].filter((f) => f && !put.has(f)), room = Math.max(0, MOST - [...put.keys()].filter(Boolean).length);
  // The most common ones where not all have a place; then in the order they are gone through.
  const count = (f: string): number => counts[there.get(f) as number], kept = others.length <= room ? others : [...others].sort((a, b) => count(b) - count(a)).slice(0, room), of = new Set(kept);
  const come = usual(others.filter((f) => of.has(f))), last = [...put.keys()].at(-1) === "";
  const keys = [...put.keys()], all = last ? [...keys.slice(0, -1), ...come, ""] : [...keys, ...come, ...(there.has("") && !put.has("") ? [""] : [])];
  const lanes: Lane[] = all.map((key) => { const i = there.get(key), label = key ? (i === undefined ? put.get(key) ?? key : labels[i]) : ""; return { key, label, name: label || none, rows: [] }; });
  if (kept.length < others.length) lanes.push({ key: REST, label: "", name: "Everything else", rows: [], values: others.length - kept.length });
  const rest = lanes.length - 1, place = new Int32Array(folds.length).fill(rest);
  lanes.forEach((l, n) => { const i = there.get(l.key); if (i !== undefined) place[i] = n; });
  for (const r of rows) lanes[place[code[r]]].rows.push(r);
  return lanes;
}

/** The colours of the values that stand here, an emptied one among them, so that none changes its colour when its last card leaves. */
export const lanesHues = (lanes: readonly Lane[]): ((value: string) => number | null) => huesAmong([...new Set(lanes.filter((l) => l.key && l.key !== REST).map((l) => l.key))]);

// ---- the figure on top of them -------------------------------------------------------------------------------------
export const adding = (c: Column | undefined): c is Column => !!c && canMeasure(c, "sum");
/** What a number column adds up to over some rows, by the same code as every answer. `out`: cells there that are no number. */
export function sumOn(sheet: Sheet, col: number, rows: readonly number[]): { shown: string; out: number } {
  const column = sheet.columns[col], sum = figure(sheet, { of: "sum", column: col }, rows), { state } = keysOf(sheet, col);
  let out = 0;
  for (const r of rows) if (state[r] === OTHER) out++;
  return { shown: sum === null ? "–" : showNumber(column, sum), out };
}

// ---- which column, before the person chose one -----------------------------------------------------------------------
export const sorting = (c: Column | undefined): boolean => !!c && !c.unnamed && (c.kind === "text" || c.kind === "yesno");
export const sortingColumns = (sheet: Pick<Sheet, "columns">): number[] => sheet.columns.flatMap((c, i) => (sorting(c) ? [i] : []));
const FIRST = /\b(status|state|stage|phase|progress|step|done)\b/i, THEN = /\b(type|category|kind|priority|team|group|area|department|owner|assignee|assigned|region|level|label)\b/i;
/** The column whose values sort the rows best: a few of them that come back, in most rows, a name like Status first. -1: none does. */
export function bestLanes(sheet: Sheet): number {
  let best = -1, most = 0;
  for (const i of sortingColumns(sheet)) {
    const { filled, words, length, seen } = sample(sheet, i), { name } = sheet.columns[i], first = FIRST.test(name);
    // A column called Status is one to fill, also while nothing is in it.
    if (first && !filled) { if (most < 1) { most = 1; best = i; } continue; }
    if (!filled || length > 40 || words > MOST || (!first && (words < 2 || filled < words * 1.5))) continue;
    const score = 10 + (first ? 20 : THEN.test(name) ? 8 : 0) + 6 * (filled / seen) + (words >= 2 && words <= 8 ? 4 : words <= 14 ? 2 : 0);
    if (score > most) { most = score; best = i; }
  }
  return best;
}

// ---- what is kept of a column's values ---------------------------------------------------------------------------------
/** The order of a column's values and the ones that are folded away. One entry for each column that was chosen, the last one used first. */
export interface Kept { order: readonly string[]; shut: readonly string[] }
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const entries = (raw: unknown): { by: unknown; order?: unknown; shut?: unknown }[] => (Array.isArray(raw) ? raw.filter((e) => e && typeof e === "object" && "by" in e) : []);
export function keptOf(sheet: Pick<Sheet, "columns">, raw: unknown, col: number): Kept {
  const e = entries(raw).find((x) => colOf(sheet, x.by) === col);
  return { order: words(e?.order), shut: words(e?.shut) };
}
/** The same list with one column's entry changed. */
export function keeping(sheet: Pick<Sheet, "columns">, raw: unknown, col: number, change: Partial<Kept>): { by: Ref; order: string[]; shut: string[] }[] {
  const now = { ...keptOf(sheet, raw, col), ...change }, short = (l: readonly string[]): string[] => l.filter((x) => x.length <= LONG).slice(0, KEEP);
  return [{ by: refOf(sheet, col), order: short(now.order), shut: short(now.shut) }, ...entries(raw).filter((x) => colOf(sheet, x.by) !== col).slice(0, 2) as { by: Ref; order: string[]; shut: string[] }[]];
}
