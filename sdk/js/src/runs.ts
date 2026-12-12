// A note that runs (Notes kinds `recipe` and `notebook`): the plain-text form a note's text takes when it is a recipe or a
// Moldable notebook, the action ids that run it, and the boundary parsers for what the engines answer. One copy for
// Notes (which draws the steps and cells and asks the engine to run them), Recipes and Moldable (which run them) and the
// tests.
//
// The note text IS the definition. Notes keeps the note; it never stores what an engine answers. The engine app parses
// the text it is given on every run, applies its own rules, keeps its own run history, and answers. So an engine app can
// later lose its own list of recipes or pages without a recipe or notebook note changing at all.
//
// Recipe notes (Markdown; every line outside the sections below is an ordinary note):
//
//   # Standup summary                                   the first line is the title
//
//   What I did yesterday, in five lines.                the first paragraph is the description
//
//   ## Inputs
//   - day: Activity from (one of: yesterday, today; default: yesterday; required)
//   - focus: Today I'll focus on
//
//   ## Steps
//   1. Collect activity: `recipes.activity.v1` {"day": "{{day}}"}
//   2. Write the note: `notes.create.v1` {"text": "Standup {{today}}\n\n{{steps.0.output.text}}"} (asks first)
//
//   ## Ask the Agent
//   Turn the steps' results into five short lines.      everything up to the next "## " heading is the prompt
//
//   ## Settings
//   Mode: ask                                           read, ask (the default) or full
//   Can use: notes.search.v1, browser.read.v1           more actions the Agent part may use
//
// An input's modifiers go in one pair of brackets at the end of its line, split by ";": `required`, `optional`,
// `web address`, `path`, `one of: a, b, c`, `default: x`. A step's input is a JSON object on the same line, or a fenced
// ```json block on the lines after it; `(asks first)` at the end means it waits for the person's yes at every run.
//
// Notebook notes are Moldable's own Markdown: prose, ```moldscript fences (scripts) and ```moldscript example fences
// (examples). Moldable's `fromMarkdown` (apps/moldable/src/core/notebook.ts) reads the same cells in the same order; a
// test there runs both over the same texts.
//
// Pure: no SDK, no DOM, no `URL`, so the workers (QuickJS), the views and the tests share it.

// ---------------------------------------------------------------- the actions

/** What Notes may call, exactly (apps/notes/manifest.json `actions.invoke`). Run and stop are the person's own press in Notes. */
export const RUN_ACTIONS = {
  recipe: { app: "dev.mini.recipes", appName: "Recipes", run: "recipes.note.run.v1", stop: "recipes.note.stop.v1", runs: "recipes.note.runs.v1" },
  notebook: { app: "dev.mini.moldable", appName: "Moldable", run: "moldable.notebook.run.v1", stop: "moldable.notebook.stop.v1", runs: "moldable.notebook.runs.v1" },
} as const;
export type RunKind = keyof typeof RUN_ACTIONS;

/** The longest note text an engine reads as a definition. */
export const MAX_DEFINITION = 64 * 1024;
export const MAX_STEPS = 10;
export const MAX_INPUTS = 8;
export const MAX_CELLS = 50;
export const MAX_PROMPT = 8000;
/** A step's JSON input: at most this many characters and this deep. */
export const MAX_STEP_JSON = 8 * 1024;
export const MAX_JSON_DEPTH = 8;

/** A run's key (made by the caller so it can stop the run before it answers) and a note's id. */
export const RUN_KEY = /^[A-Za-z0-9_-]{8,64}$/;
export const NOTE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Who may run a note's definition, stop a run or read a note's runs: the person (Mini, the shell), the engine app's own
 * view, or the Notes app's view, with no agent run behind the call. An agent run (or any app relaying one: a call that
 * carries a `task`), an external agent and every other app are refused: nothing runs from a note unless the person
 * pressed Run. Agents keep the engines' own actions (`recipes.run.v1`, `moldable.eval.v1`) with their own rules.
 */
export function mayRunNote(actor: { kind?: unknown; appId?: unknown } | undefined | null, task: unknown, engineApp: string): boolean {
  if (typeof task === "string" && task) return false;
  if (actor?.kind === "user") return true;
  return actor?.kind === "app" && (actor.appId === "dev.mini.notes" || actor.appId === engineApp);
}

