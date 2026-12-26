// Colour rules: which cells stand out, and how. A rule goes by the value of a cell, or shades a whole column from low to high, or
// draws a bar as long as its number. Every rule also shows without its colour: bold words, a mark, five steps, or the bar's length.
// Pure. A cell is judged by itself when it is drawn, so typing in a long table costs nothing here; only the two ends of a scale are
// looked up in the whole column, and the grid does that when there is a quiet moment (`endsIn`).
import { keysOf, NUMBER, once, showDate, showNumber } from "../ask";
import type { Column, Sheet } from "../types";

export type When =
  | { is: "text" | "has"; text: string }
  | { is: "over"; n: number } | { is: "under"; n: number }
  | { is: "between"; from: number; to: number }
  /** Whole days, in ms. */
  | { is: "before"; day: number } | { is: "after"; day: number }
  | { is: "empty" };
/** How a rule shows without its colour. */
export type Sign = "bold" | "dot" | "up" | "down" | "flag";
export const SIGNS: readonly Sign[] = ["bold", "dot", "up", "down", "flag"];
/** Hues are the kit's eight (--peer-0 to 7), and these say something by themselves. */
export const HUES = 8;
interface Base { id: string; /** The sheet's column. */ col: number; off?: boolean; hue: number }
export type Rule =
  | (Base & { by: "value"; when: When; sign: Sign; /** The whole row is coloured and not just the cell. */ row?: boolean })
  | (Base & { by: "scale"; /** The low end is the strong one. */ turn?: boolean })
  | (Base & { by: "bars" });
export const MOST_RULES = 20;

const DAY = 86_400_000, fold = (s: string): string => s.trim().toLowerCase();

/** Whether a cell is as a rule says. */
export function holds(sheet: Sheet, row: number, col: number, when: When): boolean {
  switch (when.is) {
    case "empty": return !sheet.text(row, col).trim();
    case "text": return !!fold(when.text) && fold(sheet.text(row, col)) === fold(when.text);
    case "has": return !!fold(when.text) && fold(sheet.text(row, col)).includes(fold(when.text));
    default: {
      const k = sheet.key(row, col);
      if (k === null) return false;
      if (when.is === "over") return k > when.n;
      if (when.is === "under") return k < when.n;
      if (when.is === "between") return k >= Math.min(when.from, when.to) && k <= Math.max(when.from, when.to);
      return when.is === "before" ? k < when.day : k >= when.day + DAY;
    }
  }
}

export interface Ends { low: number; high: number }
/** The lowest and the highest of a column, or null when it holds no number. Read once for a sheet. */
export const endsIn = (sheet: Sheet, col: number): Ends | null => once(sheet, `ends:${col}`, () => {
  const { key, state } = keysOf(sheet, col);
  let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
  for (let r = 0; r < key.length; r++) if (state[r] === NUMBER) { const k = key[r] ?? 0; if (k < low) low = k; if (k > high) high = k; }
  return high < low ? null : { low, high };
});

/** What a rule makes of a cell. */
export interface Paint {
  hue?: number;
  /** How strong the colour is, 0 to 1. */
  strength?: number;
  sign?: Sign;
  /** 1 to 5: which fifth of a scale. */
  fifth?: number;
  /** A bar: where it starts and how long it is, as parts of the cell. */
  bar?: { from: number; size: number; hue: number; below: boolean };
}
/** How a cell is painted, or undefined. `ends`: of the columns with a scale or bars, where they are known. */
export function painter(rules: readonly Rule[], ends: ReadonlyMap<number, Ends | null>): ((sheet: Sheet, row: number, col: number) => Paint | undefined) | null {
  const on = rules.filter((r) => !r.off);
  if (!on.length) return null;
  const rowWide = on.some((r) => r.by === "value" && r.row), about = new Set(on.map((r) => r.col));
  return (sheet, row, col) => {
    if (!rowWide && !about.has(col)) return undefined;
    let out: Paint | undefined;
    for (const r of on) {
      if (r.col !== col && !(r.by === "value" && r.row)) continue;
      if (r.by === "value") { if (out?.hue === undefined && holds(sheet, row, r.col, r.when)) out = { ...out, hue: r.hue, strength: 1, ...(r.col === col ? { sign: r.sign } : {}) }; continue; }
      const k = sheet.key(row, col), e = ends.get(col);
      if (k === null || !e) continue;
      if (r.by === "scale") {
        if (out?.hue !== undefined) continue;
        const part = e.high === e.low ? 0.5 : Math.max(0, Math.min(1, (k - e.low) / (e.high - e.low))), much = r.turn ? 1 - part : part;
        out = { ...out, hue: r.hue, strength: 0.08 + 0.92 * much, fifth: Math.min(5, 1 + Math.floor(part * 5)) };
      } else if (!out?.bar) {
        const low = Math.min(0, e.low), span = Math.max(0, e.high) - low || 1, zero = -low / span, size = Math.min(1, Math.abs(k) / span);
        out = { ...out, bar: { from: k < 0 ? Math.max(0, zero - size) : zero, size, hue: r.hue, below: k < 0 } };
      }
    }
    return out;
  };
}

