// Steps made for each build (Labs, Builder setting `labsPlanSteps`, off by default; design: docs/design/builder-plan-steps.md).
//
// While Builder writes a new app or a change, the model plans the work itself: how many steps, what each is called, and for
// a new app its name, what it is for and its icon. It says so in the reply it is already writing, on lines Builder takes out
// before the file is used:
//
//   @@STEPS {"name":"Grocery list","for":"Plan the week's shopping","icon":"list","steps":["Lay out the list","Add and tick items"]}
//   @@STEP 1        (where step 1's work begins)
//   …
//   @@STEP 2        (where step 2's work begins; between edit blocks for a change, never inside SEARCH text)
//
// Honesty: only the model's own markers and the text really streamed move the steps on; before the first marker the steps are
// shown as being written together. Mini's own last step ("Try it out") belongs to the engine and moves only when the smoke run
// starts. A plan that is missing or malformed is dropped and the build shows the three steps it always had.
//
// Pure: no DOM, no Preact. The reader is incremental (`stepReader().push(chunk)` scans only the new text), because the engine
// calls it on every streamed chunk.

import { ICONS } from "@mini/kit/src/icons";
import { ICON_ALIASES } from "./app/format";

/** The Builder setting that turns the lab on. */
export const PLAN_STEPS_SETTING = "labsPlanSteps";

export const planStepsOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[PLAN_STEPS_SETTING] === true;

/** Where a turn is: reading the ask, writing the page, trying it out (the smoke run), or fixing what that found. */
export type BuildStep = "reading" | "writing" | "checking" | "fixing";

/** The checklist rows a build has always shown, in order. Fixing is part of trying it out, never a row of its own. */
export const BUILD_STEPS: readonly { id: Exclude<BuildStep, "fixing">; label: string }[] = [
  { id: "reading", label: "Read your request" },
  { id: "writing", label: "Write the app" },
  { id: "checking", label: "Try it out" },
];

/** The model's plan, cleaned. `name`, `for` and `icon` are a new app's; a change has only `steps`. */
export interface PlannedSteps {
  name?: string;
  for?: string;
  /** A kit `ICONS` key. */
  icon?: string;
  /** Two to five plain step names, in the order they are written. */
  steps: readonly string[];
}

export const NAME_MIN = 2;
export const NAME_MAX = 40;
export const FOR_MAX = 90;
export const STEP_MIN = 2;
export const STEP_MAX = 48;
export const MAX_STEPS = 5;
export const MIN_STEPS = 2;