// ---------------------------------------------------------------- shared text helpers

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL_G = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
/** Bidi overrides and isolates, zero-width marks, BOM. */
const INVISIBLE_G = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/** Text an engine answered, safe to draw as text: no control characters (line breaks kept when `lines`), no invisible marks, cut to `max`. */
export function runText(v: unknown, max: number, lines = false): string | undefined {
  if (typeof v !== "string") return undefined;
  let t = v.replace(/\r\n?/g, "\n").replace(INVISIBLE_G, "").replace(CONTROL_G, " ");
  if (!lines) t = t.replace(/\s+/g, " ").trim();
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t;
}

const splitLines = (text: string) => text.replace(/\r\n?/g, "\n").split("\n");

// ---------------------------------------------------------------- recipe notes

export type RecipeInputType = "text" | "url" | "choice" | "path";
export type RecipeMode = "read" | "ask" | "full";

export interface RecipeNoteInput {
  name: string; label: string; type: RecipeInputType; required?: boolean; default?: string; options?: string[];
}
export interface RecipeNoteStep {
  action: string; label?: string; input?: Record<string, unknown>; ask?: boolean;
  /** 1-based line of the note the step is on. */
  line: number;
}
/** A recipe as a note defines it: the shape Recipes' `validateRecipe` takes (id, icon and category are the engine's). */
export interface RecipeNoteDraft {
  title: string; description: string; inputs: RecipeNoteInput[]; steps: RecipeNoteStep[]; prompt: string; mode: RecipeMode;
  /** The step actions, then the `Can use:` ones, each once. */
  actions: string[];
}
export interface RunProblem { line: number; message: string }
export interface RecipeNoteParse { recipe: RecipeNoteDraft; problems: RunProblem[] }

const INPUT_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** An action id: `notes.create.v1`. A step names one; `Can use:` may also name `notes.*`. */
const STEP_ACTION = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.v\d+$/;
const USE_ACTION = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(v\d+|\*)$|^[a-z0-9-]+\.\*$/;
const ACTION_IN_LINE = /`?([a-z0-9-]+(?:\.[a-z0-9-]+)+\.v\d+)`?/;
const HEADING2 = /^##\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*```/;
const ASKS_FIRST = /\s*\((?:asks?|ask you|asks you) first\)\s*$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type Section = "prose" | "inputs" | "steps" | "agent";
function sectionOf(name: string): Section {
  const n = name.trim().toLowerCase().replace(/[.:]+$/, "");
  if (n === "inputs" || n === "input") return "inputs";
  if (n === "steps" || n === "step") return "steps";
  if (n === "ask the agent" || n === "agent" || n === "prompt" || n === "for the agent") return "agent";
  return "prose";
}

/** A JSON object, depth and keys checked, or a plain-words problem. */
function stepJson(raw: string): Record<string, unknown> | string {
  if (raw.length > MAX_STEP_JSON) return `the step's input is longer than ${MAX_STEP_JSON} characters`;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return "the step's input is not valid JSON (write it as {\"name\": \"value\"})"; }
  if (!isRecord(v)) return "the step's input must be an object, like {\"text\": \"…\"}";
  const walk = (x: unknown, depth: number): string | null => {
    if (depth > MAX_JSON_DEPTH) return `the step's input is nested more than ${MAX_JSON_DEPTH} deep`;
    if (Array.isArray(x)) { for (const y of x) { const p = walk(y, depth + 1); if (p) return p; } return null; }
    if (isRecord(x)) {
      for (const k of Object.keys(x)) {
        if (FORBIDDEN_KEYS.has(k)) return `the step's input may not use the key "${k}"`;
        const p = walk(x[k], depth + 1);
        if (p) return p;
      }
    }
    return null;
  };
  const problem = walk(v, 1);
  return problem ?? v;
}

