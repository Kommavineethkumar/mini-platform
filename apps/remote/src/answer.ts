// What a reading action gave back ("List notes", "Check what Mini takes up"), in lines a person can read: its own words when it has
// some, else the names of what it lists. Nothing of an id or a code is shown. Pure.
import { isObj } from "./model";

export interface Answer { /** What it says, or the names of what it lists. */ lines: string[]; /** How many more there are than `lines`. */ more: number }

/** Lines shown under the action; the rest are in the app. */
export const ANSWER_LINES = 8;
const LINE_MAX = 200;
/** Where actions put their own words, best first. */
const WORDS = ["text", "summary", "message", "markdown", "report", "answer", "note"];
const NAMES = ["title", "name", "label", "text", "summary"];

const said = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const short = (s: string): string => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX - 1).trimEnd()}…` : s);
const first = (o: Record<string, unknown>, keys: readonly string[]): string => { for (const k of keys) { const s = said(o[k]); if (s) return s; } return ""; };
const nameOf = (v: unknown): string => (isObj(v) ? first(v, NAMES) : said(v)).split("\n")[0]?.trim() ?? "";

/** null: nothing in it a person could read, so the tick on the button has to do. */
export function answerOf(output: unknown): Answer | null {
  const words = said(output) || (isObj(output) ? first(output, WORDS) : "");
  if (words) {
    const lines = words.split("\n").map((l) => l.trim()).filter(Boolean);
    return { lines: lines.slice(0, ANSWER_LINES).map(short), more: Math.max(0, lines.length - ANSWER_LINES) };
  }
  const list = Array.isArray(output) ? output : isObj(output) ? Object.values(output).find(Array.isArray) : undefined;
  if (!list) return null;
  if (!list.length) return { lines: ["Nothing there."], more: 0 };
  const names = list.map(nameOf).filter(Boolean);
  return names.length ? { lines: names.slice(0, ANSWER_LINES).map(short), more: Math.max(0, list.length - Math.min(names.length, ANSWER_LINES)) } : null;
}
