// What a run wrote in a note, to read under "What this run did" without going to Notes: the note's own lines, made plain (a
// heading, a point, a to-do), without the title that stands above them. Read from the answer the run already keeps; one kept
// only in part (core.ts `slimOutput`) shows nothing. Pure: no DOM, no calls, nothing stored.
import type { RunRecord, StepResult } from "./core";
import { maskSecrets } from "./readable";

export interface WroteLine { kind: "head" | "item" | "todo" | "done" | "text"; text: string; /** How far a point stands in. */ deep?: number }
export interface Wrote { lines: WroteLine[]; /** Added to a note that was there: what is new is at its end. */ added: boolean }

/** How many lines show before "Show all". */
export const WROTE_FIRST = 10;
/** One more is shown rather than hidden behind a button that is as tall. */
const SPARE = 2;
const LINES_MAX = 400;

const WRITES: ReadonlySet<string> = new Set(["notes.create.v1", "notes.append.v1"]);
const HEAD = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const TODO = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A line's words: a link by its name, no marks for bold or code. */
const words = (s: string): string => s.replace(/!?\[([^\]]*)\]\([^()\s]*(?:\([^()]*\)[^()\s]*)*\)/g, "$1").replace(/(\*\*|__|`)(?=\S)(.+?)\1/g, "$2").trim();
const deepOf = (indent: string): { deep?: number } => { const n = Math.min(3, Math.floor(indent.replace(/\t/g, "  ").length / 2)); return n ? { deep: n } : {}; };

function lineOf(raw: string): WroteLine | null {
  const todo = TODO.exec(raw), head = HEAD.exec(raw), item = ITEM.exec(raw);
  const line: WroteLine = todo ? { kind: todo[2] === " " ? "todo" : "done", text: words(todo[3] ?? ""), ...deepOf(todo[1] ?? "") }
    : head ? { kind: "head", text: words(head[1] ?? "") }
    : item ? { kind: "item", text: words(item[2] ?? ""), ...deepOf(item[1] ?? "") }
    : { kind: "text", text: words(raw) };
  return line.text ? line : null;
}

/** What this step of the run wrote, or null: it wrote no note, it was taken back, or its text is not here to read. */
export function wroteOf(run: Pick<RunRecord, "steps" | "undone">, step: number): Wrote | null {
  const s: StepResult | undefined = run.steps[step];
  if (s?.status !== "ok" || !WRITES.has(s.action) || run.undone?.steps.includes(step) || !isObj(s.output) || !isObj(s.output.note)) return null;
  const { text, title } = s.output.note;
  if (typeof text !== "string") return null;
  const lines = maskSecrets(text).split(/\r?\n/).slice(0, LINES_MAX).flatMap((l) => lineOf(l) ?? []);
  if (typeof title === "string" && lines[0]?.text === words(title)) lines.shift();
  return lines.length ? { lines, added: s.action === "notes.append.v1" && s.output.created !== true } : null;
}

/** The lines at rest: the first of a new note, the last of one that was added to, and how many are not among them. */
export function atRest({ lines, added }: Wrote): { lines: WroteLine[]; left: number } {
  if (lines.length <= WROTE_FIRST + SPARE) return { lines, left: 0 };
  return { lines: added ? lines.slice(-WROTE_FIRST) : lines.slice(0, WROTE_FIRST), left: lines.length - WROTE_FIRST };
}
