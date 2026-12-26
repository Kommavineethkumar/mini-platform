// What the command bar worked out lately (state/calc.ts): the question as it was typed and its answer, so a sum of a minute ago is
// one press away and the next one can go on from it. On this device only (localStorage), a short list, for a week. Turned off in
// Settings › General › Your command bar, which also empties it.
import { signal } from "@preact/signals";
import type { CalcResult } from "./calc";

export const ANSWERS_KEY = "mini.palette.answers";
/** Present only while the person has turned the list off. */
export const ANSWERS_OFF_KEY = "mini.palette.answers.off";
export const ANSWERS_MAX = 20;
export const ANSWERS_DAYS = 7;
/** Typed on within this long, a question takes the place of the one it began as: "120 + 4", then "120 + 45". */
const GROWS_MS = 60_000;
const KINDS: ReadonlySet<CalcResult["kind"]> = new Set<CalcResult["kind"]>(["math", "unit", "base", "tz", "date", "share", "span"]);

export interface PastAnswer { q: string; kind: CalcResult["kind"]; display: string; copy: string; /** For a number: what the next sum goes on from. */ value?: number; at: number }

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
function valid(v: unknown): v is PastAnswer {
  if (!v || typeof v !== "object") return false;
  const a = v as Partial<PastAnswer>;
  return text(a.q, 200) && text(a.display, 200) && text(a.copy, 200) && KINDS.has(a.kind as CalcResult["kind"]) && typeof a.at === "number" && Number.isFinite(a.at) && (a.value === undefined || (typeof a.value === "number" && Number.isFinite(a.value)));
}
export const pruneAnswers = (list: readonly unknown[], now: number): PastAnswer[] => list.filter(valid).filter((a) => now - a.at < ANSWERS_DAYS * 86_400_000).slice(0, ANSWERS_MAX);

const plain = (q: string): string => q.trim().replace(/^=\s*/, "").replace(/\s*[=?]+$/, "").replace(/\s+/g, " ");
/** Numbers a sum can go on from. A day, a clock time and a count in a base are not. */
const NUMBER: ReadonlySet<CalcResult["kind"]> = new Set<CalcResult["kind"]>(["math", "share", "base"]);

/** `list` with one more answer first. The same question is there once, and one that was typed on takes the place of its beginning. */
export function withAnswer(list: readonly PastAnswer[], q: string, c: CalcResult, at: number): PastAnswer[] {
  const asked = plain(q), a: PastAnswer = { q: asked, kind: c.kind, display: c.display, copy: c.copy, ...(NUMBER.has(c.kind) ? { value: c.value } : {}), at };
  if (!valid(a)) return [...list];
  const last = list[0], grew = last && at - last.at < GROWS_MS && (asked.startsWith(last.q) || last.q.startsWith(asked)) ? last : undefined;
  return pruneAnswers([a, ...list.filter((x) => x !== grew && x.q.toLowerCase() !== asked.toLowerCase())], at);
}

function read(): PastAnswer[] {
  try { const v = JSON.parse(localStorage.getItem(ANSWERS_KEY) ?? "[]"); return Array.isArray(v) ? pruneAnswers(v, Date.now()) : []; } catch { return []; }
}
const readOn = (): boolean => { try { return localStorage.getItem(ANSWERS_OFF_KEY) === null; } catch { return true; } };

export const pastAnswers = signal<readonly PastAnswer[]>(read());
export const answersOn = signal(readOn());
export function reloadAnswers(): void {
  answersOn.value = readOn();
  const next = answersOn.value ? read() : [];
  if (JSON.stringify(next) !== JSON.stringify(pastAnswers.peek())) pastAnswers.value = next;
}
function write(next: readonly PastAnswer[]): void {
  pastAnswers.value = next;
  try { if (next.length) localStorage.setItem(ANSWERS_KEY, JSON.stringify(next)); else localStorage.removeItem(ANSWERS_KEY); } catch { /* this window still has them */ }
}
export function noteAnswer(q: string, c: CalcResult, now = Date.now()): void { reloadAnswers(); if (answersOn.peek()) write(withAnswer(pastAnswers.peek(), q, c, now)); }
export const forgetAnswer = (a: PastAnswer): void => { reloadAnswers(); write(pastAnswers.peek().filter((x) => x.q !== a.q)); };
export const clearAnswers = (): void => write([]);
export function keepAnswers(on: boolean): void {
  try { if (on) localStorage.removeItem(ANSWERS_OFF_KEY); else localStorage.setItem(ANSWERS_OFF_KEY, "1"); } catch { /* for this window */ }
  answersOn.value = on;
  if (!on) write([]);
}
/** The number the next sum goes on from: the newest answer's, when it is one, for as long as it is likely the one that is meant. */
export const numberBefore = (list: readonly PastAnswer[], now: number): number | undefined => { const a = list.find((x) => x.value !== undefined); return a && now - a.at < 3_600_000 ? a.value : undefined; };
