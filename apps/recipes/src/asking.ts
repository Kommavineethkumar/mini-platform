// A run gets to a question (question.ts): what is asked with what the steps before it found, and what the person's answer
// gives the steps after it. Pure; the run is worker.ts, the wait waitingRuns.ts.
import { type RecipeStep, type StepResult, lookup, render, slimOutput } from "./core";
import { safeOutput } from "./keepSafe";
import { secretInput, secretValue } from "./lastAnswers";
import { QUESTION, type QuestionInput, type QuestionKind, answerWords, questionName } from "./question";
import { itemTitle, maskSecrets } from "./readable";
import { nameOfItem } from "./runEach";
import { needsRun, stepOfPath, wholePath } from "./stepEach";

/** The most choices one question shows. */
export const MAX_CHOICES = 200;
/** The longest answer in words, as for a recipe's own inputs. */
export const MAX_ANSWER = 4000;
const MAX_ASKED = 600;

/** `sub`: what tells two of the same name apart. */
export interface Choice { label: string; sub?: string }
/** A question as it is put to the person. Kept with the run while it waits, so it holds only what is shown. */
export interface Asked {
  /** The step's index. */
  step: number;
  question: string;
  kind: QuestionKind;
  choices?: Choice[];
  /** How many more there were than are shown. */
  more?: number;
  start?: string;
  /** The step (0-based) whose list the choices are. */
  from?: number;
  /** Not a question of the recipe's own: the step itself waits for a yes to run (`askYes`). */
  goAhead?: true;
  /** What that step would be given, as it is shown. */
  given?: unknown;
  /** When it was asked. */
  at: number;
}

const inputOf = (step: Pick<RecipeStep, "input">): QuestionInput => step.input as unknown as QuestionInput;

/** What tells one thing from another of the same name: where it is, or who. */
const SUBS = ["path", "folder", "url", "host", "email", "app", "status"];
function choiceOf(item: unknown, n: number): Choice {
  const label = nameOfItem(item, n);
  const o = typeof item === "object" && item !== null ? item as Record<string, unknown> : {};
  const said = SUBS.map((k) => o[k]).find((v): v is string => typeof v === "string" && v.trim() !== "" && v.trim() !== label);
  const sub = said ? maskSecrets(said.slice(0, 400)).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim() : "";
  return { label, ...(sub ? { sub: sub.length > 90 ? `${sub.slice(0, 89)}…` : sub } : {}) };
}
const listFrom = (from: string, vars: Record<string, unknown>): unknown => { const path = wholePath(from); return path ? lookup(vars, path) : undefined; };

export type Asking =
  | { does: "ask"; asked: Asked }
  /** Nothing to choose from, so there is nothing to ask. */
  | { does: "nothing"; why: string }
  /** The list comes from a step that did not run. */
  | { does: "skip"; why: string }
  | { does: "fail"; why: string };

export function askNow(step: Pick<RecipeStep, "input">, at: number, vars: Record<string, unknown>, before: readonly StepResult[], now: number): Asking {
  const q = inputOf(step);
  const question = render(q.question, vars).replace(/\s+/g, " ").trim();
  const asked: Asked = { step: at, question: (question.length > MAX_ASKED ? `${question.slice(0, MAX_ASKED - 1)}…` : question) || questionName(q.question), kind: q.kind, at: now };
  if (q.kind === "choice") asked.choices = (q.options ?? []).map((label) => ({ label }));
  if (q.kind === "words" && q.start) { const start = render(q.start, vars).trim().slice(0, MAX_ANSWER); if (start) asked.start = start; }
  if (q.kind !== "list") return { does: "ask", asked };
  const from = stepOfPath(wholePath(q.from ?? "") ?? "") ?? 0;
  if (before[from]?.status === "skipped" && !before[from]?.quiet) return { does: "skip", why: needsRun(from + 1) };
  const list = listFrom(q.from ?? "", vars);
  if (!Array.isArray(list)) return { does: "fail", why: "There was no list to choose from. Look at “Choose from” in this question." };
  if (!list.length) return { does: "nothing", why: `step ${from + 1} found nothing to choose from` };
  asked.from = from;
  asked.choices = list.slice(0, MAX_CHOICES).map((x, i) => choiceOf(x, i + 1));
  if (list.length > MAX_CHOICES) asked.more = list.length - MAX_CHOICES;
  return { does: "ask", asked };
}