/** One input line's modifiers: `(one of: a, b; default: a; required)`. */
function inputOf(name: string, rest: string, line: number, problems: RunProblem[]): RecipeNoteInput {
  let label = rest.trim();
  const input: RecipeNoteInput = { name, label: name, type: "text" };
  const mods = /\(([^()]*)\)\s*$/.exec(label);
  if (mods) {
    label = label.slice(0, mods.index).trim();
    for (const part of (mods[1] ?? "").split(";").map((p) => p.trim()).filter(Boolean)) {
      const low = part.toLowerCase();
      const oneOf = /^one of\s*(?::\s*)?(.*)$/i.exec(part);
      const def = /^default\s*(?::\s*)?(.*)$/i.exec(part);
      if (low === "required") input.required = true;
      else if (low === "optional") input.required = false;
      else if (low === "web address" || low === "url" || low === "link") input.type = "url";
      else if (low === "path" || low === "file") input.type = "path";
      else if (oneOf) {
        input.type = "choice";
        input.options = [...new Set((oneOf[1] ?? "").split(",").map((o) => o.trim()).filter(Boolean))].slice(0, 20).map((o) => o.slice(0, 200));
      } else if (def && (def[1] ?? "").trim()) input.default = (def[1] ?? "").trim().slice(0, 2000);
      else problems.push({ line, message: `“${part.slice(0, 40)}” is not something an input can be (try required, optional, web address, path, one of: …, default: …)` });
    }
  }
  input.label = label.slice(0, 60) || name;
  if (input.type === "choice" && !input.options?.length) problems.push({ line, message: `the input “${name}” is a choice: list its options after “one of:”` });
  if (input.type === "choice" && input.default !== undefined && !input.options?.includes(input.default)) {
    problems.push({ line, message: `the default of “${name}” is not one of its options` });
  }
  if (!input.required) delete input.required;
  return input;
}

/**
 * Read a recipe note. Never throws: what cannot be read is a problem with its line, and Run stays off until there are
 * none. The engine reads it again and applies its own checks (Recipes' `validateRecipe`) before anything runs.
 */