/** What a column's kind can be asked, first the one that is most likely wanted. */
export function waysFor(kind: Column["kind"] | undefined): When["is"][] {
  if (kind === "number") return ["over", "under", "between", "text", "empty"];
  if (kind === "date") return ["before", "after", "text", "empty"];
  return ["text", "has", "empty"];
}
export const WAY_NAMES: Record<When["is"], string> = { text: "is exactly", has: "has the words", over: "is over", under: "is under", between: "is between", before: "is before", after: "is after", empty: "is empty" };

/** Whether a rule says enough to colour anything. */
export const whole = (r: Rule): boolean => r.by !== "value" || r.when.is === "empty" || !("text" in r.when) || !!r.when.text.trim();
/** A rule in words, after the name of its column. */
export function ruleWords(sheet: Sheet, r: Rule): string {
  const c = sheet.columns[r.col], n = (x: number): string => (c?.kind === "number" ? showNumber(c, x) : String(x));
  if (!c) return "";
  if (r.by === "bars") return "Bars as long as the number";
  if (r.by === "scale") return r.turn ? "Shaded, low is strong" : "Shaded, high is strong";
  const w = r.when;
  if (w.is === "empty") return "Is empty";
  switch (w.is) {
    case "text": return `Is “${w.text.trim() || "…"}”`;
    case "has": return `Has “${w.text.trim() || "…"}”`;
    case "between": return `Between ${n(Math.min(w.from, w.to))} and ${n(Math.max(w.from, w.to))}`;
    case "over": return `Over ${n(w.n)}`;
    case "under": return `Under ${n(w.n)}`;
    case "before": return `Before ${showDate(w.day)}`;
    default: return `After ${showDate(w.day)}`;
  }
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** A rule read back from storage, checked. `col`: where its column stands now. */
export function readRule(raw: unknown, col: number): Rule | null {
  const r = rec(raw);
  if (!r || col < 0 || typeof r.id !== "string") return null;
  const base: Base = { id: r.id.slice(0, 24), col, hue: num(r.hue) ? Math.abs(Math.trunc(r.hue)) % HUES : 0, ...(r.off === true ? { off: true } : {}) };
  if (r.by === "bars") return { ...base, by: "bars" };
  if (r.by === "scale") return { ...base, by: "scale", ...(r.turn === true ? { turn: true } : {}) };
  const w = rec(r.when);
  if (r.by !== "value" || !w) return null;
  let when: When;
  if ((w.is === "text" || w.is === "has") && typeof w.text === "string") when = { is: w.is, text: w.text.slice(0, 200) };
  else if ((w.is === "over" || w.is === "under") && num(w.n)) when = { is: w.is, n: w.n };
  else if (w.is === "between" && num(w.from) && num(w.to)) when = { is: "between", from: w.from, to: w.to };
  else if ((w.is === "before" || w.is === "after") && num(w.day)) when = { is: w.is, day: w.day };
  else if (w.is === "empty") when = { is: "empty" };
  else return null;
  return { ...base, by: "value", when, sign: SIGNS.find((s) => s === r.sign) ?? "bold", ...(r.row === true ? { row: true } : {}) };
}
