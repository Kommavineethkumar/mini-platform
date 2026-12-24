// A work that comes from outside (kept on this device since last time) is only taken when every part of it is as it should be.
import type { Term, Test, Work } from "../types";

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const real = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const col = (n: unknown): n is number => real(n) && Number.isInteger(n) && n >= 0 && n <= 20_000;
const digits = (n: unknown): n is number => real(n) && Number.isInteger(n) && n >= 0 && n <= 9;
const words = (s: unknown, most = 32_000): s is string => typeof s === "string" && s.length <= most;
const one = <T extends string>(v: unknown, ...of: T[]): v is T => of.includes(v as T);

const term = (v: unknown): Term | null => { const t = rec(v); return t && col(t.col) ? { col: t.col } : t && real(t.n) ? { n: t.n, ...(t.percent === true ? { percent: true } : {}) } : null; };
function test(v: unknown): Test | null {
  const t = rec(v);
  if (!t) return null;
  if (one(t.is, "empty", "filled")) return { is: t.is };
  if (one(t.is, "any", "none")) return Array.isArray(t.values) && t.values.length > 0 && t.values.length <= 5_000 && t.values.every((x) => words(x)) ? { is: t.is, values: t.values } : null;
  if (t.is === "has") return words(t.text) ? { is: "has", text: t.text } : null;
  if (t.is === "weekday") return Array.isArray(t.days) && t.days.every((d) => real(d) && Number.isInteger(d) && d >= 0 && d < 7) ? { is: "weekday", days: t.days } : null;
  if (!one(t.is, "between", "outside") || (t.from !== undefined && !real(t.from)) || (t.to !== undefined && !real(t.to))) return null;
  return { is: t.is, ...(real(t.from) ? { from: t.from } : {}), ...(real(t.to) ? { to: t.to } : {}), ...(t.over === true ? { over: true } : {}), ...(t.under === true ? { under: true } : {}) };
}

export function readWork(raw: unknown): Work | null {
  const w = rec(raw);
  switch (w?.do) {
    case "math": { const a = term(w.a), b = term(w.b); return a && b && one(w.op, "plus", "minus", "times", "by", "of") && digits(w.digits) ? { do: "math", op: w.op, a, b, digits: w.digits } : null; }
    case "share": return col(w.col) && digits(w.digits) ? { do: "share", col: w.col, digits: w.digits } : null;
    case "days": return col(w.from) && col(w.to) ? { do: "days", from: w.from, to: w.to } : null;
    case "part": return col(w.col) && one(w.part, "month", "monthyear", "year", "weekday") ? { do: "part", part: w.part, col: w.col } : null;
    case "join": return col(w.a) && col(w.b) && words(w.between, 100) ? { do: "join", a: w.a, b: w.b, between: w.between } : null;
    case "word": return col(w.col) && one(w.which, "first", "last") ? { do: "word", which: w.which, col: w.col } : null;
    case "when": { const t = test(w.test); return col(w.col) && t && words(w.then) && words(w.other) ? { do: "when", col: w.col, test: t, then: w.then, other: w.other } : null; }
    default: return null;
  }
}
