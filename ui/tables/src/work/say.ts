// A worked-out column as a sentence: "Total is Price times Stock." In parts, each that could be otherwise with its slot, the same way
// a question is said (ask/say.ts). Pure.
import { endsOf, stepOf } from "../ask/say";
import { showDate, showNumber, WEEKDAYS } from "../ask/show";
import type { Column, Filter, Sheet, Term, Test, Work } from "../types";
import { isCol } from "./terms";

export type WorkSlot = "a" | "op" | "b" | "digits" | "col" | "part" | "between" | "test" | "then" | "other";
export interface WorkPart { text: string; slot?: WorkSlot }
type Named = (col: number) => Column | undefined;

export const OPS = { plus: "plus", minus: "minus", times: "times", by: "divided by", of: "of" } as const;
export const PARTS = { month: "month", monthyear: "month and year", year: "year", weekday: "day of the week" } as const;
export const BETWEEN: readonly (readonly [value: string, label: string])[] = [[" ", "a space"], [", ", "a comma"], [" - ", "a dash"], ["", "nothing"]];
export const betweenWords = (s: string): string => BETWEEN.find(([v]) => v === s)?.[1] ?? `“${s}”`;

const clip = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 40 ? `${t.slice(0, 39)}…` : t; };
const nameOf = (c: Column | undefined): string => (c ? clip(c.name) : "a column that was removed");
const plain = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 9 });
export const termWords = (t: Term, column: Named): string => (isCol(t) ? nameOf(column(t.col)) : `${plain(t.n)}${t.percent ? "%" : ""}`);
const or = (all: string[]): string => (all.length > 4 ? `${all.slice(0, 3).join(", ")} or ${all.length - 3} others` : all.length > 1 ? `${all.slice(0, -1).join(", ")} or ${all.at(-1)}` : all[0] ?? "");

/** "is over 100", "is Paid or Done", "is before 1 Mar 2026". */
export function testWords(test: Test, c: Column | undefined): string {
  switch (test.is) {
    case "empty": return "is empty";
    case "filled": return "is filled in";
    case "has": return `contains “${clip(test.text)}”`;
    case "weekday": return `is on a ${or(test.days.map((d) => WEEKDAYS[d]))}`;
    case "any": case "none": return `is ${test.is === "none" ? "not " : ""}${or(test.values.map((v) => (!v.trim() ? "empty" : c?.kind === "number" ? amount(c, Number(v)) : clip(v))))}`;
    default: {
      const { from, to, over, under } = test, date = c?.kind === "date", not = test.is === "outside" ? "not " : "";
      if (date) {
        const day = (ms: number): string => showDate(ms, "day");
        if (from !== undefined && to !== undefined) return to - from < 86_400_000 ? `is ${not}${day(from)}` : `is ${not}from ${day(from)} to ${day(to)}`;
        return from !== undefined ? `is ${not}${day(from)} or later` : `is ${not}before ${day((to ?? 0) + 1)}`;
      }
      const show = (n: number): string => (c ? amount(c, n) : plain(n));
      if (from !== undefined && to !== undefined) return from === to ? `is ${not}${show(from)}` : !over && !under ? `is ${not}from ${show(from)} to ${show(to)}` : `is ${not}${over ? "over" : "at least"} ${show(from)} and ${under ? "under" : "at most"} ${show(to)}`;
      return from !== undefined ? `is ${not}${over ? "over" : "at least"} ${show(from)}` : `is ${not}${under ? "under" : "at most"} ${show(to ?? 0)}`;
    }
  }
}
/** A limit written out whole, in the look of its column. */
const amount = (c: Column, n: number): string => showNumber({ ...c, look: { ...c.look, usual: undefined, decimals: Number.isInteger(n) ? 0 : Math.max(c.look.decimals, String(n).split(".")[1]?.length ?? 0) } }, n);

