// "For example: 4 × 12.5 = 50", under a field that is worked out from others (ui/WorkedOut.tsx). The numbers are those of a record the
// person sees in the preview, where one has them; else made up. The sum is done by what the app itself uses (records.ts `work`).
// The examples are read from the app's script as text and never run. Pure: no DOM, no Preact.
import { type AppRecord, RECORD_LIMITS, RECORD_PREFIX, recordTools, type TableField } from "./app/records";
import { isShift } from "./app/worked";
import { type FieldRow, rowFields, rowProblem, type RowSide } from "./fieldRows";

const tools = recordTools(RECORD_LIMITS);
const two = (n: number) => String(n).padStart(2, "0");
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** The plain values of the examples a composed app shows for a table (compose.ts `examples`): numbers, texts and days from today. */
export function examplesIn(html: string, table: string): Record<string, unknown>[] {
  const at = html.indexOf(`TABLES.${table}.examples([`);
  if (at < 0) return [];
  const out: Record<string, unknown>[] = [];
  const PART = /"(?:[^"\\]|\\.)*"|[{}]|\]\);|(\w+): (?:(-?\d+(?:\.\d+)?)(?=\s*[,}])|("(?:[^"\\]|\\.)*")|inDays\((-?\d+)\)|(today)\(\))/g;
  PART.lastIndex = at;
  let deep = 0;
  for (let m = PART.exec(html); m && out.length < 50; m = PART.exec(html)) {
    if (m[0] === "]);") break;
    if (m[0] === "{" && ++deep === 1) out.push({});
    if (m[0] === "}") deep--;
    const r = out.at(-1);
    if (!m[1] || deep !== 1 || !r) continue;
    try { r[m[1]] = m[2] ? Number(m[2]) : m[3] ? JSON.parse(m[3]) : inDays(Number(m[4] ?? 0)); } catch { /* not a plain text */ }
  }
  return out;
}
/** The records of a table in the preview's storage: the rows of a spreadsheet it was made from (keptRows.ts). */
export const examplesOf = (kept: Record<string, unknown> | undefined, table: string): Record<string, unknown>[] =>
  Object.entries(kept ?? {}).filter(([k]) => k.startsWith(`${RECORD_PREFIX}${table}:`)).slice(0, 50).flatMap(([, v]) => {
    try { const r = typeof v === "string" ? JSON.parse(v) : v; return r && typeof r === "object" ? [r as Record<string, unknown>] : []; } catch { return []; }
  });

const MARK = { plus: "+", minus: "−", times: "×", "divided by": "÷", "days after": "days after", "days before": "days before", "months after": "months after", "days until": "", "joined with": "" } as const;

/** The example for one row, or undefined while it cannot be worked out. */
export function workExample(row: FieldRow, rows: readonly FieldRow[], records: readonly Record<string, unknown>[]): string | undefined {
  const w = row.work;
  if (!w || rowProblem({ ...row, label: row.label || "x" }, rows)) return undefined;
  const needs = new Set<string>();
  const look = (r: FieldRow) => { for (const s of [r.work?.a, r.work?.b]) { const f = s && "field" in s && !needs.has(s.field) && rows.find((x) => x.id === s.field); if (f) { needs.add(f.id); look(f); } } };
  look(row);
  const kept = rows.filter((r) => needs.has(r.id) && r.type !== "worked");
  const real = records.find((r) => kept.every((f) => !tools.blank(r[f.id])));
  const some: Record<string, unknown> = {};
  let n = 0;
  for (const f of kept) some[f.id] = real?.[f.id] ?? (f.type === "number" ? (isShift(w.op) ? [14, 4, 3] : [12.5, 4, 3])[n++ % 3] : f.type === "date" ? inDays(10) : f.type === "datetime" ? `${inDays(10)}T09:00` : f.type === "choice" ? f.options?.[0]?.word || f.label : f.type === "email" ? "sam@example.com" : f.type === "url" ? "example.com" : f.label);
  const got = tools.work({ fields: rowFields(rows) as TableField[] }, some as AppRecord) as Record<string, unknown>;
  const day = (v: string) => { const d = new Date(`${v.slice(0, 10)}T12:00`); return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
  const side = (s: RowSide): string => {
    if (!s) return "";
    if ("today" in s) return "today";
    const v = "typed" in s ? Number(s.typed) : got[s.field];
    return tools.blank(v) ? "nothing" : typeof v === "string" && w.op !== "joined with" ? day(v) : String(v);
  };
  const v = got[row.id], why = tools.unworked({ fields: rowFields(rows).map((f) => ({ ...f, label: rows.find((r) => r.id === f.name)?.label.trim() || "It" })) as TableField[] }, some, row.id);
  const out = tools.blank(v) ? `empty${why ? `. ${why}.` : ""}` : isShift(w.op) ? day(String(v)) : w.op === "days until" ? `${v} ${Math.abs(Number(v)) === 1 ? "day" : "days"}` : String(v);
  if (w.op === "joined with") return `For example: ${out}`;
  return `For example: ${w.op === "days until" ? `from ${side(w.a)} to ${side(w.b)}` : `${side(w.a)} ${MARK[w.op]} ${side(w.b)}`} = ${out}`;
}
