// "Ask me a question": a step that stops the run and waits for the person's answer. What such a step holds, checked, and what
// it is called. When a run gets to it is asking.ts; the wait itself is waitingRuns.ts.
//
//   { question: "Save it to which notebook?", kind: "list", from: "{{steps.0.output.notebooks}}" }
//
//   words    what the person types; `start` is there to begin with
//   choice   one of `options`, a list kept with the recipe
//   list     one of the things a step before it found (`from`, one whole template)
//   yesno    yes or no
//
// The answer is the step's result, so later steps use it as they use any other: `{{steps.1.output.answer}}`, and for a thing
// picked from a list also what that thing holds, `{{steps.1.output.picked.id}}`.
// Pure. Nothing is imported from core.ts at run time (core.ts imports this).
import type { RecipeStep, RunRecord } from "./core";
import { stepExtras, stepOfPath, wholePath } from "./stepEach";

/** The step's action. It is a name only: no app provides it, no agent can call it, and it is never on a list of allowed actions. */
export const QUESTION = "recipes.question.v1";
export type QuestionKind = "words" | "choice" | "list" | "yesno";
export interface QuestionInput { question: string; kind: QuestionKind; options?: string[]; from?: string; start?: string }

export const isQuestion = (s: { action: string } | undefined): boolean => s?.action === QUESTION;
export const questionsOf = <S extends { action: string }>(steps: readonly S[]): S[] => steps.filter(isQuestion);

export const MAX_QUESTION = 300;
export const MAX_OPTIONS = 30;
const MAX_OPTION = 200;
const MAX_START = 2000;
const KINDS: readonly QuestionKind[] = ["words", "choice", "list", "yesno"];
const TEMPLATE = /\{\{\s*[a-zA-Z0-9_.]+\s*\}\}/g;
const LIST_PATH = /^steps\.\d{1,2}\.output(?:\.[a-zA-Z0-9_]+)*$/;

export class QuestionError extends Error {
  /** `key`: the field that is wrong. */
  constructor(readonly key: keyof QuestionInput, message: string) { super(message); }
}

/** A question step's input, checked, or a plain reason it can't be used (a `QuestionError`). `at`: the step's index. */
export function cleanQuestion(raw: unknown, at: number): QuestionInput {
  const n = `Step ${at + 1}`;
  const r = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const question = typeof r.question === "string" ? r.question.replace(/\s+/g, " ").trim() : "";
  if (!question) throw new QuestionError("question", `${n} asks you something, so write the question.`);
  if (question.length > MAX_QUESTION) throw new QuestionError("question", `${n}: the question is longer than ${MAX_QUESTION} characters.`);
  const kind = KINDS.includes(r.kind as QuestionKind) ? r.kind as QuestionKind : Array.isArray(r.options) ? "choice" : r.from ? "list" : "words";
  if (kind === "choice") {
    const options = [...new Set((Array.isArray(r.options) ? r.options : []).filter((o) => typeof o === "string" || typeof o === "number").map((o) => String(o).replace(/\s+/g, " ").trim()).filter(Boolean))];
    if (options.length < 2) throw new QuestionError("options", `${n} asks you to choose, so give it at least two choices.`);
    if (options.length > MAX_OPTIONS) throw new QuestionError("options", `${n} has more than ${MAX_OPTIONS} choices.`);
    if (options.some((o) => o.length > MAX_OPTION)) throw new QuestionError("options", `${n} has a choice longer than ${MAX_OPTION} characters.`);
    return { question, kind, options };
  }
  if (kind === "list") {
    const path = typeof r.from === "string" && r.from.length <= 200 ? wholePath(r.from.trim()) : undefined;
    if (!path || !LIST_PATH.test(path)) throw new QuestionError("from", `${n} asks you to choose from a list, so say which: one list a step before it found, like {{steps.0.output.files}}.`);
    const from = stepOfPath(path) ?? 0;
    if (from >= at) throw new QuestionError("from", `${n} asks you to choose from what step ${from + 1} finds, which runs after it. Pick a step before it.`);
    return { question, kind, from: `{{${path}}}` };
  }
  const start = kind === "words" && typeof r.start === "string" ? r.start.trim() : "";
  if (start.length > MAX_START) throw new QuestionError("start", `${n}: what the answer starts with is longer than ${MAX_START} characters.`);
  return { question, kind, ...(start ? { start } : {}) };
}

/** The question as a name for its step: one line, with what is filled in at a run as "…". */
export function questionName(question: string, max = 60): string {
  const t = question.replace(TEMPLATE, "…").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** A question step to keep with a recipe. It is named by its question, and does none of the things that only fit a step that calls an app. */
export function questionStep(s: Record<string, unknown>, at: number): RecipeStep {
  if (s.each !== undefined && s.each !== null && s.each !== "") throw new Error(`Step ${at + 1} asks you a question, which happens once a run, so it can’t go through a list.`);
  const input = cleanQuestion(s.input, at);
  return { action: QUESTION, input: { ...input }, label: questionName(input.question), ...stepExtras({ when: s.when }, at, false) };
}

/** What kind of answer it takes, in words: "Yes or no", "One of: Work, Home". */
export function answerWords(q: QuestionInput): string {
  switch (q.kind) {
    case "yesno": return "Yes or no";
    case "choice": return `One of: ${(q.options ?? []).join(", ")}`;
    case "list": return `One of the things step ${(stepOfPath(wholePath(q.from ?? "") ?? "") ?? 0) + 1} finds`;
    default: return "Words you type";
  }
}

const props = (schema: unknown): Record<string, unknown> => {
  const p = (schema as { properties?: unknown } | null | undefined)?.properties;
  return typeof p === "object" && p !== null ? p as Record<string, unknown> : {};
};
/** What a question step gives, as a schema like the ones the host lists for actions. `output`: what an earlier step says it answers. */
export function answerSchema(input: unknown, output: (step: number) => unknown): unknown {
  const q = (input ?? {}) as Partial<QuestionInput>;
  const answer = { type: "string" };
  if (q.kind === "yesno") return { type: "object", properties: { answer, yes: { type: "boolean" } } };
  const path = q.kind === "list" ? wholePath(q.from ?? "")?.split(".") : undefined;
  const list = path?.length === 4 ? props(output(Number(path[1])))[path[3] ?? ""] as { items?: unknown } | undefined : undefined;
  const picked = props(list?.items);
  return { type: "object", properties: { answer, ...(Object.keys(picked).length ? { picked: { type: "object", properties: picked } } : {}) } };
}

/** How long a run waits for its answer. */
export const WAIT_MS = 24 * 60 * 60_000;
/** Is this kept run one that still waits? */
export const stillWaits = (r: Pick<RunRecord, "status" | "waiting"> | undefined | null, now: number): boolean => r?.status === "waiting" && !!r.waiting && now - r.waiting.at < WAIT_MS;
/** The run of a routine that waits, if any. */
export const waitingIn = (history: readonly RunRecord[] | undefined, now: number): RunRecord | undefined => history?.find((h) => stillWaits(h, now));
/** Opens Recipes at a run's question. */
export const answerParams = (run: Pick<RunRecord, "id" | "routineId">): Record<string, unknown> => ({ ...(run.routineId ? { tab: "routines", routineId: run.routineId } : {}), runId: run.id, answer: true });

/** Why a recipe with a question can't be used somewhere that has nobody to answer. */
export const NOT_IN_NOTES = "asks you a question, and a recipe note can’t stop to ask yet. Keep it as a recipe in Recipes instead";
