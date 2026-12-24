// What a recipe's run made, shared with the team: a title, the recipe's name and a text, each just as the person who shares it saw
// it before it went. Never the run itself: no typed inputs, steps, ids or times. A result is an entry of the shared recipes' room
// (teamRecipes.ts), which an older Recipes leaves out as something it does not know:
//   result~<its own id>~<who shares it>
// Whose it is goes by the portal's word (`entry.by`). What comes back was written by others: it is plain text, checked, cut to
// size and never pressed or run. Pure: nothing here is stored or sent.
import type { CollabEntry } from "@mini/types";
import { isQuestion } from "./question";
import { type RunRecord, stepName } from "./core";
import { type Readable, maskSecrets, readable } from "./readable";
import { seen } from "./recipeFile";
import { keptOutput } from "./runDiff";
import { isRecord, personName } from "./suggestions";

/** The most results one person keeps shared. The one shared first makes room for the next. */
export const RESULTS_MOST = 10;
export const RESULT_TITLE_MOST = 120;
export const RESULT_TEXT_MOST = 12_000;

// ---------------------------------------------------------------- what a run made

export interface StepText { name: string; text: string }
export interface Made {
  /** The agent's answer; for a recipe of steps only, what its last step gave. */
  text: string;
  /** What the other steps gave, which goes along only when the person adds it. */
  steps: StepText[];
}

/** A value as lines of text, as the run shows it: ids and what looks like a secret stay out. */
function plain(n: Readable): string {
  const more = (left: number) => (left > 0 ? [`and ${left} more`] : []);
  switch (n.kind) {
    case "text": return n.text.trim();
    case "time": return new Date(n.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    case "rows": return [...n.rows.flatMap((r) => { const t = r.muted ? "" : plain(r.node); return t ? [`${r.label}:${t.includes("\n") || r.node.kind === "list" ? "\n" : " "}${t}`] : []; }), ...more(n.more)].join("\n");
    case "list": return [...n.items.flatMap((x) => { const t = [x.title ?? "", plain(x.node)].filter(Boolean).join("\n"); return t ? [`- ${t.replace(/\n/g, "\n  ")}`] : []; }), ...more(n.more)].join("\n");
    default: return "";
  }
}

function stepText(output: unknown): string {
  const { value, cut } = keptOutput(output);
  // The start of something that was not a text says nothing to a reader, and could hold what the rest would have hidden.
  if (cut && /^[[{]/.test(String(value))) return "";
  const own = isRecord(value) ? ["text", "markdown", "summary"].map((k) => value[k]).find((v) => typeof v === "string" && v.trim()) : undefined;
  return plain(readable(own ?? value));
}

/** What there is to share of a run, or null when it did not finish or gave nothing to read. */
export function madeBy(run: RunRecord): Made | null {
  if (run.status !== "ok" && run.status !== "partial") return null;
  const steps = run.steps.flatMap((s) => { const text = s.status === "ok" && !isQuestion(s) /* the person’s own answer is nothing it made */ ? cleanText(stepText(s.output)) : ""; return text ? [{ name: cleanLine(maskSecrets(stepName(s))), text }] : []; });
  const text = cleanText(run.text) || steps.pop()?.text;
  return text ? { text, steps } : null;
}

// ---------------------------------------------------------------- the words

/** A text with nothing in it that can't be seen. */
export const cleanText = (v: unknown): string => (typeof v === "string" ? seen(v).trim() : "");
export const cleanLine = (v: unknown): string => (typeof v === "string" ? [...seen(v.slice(0, RESULT_TITLE_MOST * 4)).replace(/\s+/g, " ").trim()].slice(0, RESULT_TITLE_MOST).join("") : "");

/** The line that holds what looks like a password or key, with that hidden; null when there is none. */
export function secretIn(text: string): string | null {
  const masked = maskSecrets(text);
  if (masked === text) return null;
  let at = 0;
  while (at < text.length && text[at] === masked[at]) at++;
  const line = masked.slice(masked.lastIndexOf("\n", at - 1) + 1).split("\n", 1)[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

// ---------------------------------------------------------------- the entries

export interface ResultValue { v: 1; kind: "result"; by: string; title: string; /** The recipe's name. */ recipe: string; text: string; /** The key of the shared recipe it came from, when that is shared. */ from?: string }
/** What goes, besides who shares it. */
export type NewResult = Omit<ResultValue, "v" | "kind" | "by">;

export interface TeamResult extends NewResult {
  /** The entry's id, which Mini and teammates' links name it by too. */
  key: string;
  by: string;
  mine: boolean;
  at: number;
  /** Not at the portal yet. */
  waiting?: true;
}

const ID = /^result~r_[a-z0-9]{1,40}~./;
export const resultId = (id: string, person: string): string => `result~${id}~${person}`;
/** Whose a result is, by its key. */
export const sharerOf = (key: string): string => key.split("~").slice(2).join("~");
export const isResultKey = (key: string): boolean => key.startsWith("result~r_");

/** An entry checked and cleaned, or null for what is not one. */
export function readResult(v: unknown): ResultValue | null {
  if (!isRecord(v) || v.v !== 1 || v.kind !== "result" || typeof v.text !== "string") return null;
  const text = cleanText(v.text.slice(0, RESULT_TEXT_MOST)), recipe = cleanLine(v.recipe);
  if (!text) return null;
  return {
    v: 1, kind: "result", by: personName(v.by) || "A teammate", title: cleanLine(v.title) || recipe || "A result", recipe, text,
    ...(typeof v.from === "string" && /^[a-z0-9-]+~\S{1,200}$/.test(v.from) ? { from: v.from } : {}),
  };
}

/** The results a room holds, newest first. One under someone else's name is not theirs, whoever wrote it. */
export function resultList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): TeamResult[] {
  return entries.flatMap((e): TeamResult[] => {
    const r = ID.test(e.id) && sharerOf(e.id) === e.by ? readResult(e.value) : null;
    if (!r) return [];
    const { v: _v, kind: _k, ...rest } = r;
    return [{ ...rest, key: e.id, mine: e.by === me, at: e.pending ? now : e.at, ...(e.pending ? { waiting: true as const } : {}) }];
  }).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

/** The results shared from one shared recipe, in the order of the list: newest first. */
export const seriesOf = (results: readonly TeamResult[], from: string | undefined): TeamResult[] => (from ? results.filter((r) => r.from === from) : []);

/** The person's own results that one more would take down: the oldest. */
export const makingRoom = (results: readonly TeamResult[]): TeamResult[] => results.filter((r) => r.mine).slice(RESULTS_MOST - 1);