/** Everything after "Total is ". `rounded`: also how many digits it is rounded to, which only matters where that changes something. */
export function sayWork(w: Work, column: Named, rounded = false): WorkPart[] {
  const name = (c: number): string => nameOf(column(c));
  switch (w.do) {
    case "math": {
      const said: WorkPart[] = [{ text: termWords(w.a, column), slot: "a" }, { text: " " }, { text: OPS[w.op], slot: "op" }, { text: " " }, { text: termWords(w.b, column), slot: "b" }];
      return rounded ? [...said, { text: ", rounded to " }, { text: digitWords(w.digits), slot: "digits" }] : said;
    }
    case "share": return [{ text: name(w.col), slot: "col" }, { text: " as a percentage of the total" }];
    case "days": return [{ text: "the days from " }, { text: name(w.from), slot: "a" }, { text: " to " }, { text: name(w.to), slot: "b" }];
    case "part": return [{ text: "the " }, { text: PARTS[w.part], slot: "part" }, { text: " of " }, { text: name(w.col), slot: "col" }];
    case "join": return [{ text: name(w.a), slot: "a" }, { text: " and " }, { text: name(w.b), slot: "b" }, { text: " with " }, { text: betweenWords(w.between), slot: "between" }, { text: " between" }];
    case "word": return [{ text: "the " }, { text: `${w.which} word`, slot: "part" }, { text: " of " }, { text: name(w.col), slot: "col" }];
    case "when": return [{ text: clip(w.then) || "nothing", slot: "then" }, { text: " when " }, { text: `${name(w.col)} ${testWords(w.test, column(w.col))}`, slot: "test" }, { text: ", otherwise " }, { text: clip(w.other) || "nothing", slot: "other" }];
  }
}
export const digitWords = (d: number): string => (d === 0 ? "a whole number" : `${d} ${d === 1 ? "decimal" : "decimals"}`);
/** All of it as text. */
export const workWords = (w: Work, column: Named): string => sayWork(w, column).map((p) => p.text).join("");

// ---------------------------------------------------------------------------------------------- conditions, as the panels know them

/** A condition of the rows as a test for "when". Null for one that this column cannot be held against. */
export function testFrom(sheet: Sheet, f: Filter): Test | null {
  const c = sheet.columns[f.column];
  if (!c) return null;
  switch (f.is) {
    case "empty": case "filled": return { is: f.is };
    case "has": return c.kind === "text" && f.text.trim() ? { is: "has", text: f.text.trim() } : null;
    case "weekday": return c.kind === "date" && f.days.length ? { is: "weekday", days: f.days } : null;
    case "any": case "none": {
      if (c.kind === "date") return null;
      if (c.kind === "yesno") { const v = [...new Set(f.values.map((x) => (/^(?:yes|y|true)$/i.test(x.trim()) ? "yes" : /^(?:no|n|false)$/i.test(x.trim()) ? "no" : "")))]; return { is: f.is, values: v }; }
      if (c.kind === "text") return f.values.length ? { is: f.is, values: f.values } : null;
      // Numbers picked from a list are the numbers those cells hold, however they are written.
      const want = new Set(f.values.map((v) => v.trim()).filter(Boolean)), found = new Map<string, string>();
      for (let r = 0; r < sheet.rows && found.size < want.size; r++) { const t = sheet.text(r, f.column).trim(), k = want.has(t) && !found.has(t) ? sheet.key(r, f.column) : null; if (k !== null) found.set(t, String(k)); }
      return found.size ? { is: f.is, values: [...new Set(found.values())] } : null;
    }
    default: {
      if (c.kind !== "number" && c.kind !== "date") return null;
      if (f.from === undefined && f.to === undefined) return null;
      if (c.kind === "date") return { is: f.is, ...(f.from === undefined ? {} : { from: f.from }), ...(f.to === undefined ? {} : { to: f.to }) };
      // "Over 100" is kept as 100.01 in a question, which is asked once. A column lives on, and then 100.005 is over it too.
      const e = endsOf(stepOf(sheet, f.column), f.from, f.to);
      return { is: f.is, ...(e.from === undefined ? {} : { from: e.from }), ...(e.to === undefined ? {} : { to: e.to }), ...(e.over ? { over: true } : {}), ...(e.under ? { under: true } : {}) };
    }
  }
}
/** And back, for the panel that changes it. */
export function filterFrom(sheet: Sheet, column: number, test: Test): Filter {
  if (test.is === "between" || test.is === "outside") {
    const step = stepOf(sheet, column), { over, under, from, to } = test, near = (n: number): number => Math.round(n * 1e9) / 1e9;
    return { column, is: test.is, ...(from === undefined ? {} : { from: over ? near(from + step) : from }), ...(to === undefined ? {} : { to: under ? near(to - step) : to }) };
  }
  if ((test.is === "any" || test.is === "none") && sheet.columns[column]?.kind !== "text") {
    const want = new Set(test.values), values = new Set<string>();
    for (let r = 0; r < sheet.rows; r++) { const k = sheet.key(r, column), as = k === null ? "" : sheet.columns[column]?.kind === "yesno" ? (k ? "yes" : "no") : String(k); if (k !== null && want.has(as)) values.add(sheet.text(r, column).trim()); }
    return { column, is: test.is, values: [...values, ...(want.has("") ? [""] : [])] };
  }
  return { column, ...test } as Filter;
}
