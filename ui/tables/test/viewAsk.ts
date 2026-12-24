// A small stand-in for `src/ask`, for the tests and the throwaway look page of the drawn parts: enough of the real engine's
// signatures to draw every state, without its reading of plain words. The tests mock "../src/ask" with it, so a change of
// wording in the engine never breaks a test about drawing.
import type { Answer, Column, Every, Filter, Group, Question, RowSort, Sheet } from "../src/types";

export type Part = { text: string; slot?: "measure" | "column" | "by" | "every" | "order" | "top" | { filter: number } };
const DAY = 86_400_000;
const low = (s: string): string => s.trim().toLowerCase();

export function showNumber(column: Column, value: number, _average?: boolean): string {
  const { prefix, suffix, decimals } = column.look;
  return `${value < 0 ? "-" : ""}${prefix}${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
}
export function showDate(ms: number, every: Every = "day"): string {
  const d = new Date(ms), y = d.getUTCFullYear(), month = d.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  if (every === "year") return String(y);
  if (every === "quarter") return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${y}`;
  if (every === "month") return `${month} ${y}`;
  return `${every === "week" ? "Week of " : ""}${d.getUTCDate()} ${month} ${y}`;
}
const start = (ms: number, every: Every): number => {
  const d = new Date(ms), y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (every === "year") return Date.UTC(y, 0, 1);
  if (every === "quarter") return Date.UTC(y, m - (m % 3), 1);
  if (every === "month") return Date.UTC(y, m, 1);
  const day = Math.floor(ms / DAY);
  return (every === "week" ? day - ((day + 3) % 7) : day) * DAY;
};