export function parseRecipeNote(text: unknown): RecipeNoteParse {
  const problems: RunProblem[] = [];
  const recipe: RecipeNoteDraft = { title: "", description: "", inputs: [], steps: [], prompt: "", mode: "ask", actions: [] };
  if (typeof text !== "string") return { recipe, problems: [{ line: 0, message: "a recipe note is text" }] };
  if (text.length > MAX_DEFINITION) return { recipe, problems: [{ line: 0, message: `the note is longer than ${MAX_DEFINITION / 1024} KB, too long to run` }] };
  const lines = splitLines(text.replace(INVISIBLE_G, ""));
  const uses: string[] = [];
  const promptLines: string[] = [];
  let section: Section = "prose";
  let sawSection = false;
  let titleAt = -1;
  const description: string[] = [];
  let descriptionDone = false;
  let fence = false;
  let i = 0;
  for (; i < lines.length && !lines[i]!.trim(); i++);
  if (i < lines.length) {
    titleAt = i;
    recipe.title = lines[i]!.replace(/^#{1,6}\s+/, "").replace(CONTROL_G, " ").trim().slice(0, 80);
  }
  for (let n = titleAt + 1; n > 0 && n < lines.length; n++) {
    const raw = lines[n]!;
    const line = raw.trim();
    const at = n + 1;
    const h2 = !fence ? HEADING2.exec(raw) : null;
    if (h2) {
      section = sectionOf(h2[1] ?? "");
      sawSection = true;
      descriptionDone = true;
      continue;
    }
    if (section === "agent") { if (FENCE.test(raw)) fence = !fence; promptLines.push(raw); continue; }
    if (FENCE.test(raw)) { fence = !fence; if (!sawSection) descriptionDone = true; continue; }
    if (fence) continue;
    const mode = /^mode\s*:\s*(.*?)\s*\.?$/i.exec(line);
    if (mode) {
      const m = (mode[1] ?? "").toLowerCase();
      if (m === "read" || m === "ask" || m === "full") recipe.mode = m;
      else problems.push({ line: at, message: "the mode is read, ask or full" });
      continue;
    }
    const can = /^can use\s*:\s*(.*)$/i.exec(line);
    if (can) {
      for (const a of (can[1] ?? "").split(/[,\s]+/).map((x) => x.replace(/`/g, "").trim()).filter(Boolean)) {
        if (USE_ACTION.test(a)) uses.push(a);
        else problems.push({ line: at, message: `“${a.slice(0, 60)}” is not an action id (like notes.create.v1 or notes.*)` });
      }
      continue;
    }
    if (section === "prose") {
      if (descriptionDone) continue;
      if (!line) { if (description.length) descriptionDone = true; continue; }
      if (/^#/.test(line)) { descriptionDone = true; continue; }
      description.push(line);
      continue;
    }
    if (section === "inputs") {
      if (!line) continue;
      const item = /^[-*+]\s+(.*)$/.exec(line);
      if (!item) { problems.push({ line: at, message: "write each input on its own line as “- name: Label”" }); continue; }
      const m = /^([^:\s]+)\s*:\s*(.*)$/.exec(item[1] ?? "");
      if (!m || !INPUT_NAME.test(m[1] ?? "")) {
        problems.push({ line: at, message: "an input starts with its name (letters, digits and _, starting with a letter), then “:” and its label" });
        continue;
      }
      if (recipe.inputs.some((x) => x.name === m[1])) { problems.push({ line: at, message: `two inputs are called “${m[1]}”` }); continue; }
      if (recipe.inputs.length >= MAX_INPUTS) { problems.push({ line: at, message: `a recipe can have at most ${MAX_INPUTS} inputs` }); continue; }
      recipe.inputs.push(inputOf(m[1]!, m[2] ?? "", at, problems));
      continue;
    }
    // steps
    const item = /^(?:\d{1,3}[.)]|[-*+])\s+(.*)$/.exec(line);
    if (!item) continue; // words between steps are part of the note
    let body = item[1] ?? "";
    const action = ACTION_IN_LINE.exec(body);
    if (!action || !STEP_ACTION.test(action[1] ?? "")) {
      problems.push({ line: at, message: "a step names the action it runs, like `notes.create.v1`" });
      continue;
    }
    const ask = ASKS_FIRST.test(body);
    if (ask) body = body.replace(ASKS_FIRST, "");
    const before = body.slice(0, action.index).replace(/[\s:—–-]+$/, "").replace(CONTROL_G, " ").trim();
    let after = body.slice(action.index + action[0].length).trim();
    let input: Record<string, unknown> | undefined;
    if (!after) {
      // a fenced ```json block on the next lines, if there is one
      let k = n + 1;
      for (; k < lines.length && !lines[k]!.trim(); k++);
      if (k < lines.length && /^\s*```\s*(json)?\s*$/i.test(lines[k]!)) {
        const body2: string[] = [];
        let end = k + 1;
        for (; end < lines.length && !FENCE.test(lines[end]!); end++) body2.push(lines[end]!);
        after = body2.join("\n").trim();
        n = end; // the closing fence (an unclosed one runs to the end of the text)
        if (!after) after = "{}";
      }
    }
    if (after) {
      const v = stepJson(after);
      if (typeof v === "string") { problems.push({ line: at, message: v }); continue; }
      if (Object.keys(v).length) input = v;
    }
    if (recipe.steps.length >= MAX_STEPS) { problems.push({ line: at, message: `a recipe can have at most ${MAX_STEPS} steps` }); continue; }
    recipe.steps.push({ action: action[1]!, ...(before ? { label: before.slice(0, 60) } : {}), ...(input ? { input } : {}), ...(ask ? { ask: true } : {}), line: at });
  }
  recipe.description = description.join(" ").replace(CONTROL_G, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  recipe.prompt = promptLines.join("\n").trim();
  if (recipe.prompt.length > MAX_PROMPT) {
    problems.push({ line: 0, message: `the part for the Agent is longer than ${MAX_PROMPT} characters` });
    recipe.prompt = recipe.prompt.slice(0, MAX_PROMPT);
  }
  recipe.actions = [...new Set([...recipe.steps.map((s) => s.action), ...uses])];
  if (!recipe.title) problems.push({ line: 0, message: "give the recipe a title on its first line" });
  if (!recipe.steps.length && !recipe.prompt) problems.push({ line: 0, message: "add steps under “## Steps”, a part under “## Ask the Agent”, or both" });
  return { recipe, problems };
}

/** A recipe (as Recipes keeps one) as the text of a recipe note: `parseRecipeNote` reads it back the same. */
export function recipeNoteText(r: {
  title: string; description?: string; inputs?: readonly RecipeNoteInput[]; steps?: readonly { action: string; label?: string; input?: Record<string, unknown>; ask?: boolean }[];
  prompt?: string; mode?: RecipeMode; actions?: readonly string[];
}): string {
  const out: string[] = [`# ${r.title.replace(/\s+/g, " ").trim()}`];
  if (r.description?.trim()) out.push("", r.description.replace(/\s+/g, " ").trim());
  if (r.inputs?.length) {
    out.push("", "## Inputs");
    for (const i of r.inputs) {
      const mods = [
        ...(i.type === "choice" && i.options?.length ? [`one of: ${i.options.join(", ")}`] : []),
        ...(i.type === "url" ? ["web address"] : i.type === "path" ? ["path"] : []),
        ...(i.default ? [`default: ${i.default}`] : []),
        ...(i.required ? ["required"] : []),
      ];
      out.push(`- ${i.name}: ${(i.label || i.name).replace(/[()]/g, "").replace(/\s+/g, " ").trim()}${mods.length ? ` (${mods.join("; ")})` : ""}`);
    }
  }
  if (r.steps?.length) {
    out.push("", "## Steps");
    r.steps.forEach((s, k) => {
      const label = s.label && !ACTION_IN_LINE.test(s.label) ? `${s.label.replace(/\s+/g, " ").trim()}: ` : "";
      const input = s.input && Object.keys(s.input).length ? ` ${JSON.stringify(s.input)}` : "";
      out.push(`${k + 1}. ${label}\`${s.action}\`${input}${s.ask ? " (asks first)" : ""}`);
    });
  }
  if (r.prompt?.trim()) out.push("", "## Ask the Agent", r.prompt.trim());
  const stepActions = new Set((r.steps ?? []).map((s) => s.action));
  const extra = (r.actions ?? []).filter((a) => !stepActions.has(a));
  out.push("", "## Settings", `Mode: ${r.mode ?? "ask"}`);
  if (extra.length) out.push(`Can use: ${extra.join(", ")}`);
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------- notebook notes

export type CellKind = "script" | "example";
export interface NotebookCell { kind: CellKind; source: string; line: number }
export interface NotebookNoteParse { title: string; cells: NotebookCell[]; problems: RunProblem[] }

/**
 * Read a notebook note's runnable cells, in order: the same cells Moldable's `fromMarkdown` finds (```moldscript and
 * ```moldscript example fences; a fence of another language hides what is inside it). Never throws.
 */
export function parseNotebookNote(text: unknown): NotebookNoteParse {
  if (typeof text !== "string") return { title: "", cells: [], problems: [{ line: 0, message: "a notebook note is text" }] };
  if (text.length > MAX_DEFINITION) return { title: "", cells: [], problems: [{ line: 0, message: `the note is longer than ${MAX_DEFINITION / 1024} KB, too long to run` }] };
  const lines = splitLines(text);
  const first = lines.findIndex((l) => l.trim());
  const h1 = first >= 0 ? /^#\s+(.*?)\s*$/.exec(lines[first]!) : null;
  const title = (h1?.[1] ?? (first >= 0 ? lines[first]!.trim() : "")).replace(CONTROL_G, " ").slice(0, 200);
  const cells: NotebookCell[] = [];
  const problems: RunProblem[] = [];
  let otherFence = false;
  for (let i = h1 ? first + 1 : 0; i < lines.length; i++) {
    const open = !otherFence && /^```moldscript(\s+example)?\s*$/.exec(lines[i]!);
    if (open) {
      const at = i + 1;
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== "```"; i++) body.push(lines[i]!);
      if (cells.length >= MAX_CELLS) { if (cells.length === MAX_CELLS) problems.push({ line: at, message: `a notebook runs at most ${MAX_CELLS} cells` }); continue; }
      cells.push({ kind: open[1] ? "example" : "script", source: body.join("\n"), line: at });
    } else if (/^```/.test(lines[i]!)) otherFence = !otherFence;
  }
  if (!cells.length) problems.push({ line: 0, message: "add a script: a ```moldscript block" });
  return { title, cells, problems };
}

// ---------------------------------------------------------------- starters

export const RECIPE_STARTER = `# New recipe

What this recipe is for. Everything outside the sections below is an ordinary note: why it exists, links, #tags.

## Inputs
- day: Activity from (one of: yesterday, today; default: yesterday; required)

## Steps
1. Read the day's activity: \`recipes.activity.v1\` {"day": "{{day}}"}

## Settings
Mode: ask
`;

export const NOTEBOOK_STARTER = `# New notebook

Text here is an ordinary note. A \`moldscript\` block is a script; a \`moldscript example\` block is a check that must pass.

\`\`\`moldscript
const sizes = [3, 5, 8];
sizes.reduce((a, b) => a + b, 0)
\`\`\`

\`\`\`moldscript example
example("the sizes add up", () => {
  assertEq([3, 5, 8].reduce((a, b) => a + b, 0), 16);
});
\`\`\`
`;

// ---------------------------------------------------------------- what the engines answer (the boundary)

export type StepState = "ok" | "error" | "skipped" | "denied";
export interface RecipeRunStep { action: string; label?: string; status: StepState; error?: string; note?: string; output?: string; ms?: number }
export interface RecipeRunView {
  id: string; at: number; durationMs: number;
  status: "ok" | "partial" | "error" | "handoff" | "skipped";
  /** The person stopped it: the steps after the one running then did not run. */
  stopped?: boolean;
  summary: string; steps: RecipeRunStep[];
  /** The agent's answer (run in the background). */
  text?: string; error?: string;
  /** The Agent's panel with the prompt, when the agent part is handed over. Only ever the Agent's own panel. */
  handoff?: { app: "dev.mini.agent"; view: "panel"; params: Record<string, unknown> };
}

export type CellState = "ok" | "error" | "stopped" | "skipped";
export interface NotebookRunExample { name: string; status: "pass" | "fail" | "idle" | "running"; error?: string }
export interface NotebookRunCell {
  index: number; kind: CellKind; status: CellState;
  type?: string; value?: string; printed?: string[]; error?: string; line?: number; ms?: number; examples?: NotebookRunExample[];
}
export interface NotebookRunView {
  id: string; at: number; durationMs: number; status: "ok" | "failed" | "stopped";
  cells: NotebookRunCell[]; pass: number; fail: number;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => (all.includes(v as T) ? (v as T) : undefined);
const RUN_ID = /^[A-Za-z0-9_:-]{1,80}$/;

/** A step's output as text for the run block: strings as they are, anything else as JSON, cut short. */
export function outputText(v: unknown, max = 2000): string | undefined {
  if (v === undefined || v === null) return undefined;
  let s: string;
  if (typeof v === "string") s = v;
  else {
    try { s = JSON.stringify(v) ?? ""; } catch { return undefined; }
  }
  return runText(s, max, true);
}

/** Small enough to hand to `openView` as it is (the Agent's own params): plain JSON, at most 64 KB. */
function handoffParams(v: unknown): Record<string, unknown> | undefined {
  if (!isRecord(v)) return undefined;
  try {
    const s = JSON.stringify(v);
    if (!s || s.length > 64 * 1024) return undefined;
    const back = JSON.parse(s) as unknown;
    return isRecord(back) ? back : undefined;
  } catch { return undefined; }
}

/** Recipes' answer to a run (or one of its kept runs), for drawing. Null when it is not one. Never throws. */
export function parseRecipeRun(raw: unknown): RecipeRunView | null {
  if (!isRecord(raw)) return null;
  const status = oneOf(raw.status, ["ok", "partial", "error", "handoff", "skipped"] as const);
  if (!status || !Array.isArray(raw.steps)) return null;
  const steps: RecipeRunStep[] = [];
  for (const s of raw.steps.slice(0, MAX_STEPS * 2)) {
    if (!isRecord(s) || typeof s.action !== "string") continue;
    const st = oneOf(s.status, ["ok", "error", "skipped", "denied"] as const);
    if (!st) continue;
    const label = runText(s.label, 60);
    const error = runText(s.error, 500);
    const note = runText(s.note, 300);
    const output = outputText(s.output);
    const ms = num(s.ms);
    steps.push({ action: runText(s.action, 120) ?? "", ...(label ? { label } : {}), status: st, ...(error ? { error } : {}), ...(note ? { note } : {}), ...(output ? { output } : {}), ...(ms !== undefined ? { ms } : {}) });
  }
  const out: RecipeRunView = {
    id: typeof raw.id === "string" && RUN_ID.test(raw.id) ? raw.id : "run",
    at: num(raw.at) ?? 0, durationMs: num(raw.durationMs) ?? 0, status,
    summary: runText(raw.summary, 300) ?? "", steps,
  };
  if (raw.stopped === true) out.stopped = true;
  const text = runText(raw.text, 20_000, true);
  if (text) out.text = text;
  const error = runText(raw.error, 500);
  if (error) out.error = error;
  if (isRecord(raw.handoff) && raw.handoff.app === "dev.mini.agent" && raw.handoff.view === "panel") {
    const params = handoffParams(raw.handoff.params);
    if (params) out.handoff = { app: "dev.mini.agent", view: "panel", params };
  }
  return out;
}

/** Moldable's answer to a notebook run (or one of its kept runs), for drawing. Null when it is not one. Never throws. */
export function parseNotebookRun(raw: unknown): NotebookRunView | null {
  if (!isRecord(raw) || !Array.isArray(raw.cells)) return null;
  const status = oneOf(raw.status, ["ok", "failed", "stopped"] as const);
  if (!status) return null;
  const cells: NotebookRunCell[] = [];
  for (const c of raw.cells.slice(0, MAX_CELLS)) {
    if (!isRecord(c)) continue;
    const index = num(c.index);
    const kind = oneOf(c.kind, ["script", "example"] as const);
    const st = oneOf(c.status, ["ok", "error", "stopped", "skipped"] as const);
    if (index === undefined || !Number.isInteger(index) || !kind || !st) continue;
    const cell: NotebookRunCell = { index, kind, status: st };
    const type = runText(c.type, 60); if (type) cell.type = type;
    const value = runText(c.value, 2000, true); if (value !== undefined && value !== "") cell.value = value;
    if (Array.isArray(c.printed)) {
      const printed = c.printed.slice(0, 50).map((p) => runText(p, 500, true)).filter((p): p is string => p !== undefined);
      if (printed.length) cell.printed = printed;
    }
    const error = runText(c.error, 500); if (error) cell.error = error;
    const line = num(c.line); if (line !== undefined && Number.isInteger(line)) cell.line = line;
    const ms = num(c.ms); if (ms !== undefined) cell.ms = ms;
    if (Array.isArray(c.examples)) {
      const ex: NotebookRunExample[] = [];
      for (const e of c.examples.slice(0, 50)) {
        if (!isRecord(e)) continue;
        const name = runText(e.name, 120);
        const est = oneOf(e.status, ["pass", "fail", "idle", "running"] as const);
        if (!name || !est) continue;
        const err = runText(e.error, 300);
        ex.push({ name, status: est, ...(err ? { error: err } : {}) });
      }
      if (ex.length) cell.examples = ex;
    }
    cells.push(cell);
  }
  return {
    id: typeof raw.id === "string" && RUN_ID.test(raw.id) ? raw.id : "run",
    at: num(raw.at) ?? 0, durationMs: num(raw.durationMs) ?? 0, status, cells,
    pass: num(raw.pass) ?? 0, fail: num(raw.fail) ?? 0,
  };
}

/** A list of kept runs (`*.note.runs.v1`, newest first), each parsed; what is not a run is dropped. */
export function parseRuns<T>(raw: unknown, one: (r: unknown) => T | null, max = 10): T[] {
  if (!isRecord(raw) || !Array.isArray(raw.runs)) return [];
  return raw.runs.slice(0, max).map(one).filter((r): r is T => r !== null);
}