/** `v` with none of these words in it. */
function cutIn(v: unknown, secrets: readonly string[]): unknown {
  if (!secrets.length) return v;
  if (typeof v === "string") return secrets.reduce((t, x) => t.split(x).join("(hidden)"), v);
  if (Array.isArray(v)) return v.map((x) => cutIn(x, secrets));
  return typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutIn(x, secrets)])) : v;
}

const GIVEN_MAX = 4000;
const NAMES = 10;
/**
 * A run that something started gets to a step the person did not allow it to do alone: one that asks first, or one that reaches
 * outside Mini or deletes in Ask mode. It waits there for a yes to this step, with what it would be given in sight, and nothing
 * more is allowed by it. `list`: what the step goes through, when it goes through one. `secrets`: what the person typed into an
 * input named like one.
 */
export function askYes(name: string, at: number, given: unknown, list: readonly unknown[] | undefined, secrets: readonly string[], now: number): Asked {
  const label = maskSecrets(String(cutIn(name, secrets))).replace(/\s+/g, " ").trim().slice(0, 200) || "this step";
  const each = list ? { "For each of": `${list.slice(0, NAMES).map((x, i) => nameOfItem(x, i + 1)).join(", ")}${list.length > NAMES ? ` and ${list.length - NAMES} more` : ""}` } : {};
  const shows = slimOutput(safeOutput(cutIn({ ...each, ...(typeof given === "object" && given !== null ? given : {}) }, secrets)), GIVEN_MAX);
  return { step: at, question: `Go ahead with “${label}”${list && list.length > 1 ? `, ${list.length} times` : ""}?`, kind: "yesno", goAhead: true, given: shows, at: now };
}

/** A question for a preview: what it asks, and what the person would choose from, as far as that is known. `input`: its input, filled in. */
export function shownQuestion(input: unknown, asked?: Asked): Record<string, unknown> {
  const q = input as QuestionInput;
  return { question: asked?.question ?? q.question, ...(asked?.choices ? { choices: asked.choices.map((c) => c.label) } : { answer: answerWords(q) }) };
}

/** What the person answered: words, the place of a choice (from 0), or yes. */
export interface Answer { text?: string; choice?: number; yes?: boolean }
export interface AnswerOutput { answer: string; picked?: unknown; yes?: boolean }

/** The whole name of a thing picked from a list, for a step that writes it. */
function wholeName(item: unknown, label: string): string {
  if (typeof item === "string" || typeof item === "number") return String(item);
  const key = itemTitle(item)?.key;
  return key ? String((item as Record<string, unknown>)[key]).trim() : label;
}

/** The answer as the step's result, or, in words, why it is not one. */
export function answerOf(step: Pick<RecipeStep, "input">, asked: Asked, given: Answer, vars: Record<string, unknown>): AnswerOutput | string {
  switch (asked.kind) {
    case "yesno": return typeof given.yes === "boolean" ? { answer: given.yes ? "Yes" : "No", yes: given.yes } : "Answer yes or no.";
    case "words": {
      const text = typeof given.text === "string" ? given.text.trim() : "";
      return !text ? "Write an answer first." : text.length > MAX_ANSWER ? `The answer is longer than ${MAX_ANSWER} characters.` : { answer: text };
    }
    default: {
      const n = given.choice, label = Number.isInteger(n) ? asked.choices?.[n as number]?.label : undefined;
      if (label === undefined) return "Choose one first.";
      if (asked.kind === "choice") return { answer: label };
      const list = listFrom(inputOf(step).from ?? "", vars);
      const picked = Array.isArray(list) ? list[n as number] : undefined;
      if (picked === undefined) return "That one is no longer in the list.";
      return { answer: wholeName(picked, label), ...(typeof picked === "object" && picked !== null ? { picked } : {}) };
    }
  }
}

const isSecret = (question: string, answer: string): boolean => secretInput({ name: "answer", label: question }) || secretValue(answer);

/** The question's own line in a run, once answered. An answer that looks like a password is not said back. */
export function answeredStep(asked: Asked, output: AnswerOutput, ms: number): StepResult {
  const said = output.answer.replace(/\s+/g, " ");
  return {
    action: QUESTION, label: questionName(asked.question), status: "ok", output,
    note: asked.kind === "words" && isSecret(asked.question, output.answer) ? "You answered" : `You answered “${said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said}”`,
    ms,
  };
}
/** An answered question as the history keeps it: never an answer that looks like a password. */
export function keptAnswer(s: StepResult): StepResult {
  if (s.action !== QUESTION || s.note !== "You answered") return s;
  return { ...s, output: { answer: "(hidden)" } };
}