function holds(sheet: Sheet, row: number, f: Filter): boolean {
  const text = sheet.text(row, f.column), key = sheet.key(row, f.column);
  if (f.is === "any") return f.values.some((v) => low(v) === low(text));
  if (f.is === "none") return !f.values.some((v) => low(v) === low(text));
  if (f.is === "has") return low(text).includes(low(f.text));
  if (f.is === "empty") return !text.trim();
  if (f.is === "filled") return !!text.trim();
  if (f.is !== "between") return true;
  return key !== null && (f.from === undefined || key >= f.from) && (f.to === undefined || key <= f.to);
}
export function keep(sheet: Sheet, only: readonly Filter[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < sheet.rows; r++) if (only.every((f) => holds(sheet, r, f))) out.push(r);
  return out;
}
export function find(sheet: Sheet, words: string, rows?: readonly number[]): number[] {
  const all = low(words).split(/\s+/).filter(Boolean);
  return (rows ?? keep(sheet, [])).filter((r) => { const line = sheet.columns.map((_, c) => low(sheet.text(r, c))).join(" "); return all.every((w) => line.includes(w)); });
}
export function order(sheet: Sheet, rows: readonly number[], sort: RowSort | null): number[] {
  if (!sort) return [...rows];
  const { column, down } = sort;
  return [...rows].sort((a, b) => {
    const x = sheet.key(a, column), y = sheet.key(b, column);
    const d = x !== null && y !== null ? x - y : x !== null ? -1 : y !== null ? 1 : sheet.text(a, column).localeCompare(sheet.text(b, column));
    return down ? -d : d;
  });
}
export function values(sheet: Sheet, column: number, rows?: readonly number[]): { value: string; count: number }[] {
  const seen = new Map<string, number>();
  for (const r of rows ?? keep(sheet, [])) { const v = sheet.text(r, column); seen.set(v, (seen.get(v) ?? 0) + 1); }
  return [...seen].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function work(sheet: Sheet, q: Question, rows: readonly number[]): number | null {
  if (q.measure.of === "rows") return rows.length;
  const c = q.measure.column;
  if (q.measure.of === "different") return new Set(rows.map((r) => low(sheet.text(r, c))).filter(Boolean)).size;
  const n = rows.map((r) => sheet.key(r, c)).filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (!n.length) return q.measure.of === "sum" ? 0 : null;
  if (q.measure.of === "lowest") return n[0] ?? null;
  if (q.measure.of === "highest") return n[n.length - 1] ?? null;
  if (q.measure.of === "middle") return n[Math.floor(n.length / 2)] ?? null;
  const sum = n.reduce((a, b) => a + b, 0);
  return q.measure.of === "sum" ? sum : sum / n.length;
}
export function answer(sheet: Sheet, question: Question): Answer {
  const q = question, rows = keep(sheet, q.only), m = q.measure;
  const show = (v: number | null): string => {
    if (v === null) return "–";
    const col = m.of === "rows" || m.of === "different" ? undefined : sheet.columns[m.column];
    return !col ? v.toLocaleString("en-US") : col.kind === "date" ? showDate(v) : showNumber(col, v);
  };
  const group = (label: string, list: readonly number[]): Group => { const value = work(sheet, q, list); return { label, value, shown: show(value), rows: list }; };
  let groups: Group[] = [];
  if (q.by) {
    const { column, every } = q.by, col = sheet.columns[column], sets = new Map<string, { at: number; rows: number[] }>();
    const step = every ?? "month";
    for (const r of rows) {
      const key = sheet.key(r, column), text = sheet.text(r, column).trim();
      const label = col?.kind === "date" && key !== null ? showDate(start(key, step), step) : text || `No ${col?.name.toLowerCase()}`;
      const at = col?.kind === "date" && key !== null ? start(key, step) : key ?? Number.MAX_SAFE_INTEGER;
      const g = sets.get(label);
      if (g) g.rows.push(r); else sets.set(label, { at, rows: [r] });
    }
    const list = [...sets].map(([label, g]) => ({ ...group(label, g.rows), at: g.at }));
    const how = q.order ?? (col?.kind === "date" ? "own" : "most");
    list.sort((a, b) => (how === "own" ? a.at - b.at || a.label.localeCompare(b.label) : ((b.value ?? -Infinity) - (a.value ?? -Infinity)) * (how === "most" ? 1 : -1)));
    groups = list.map(({ at: _, ...g }) => g);
    if (q.top && groups.length > q.top) groups = [...groups.slice(0, q.top), { ...group("Everything else", groups.slice(q.top).flatMap((g) => g.rows)), rest: true }];
  }
  let empty = 0, other = 0;
  if (m.of !== "rows" && m.of !== "different") for (const r of rows) if (sheet.key(r, m.column) === null) { if (sheet.text(r, m.column).trim()) other++; else empty++; }
  return { question: q, all: group("All rows", rows), groups, rows, left: { empty, other } };
}

const MEASURE = { sum: "Add up", average: "Average", middle: "Middle value of", lowest: "Lowest", highest: "Highest", different: "Count the different" } as const;
export function say(sheet: Sheet, q: Question): Part[] {
  const name = (c: number): string => sheet.columns[c]?.name ?? "";
  const out: Part[] = q.measure.of === "rows" ? [{ text: "Count the rows", slot: "measure" }]
    : [{ text: MEASURE[q.measure.of], slot: "measure" }, { text: " " }, { text: name(q.measure.column), slot: "column" }];
  if (q.by?.every) out.push({ text: " for each " }, { text: q.by.every, slot: "every" }, { text: " of " }, { text: name(q.by.column), slot: "by" });
  else if (q.by) out.push({ text: " for each " }, { text: name(q.by.column), slot: "by" });
  q.only.forEach((f, i) => {
    const show = (v: number | undefined): string => (v === undefined ? "" : sheet.columns[f.column]?.kind === "date" ? showDate(v) : v.toLocaleString("en-US"));
    const list = f.is === "any" || f.is === "none" ? (f.values.length > 3 ? `${f.values.slice(0, 2).join(", ")} or ${f.values.length - 2} more` : f.values.map((v) => v || "empty").join(" or ")) : "";
    const text = f.is === "any" ? `is ${list}` : f.is === "none" ? `is not ${list}` : f.is === "has" ? `contains “${f.text}”` : f.is === "empty" ? "is empty" : f.is === "filled" ? "is filled in" : f.is !== "between" ? f.is
      : f.to === undefined ? `is ${show(f.from)} or more` : f.from === undefined ? `is up to ${show(f.to)}` : `is from ${show(f.from)} to ${show(f.to)}`;
    out.push({ text: i ? " and " : ", only where " }, { text: `${name(f.column)} ${text}`, slot: { filter: i } });
  });
  if (q.by) {
    if (q.order === "most" || q.order === "least") out.push({ text: ", " }, { text: q.order === "most" ? "highest first" : "lowest first", slot: "order" });
    if (q.top) out.push({ text: ", " }, { text: `only the top ${q.top}`, slot: "top" });
  }
  return out;
}
export const sayFilter = (sheet: Sheet, f: Filter): string => say(sheet, { measure: { of: "rows" }, only: [f] }).find((p) => typeof p.slot === "object")?.text ?? "";
export function starters(sheet: Sheet): Question[] {
  const n = sheet.columns.findIndex((c) => c.adds), t = sheet.columns.findIndex((c) => c.kind === "text"), d = sheet.columns.findIndex((c) => c.kind === "date"), out: Question[] = [];
  if (n >= 0 && t >= 0) out.push({ measure: { of: "sum", column: n }, by: { column: t }, only: [], order: "most" });
  if (n >= 0 && d >= 0) out.push({ measure: { of: "sum", column: n }, by: { column: d, every: "month" }, only: [] });
  if (t >= 0) out.push({ measure: { of: "rows" }, by: { column: t }, only: [], order: "most" });
  return out;
}