/** Control characters, angle brackets and backticks are dropped; whitespace runs become one space. */
export function cleanText(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: dropping control characters is the point
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/[<>`]/g, "").replace(/\s+/g, " ").trim();
}

/** At most `max` characters, cut at a word when one ends in the second half, without trailing punctuation. */
export function cutAtWord(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  const head = chars.slice(0, max + 1).join("");
  const space = head.lastIndexOf(" ");
  const cut = space >= max / 2 ? head.slice(0, space) : chars.slice(0, max).join("");
  return cut.replace(/[\s,;:.\-–—]+$/u, "");
}

const length = (s: string) => Array.from(s).length;

function stepTitle(item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    if (typeof o.title === "string") return o.title;
    if (typeof o.t === "string") return o.t;
  }
  return "";
}

/** Validates the JSON object of an `@@STEPS` line. Anything that is not a usable plan gives null. */
export function cleanPlan(raw: unknown): PlannedSteps | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.steps)) return null;
  const steps: string[] = [];
  const seen = new Set<string>();
  for (const item of o.steps) {
    if (steps.length >= MAX_STEPS) break;
    const text = cleanText(stepTitle(item));
    if (length(text) < STEP_MIN) continue;
    const step = cutAtWord(text, STEP_MAX);
    const key = step.toLocaleLowerCase();
    if (length(step) < STEP_MIN || seen.has(key)) continue;
    seen.add(key);
    steps.push(step);
  }
  if (steps.length < MIN_STEPS) return null;
  const plan: PlannedSteps = { steps };
  const name = typeof o.name === "string" ? cleanText(o.name) : "";
  if (length(name) >= NAME_MIN && length(name) <= NAME_MAX) plan.name = name;
  const purpose = typeof o.for === "string" ? cutAtWord(cleanText(o.for), FOR_MAX) : "";
  if (purpose) plan.for = purpose;
  const asked = typeof o.icon === "string" ? o.icon.trim().toLowerCase() : "";
  const icon = Object.hasOwn(ICON_ALIASES, asked) ? ICON_ALIASES[asked] : asked;
  if (icon && Object.hasOwn(ICONS, icon)) plan.icon = icon;
  return plan;
}

/** The plan in the text after `@@STEPS`: the outermost `{…}`, read as JSON, then with smart quotes made plain. */
export function parsePlan(text: string): PlannedSteps | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const json = text.slice(start, end + 1);
  for (const attempt of [json, json.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")]) {
    try {
      return cleanPlan(JSON.parse(attempt));
    } catch {
      /* try the next form */
    }
  }
  return null;
}

// A marker line may come wrapped in the comment of the language it sits in, since models write it inside html, css or js.
const OPEN = String.raw`(?:<!--|\/\/|\/\*)?`;
const CLOSE = String.raw`(?:-->|\*\/)?`;
const PLAN_LINE = new RegExp(String.raw`^\s*${OPEN}\s*@@STEPS\b([^\n]*)$`);
const STEP_LINE = new RegExp(String.raw`^\s*${OPEN}\s*@@STEP[ \t]+(\d{1,3})\s*${CLOSE}\s*$`);
/** A partial line that could still become a marker line: its ink is not counted until it is complete. */
const MAYBE_MARKER = /^\s*(?:<!?-?-?|\/[/*]?)?\s*@{0,2}(?:S(?:T(?:E(?:P(?:S[^\n]*|[ \t]+\d{0,3}[ \t]*(?:-{1,2}>?|\*\/?)?)?)?)?)?)?[ \t]*$/;

/** The plan line's JSON part, without a closing comment. */
const planText = (rest: string) => rest.replace(/\s*(?:-->|\*\/)\s*$/, "");

/** What the reply streamed so far says about its steps. */
export interface StepsRead {
  /** The plan, once its whole line has arrived and it is valid. */
  plan: PlannedSteps | null;
  /** Index of the step in progress; -1 before the first marker. */
  at: number;
  /** True once a marker has been seen (the steps are then shown one by one). */
  marked: boolean;
  /**
   * Characters written since the current step's marker (or since the plan line when there is no marker yet, or since the
   * start before any plan), marker lines excluded. A partial last line counts unless it could still become a marker.
   */
  ink: number;
}

/** Nothing read yet. */
export const NO_STEPS: StepsRead = Object.freeze({ plan: null, at: -1, marked: false, ink: 0 });

export interface StepReader {
  /** Reads one more chunk of the reply; scans only the new text. */
  push(chunk: string): StepsRead;
  /** The state now. */
  read(): StepsRead;
}

/** An incremental reader of a streamed reply. */
export function stepReader(): StepReader {
  let plan: PlannedSteps | null = null;
  let tried = false; // only the first @@STEPS line counts, valid or not
  let at = -1;
  let marked = false;
  let ink = 0; // complete lines only
  let rest = ""; // the partial last line
  const line = (text: string) => {
    const t = text.endsWith("\r") ? text.slice(0, -1) : text;
    const p = PLAN_LINE.exec(t);
    if (p) {
      if (!tried) {
        tried = true;
        plan = parsePlan(planText(p[1]));
        if (plan) ink = 0;
      }
      return;
    }
    const m = STEP_LINE.exec(t);
    if (m) {
      const i = Number(m[1]) - 1;
      if (plan && i > at && i < plan.steps.length) {
        at = i;
        marked = true;
        ink = 0;
      }
      return;
    }
    ink += text.length + 1;
  };
  const read = (): StepsRead => ({ plan, at, marked, ink: ink + (MAYBE_MARKER.test(rest) ? 0 : rest.length) });
  return {
    push(chunk: string) {
      let text = rest + chunk;
      let nl = text.indexOf("\n");
      while (nl >= 0) {
        line(text.slice(0, nl));
        text = text.slice(nl + 1);
        nl = text.indexOf("\n");
      }
      rest = text;
      return read();
    },
    read,
  };
}

/** What the whole `text` says about its steps (a fresh reader over it). */
export function readSteps(text: string): StepsRead {
  return stepReader().push(text);
}

/** The reply without its `@@STEPS` and `@@STEP n` lines (bare or in a comment). Nothing else changes. */
export function stripSteps(reply: string): string {
  if (!reply.includes("@@STEP")) return reply;
  return reply
    .split("\n")
    .filter((l) => !(PLAN_LINE.test(l) || STEP_LINE.test(l)))
    .join("\n");
}

const MARKERS = `Then, while you write, put a line with only @@STEP 1 where the work of step 1 begins, @@STEP 2 where step 2 begins, and so on, in order. These lines are taken out before the file is used, so each must stand alone on its own line.`;

/** Added to a new app's request when the lab is on. */
export const STEPS_ASK_NEW = `STEPS (for the progress Mini shows while you write). Before anything else, write one line:
@@STEPS {"name":"<2-4 words>","for":"<what it is for, under 60 characters>","icon":"<an icon from the header list>","steps":["<2 to 5 steps in the order you will write them, each 2-6 plain everyday words>"]}
${MARKERS} Write the steps in the person's language.`;

/** Added to a change's request when the lab is on. */
export const STEPS_ASK_CHANGE = `STEPS (for the progress Mini shows while you write). Before anything else, write one line:
@@STEPS {"steps":["<2 to 5 steps of this change, in the order you will make them, each 2-6 plain everyday words>"]}
${MARKERS} Put them between edit blocks, never inside SEARCH or REPLACE text. Write the steps in the person's language.`;

/** One row of the press: a step and its state. `mine` marks Mini's own last step, which the engine moves. */
export type PressState = "done" | "now" | "todo" | "together";
export interface PressRow {
  label: string;
  state: PressState;
  mine: boolean;
}
export interface PressView {
  rows: PressRow[];
  /** "2 of 4": the step in progress, when exactly one is. */
  counter?: { at: number; of: number };
  /** True when the rows are the model's plan; false for the three steps a build has always shown. */
  planned: boolean;
}

/** The words for a change in flight when it has no plan (the line over a live app has always said these). */
export function changeWords(step: BuildStep | undefined): string {
  return step === "fixing" ? "Fixing a problem it found" : step === "checking" ? "Trying out the change" : step === "writing" ? "Writing the change" : "Reading your request";
}

/** Mini's own last step. */
export const TRY_IT = "Try it out";

const rankOf = (s: BuildStep | undefined): number => (s === undefined ? 0 : s === "fixing" ? 2 : BUILD_STEPS.findIndex((x) => x.id === s));

/**
 * The rows to show. With a plan: the model's steps, then Mini's "Try it out", which is "now" only while the engine checks or
 * fixes. While writing, the steps before the marked one are done, the marked one is now; before any marker they are being
 * written together. Before writing (reading, planning) all wait. Without a plan: the three steps a build has always shown.
 */
export function pressRows(read: StepsRead | undefined, engineStep: BuildStep | undefined): PressView {
  const plan = read?.plan;
  if (!plan) {
    const at = rankOf(engineStep);
    const rows = BUILD_STEPS.map((s, i): PressRow => ({ label: s.label, state: i < at ? "done" : i === at ? "now" : "todo", mine: false }));
    return { rows, counter: { at: at + 1, of: rows.length }, planned: false };
  }
  const trying = engineStep === "checking" || engineStep === "fixing";
  const writing = engineStep === "writing";
  const of = plan.steps.length + 1;
  const rows = plan.steps.map((label, i): PressRow => {
    if (trying) return { label, state: "done", mine: false };
    if (!writing) return { label, state: "todo", mine: false };
    if (!read.marked) return { label, state: "together", mine: false };
    return { label, state: i < read.at ? "done" : i === read.at ? "now" : "todo", mine: false };
  });
  rows.push({ label: TRY_IT, state: trying ? "now" : "todo", mine: true });
  const now = rows.findIndex((r) => r.state === "now");
  return { rows, ...(now >= 0 ? { counter: { at: now + 1, of } } : {}), planned: true };
}

/** "Step 2 of 4: Add a total row"; "Steps 1 to 3, written together"; undefined when nothing is in progress. */
export function pressLine(view: PressView): string | undefined {
  const now = view.rows.find((r) => r.state === "now");
  if (now && view.counter) return `Step ${view.counter.at} of ${view.counter.of}: ${now.label}`;
  const together = view.rows.filter((r) => r.state === "together").length;
  if (together) return `Steps 1 to ${together}, written together`;
  return undefined;
}

/** The words a screen reader hears for a row's state. */
export const STATE_WORDS: Readonly<Record<PressState, string>> = {
  done: ", done",
  now: ", in progress",
  todo: ", not started",
  together: ", being written with the others",
};

/** How many printed lines the sheet shows: one more for each 600 characters really written, at most 5. */
export const INK_EVERY = 600;
export const INK_LINES = 5;
export const inkLines = (ink: number): number => (ink <= 0 ? 0 : Math.min(INK_LINES, 1 + Math.floor(ink / INK_EVERY)));
