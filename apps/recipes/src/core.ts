// Recipes: pure logic shared by the worker and the views (no I/O here, so it is easy to test).
//
// A recipe is a reusable task: typed inputs, optional deterministic steps (app actions with templated input),
// and an optional prompt for Mini's agent. A routine is a recipe with saved inputs on a schedule; the host's
// `schedule` capability fires `recipes.routine.fire.v1`, which runs the steps headless and keeps a history.

export type InputType = "text" | "url" | "choice" | "path";
export type Mode = "ask" | "full" | "read";
export type Category = "notes" | "browser" | "developer" | "team" | "other";
export type SideEffect = "none" | "local" | "external" | "destructive";

export interface RecipeInput {
  name: string;
  label: string;
  type: InputType;
  required?: boolean;
  default?: string;
  options?: string[];
  placeholder?: string;
}

export interface RecipeStep {
  action: string;
  input?: Record<string, unknown>;
  label?: string;
}

export interface ScheduleForm {
  kind: "minutes" | "hours" | "daily" | "weekdays" | "days" | "cron";
  every?: number;
  at?: string;
  days?: number[];
  cron?: string;
}

export interface Recipe {
  id: string;
  title: string;
  description: string;
  icon: string;
  category: Category;
  inputs: RecipeInput[];
  /** Prompt template for Mini's agent. Empty: the recipe is steps only. */
  prompt: string;
  steps: RecipeStep[];
  /** App ids it uses (shown as tiles; missing ones are offered for install). */
  apps: string[];
  /** Action ids or patterns (`notes.*`) it may use. Steps must stay inside this list. */
  actions: string[];
  mode: Mode;
  builtin?: boolean;
  /** A schedule that suits it, offered when making it a routine. */
  suggested?: ScheduleForm;
  createdAt?: number;
  updatedAt?: number;
}

export type RoutineKind = "recipe" | "heartbeat";

/** A heartbeat routine continues a chat on a schedule: each run sends `prompt` into the chat as the next message. */
export interface Heartbeat {
  conversationId: string;
  prompt: string;
  /** The chat's name when the routine was made (the chat may be renamed or deleted later). */
  chatTitle?: string;
}

export interface Routine {
  id: string;
  /** Absent on routines made before heartbeats: a recipe routine. */
  kind?: RoutineKind;
  /** The recipe a recipe routine runs; empty for a heartbeat. */
  recipeId: string;
  heartbeat?: Heartbeat;
  /** The most the agent may do in a heartbeat run (the person's agent mode still decides). Defaults to Ask. */
  mode?: Mode;
  /** Who made it: you in the Recipes view, or the agent / an external agent through recipes.routine.create.v1. */
  createdBy?: "you" | "agent";
  /** Why Mini switched it off by itself (repeated failures, the chat was deleted). */
  pausedReason?: string;
  label: string;
  inputs: Record<string, string>;
  schedule: ScheduleForm;
  catchUp?: boolean;
  triggerOnEvent?: string;
  cooldownSec?: number;
  tzOffsetMinutes: number;
  notify: "toast" | "island" | "none";
  /** Actions it may run without asking (a subset of the recipe's). Empty: all of the recipe's. */
  allow: string[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StepResult {
  action: string;
  label?: string;
  status: "ok" | "error" | "skipped" | "denied";
  output?: unknown;
  error?: string;
  ms: number;
}

export interface RunRecord {
  id: string;
  recipeId: string;
  routineId?: string;
  at: number;
  durationMs: number;
  via: "schedule" | "manual" | "agent";
  status: "ok" | "partial" | "error" | "handoff" | "skipped";
  summary: string;
  steps: StepResult[];
  /** The rendered agent prompt (for a hand-off) or the agent's answer (headless). */
  prompt?: string;
  text?: string;
  error?: string;
}

export const APP_ID = "dev.mini.recipes";
export const AGENT_APP = "dev.mini.agent";
export const FIRE_ACTION = "recipes.routine.fire.v1";
export const MAX_HISTORY = 20;
/** A routine that fails this many times in a row is switched off (the host counts, see schedule.rs `pauseAfterFailures`). */
export const PAUSE_AFTER_FAILURES = 5;
export const KEY = { recipe: "recipe:", routine: "routine:", history: "history:", hidden: "hidden", recent: "recent", device: "device" } as const;

export const CATEGORIES: { value: Category | "all" | "mine"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "notes", label: "Notes" },
  { value: "browser", label: "Browser" },
  { value: "developer", label: "Developer" },
  { value: "team", label: "Team" },
  { value: "mine", label: "Yours" },
];

export const APP_INFO: Record<string, { name: string; icon: string }> = {
  "dev.mini.notes": { name: "Notes", icon: "note" },
  "dev.mini.browser": { name: "Browser", icon: "globe" },
  "dev.mini.terminal": { name: "Terminal", icon: "term" },
  "dev.mini.editor": { name: "Editor", icon: "code" },
  "dev.mini.agent": { name: "Agent", icon: "agent" },
  "dev.mini.teamboard": { name: "Team board", icon: "kanban" },
  "dev.mini.recipes": { name: "Recipes", icon: "wand" },
};
export const appInfo = (id: string) => APP_INFO[id] ?? { name: id.split(".").pop() ?? id, icon: "box" };

export const MODE_INFO: Record<Mode, { label: string; sub: string }> = {
  read: { label: "Read", sub: "Only reads; changes nothing." },
  ask: { label: "Ask", sub: "Changes inside Mini go ahead; sending data out or deleting waits for your OK, and steps skip it." },
  full: { label: "Full", sub: "Everything the recipe lists, within your rules." },
};

// ---------------------------------------------------------------- built-in recipes

export const BUILTIN: Recipe[] = [
  {
    id: "summarise-page",
    title: "Summarise this page into a note",
    description: "Read the page in the Browser, boil it down to five bullets and keep them in Notes.",
    icon: "reader",
    category: "browser",
    inputs: [{ name: "url", label: "Page", type: "url", placeholder: "Current tab if empty" }],
    prompt:
      "Read {{url}} with the Browser (if no address is given, read the current tab with browser.read.v1). Summarise it in five short bullets, then save a note with notes.create.v1 whose first line is \"Summary: <page title>\" followed by the bullets and the address.",
    steps: [],
    apps: ["dev.mini.browser", "dev.mini.notes"],
    actions: ["browser.read.v1", "browser.navigate.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
  },
  {
    id: "daily-standup",
    title: "Daily standup note",
    description: "Turn yesterday's activity in Mini into a standup note: what happened, by app.",
    icon: "note",
    category: "notes",
    inputs: [
      { name: "day", label: "Activity from", type: "choice", options: ["yesterday", "today"], default: "yesterday", required: true },
      { name: "focus", label: "Today I'll focus on", type: "text", placeholder: "Optional" },
    ],
    prompt: "",
    steps: [
      { label: "Collect activity", action: "recipes.activity.v1", input: { day: "{{day}}" } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Standup {{today}}\n\nDone ({{day}}):\n{{steps.0.output.text}}\n\nToday:\n{{focus}}" } },
    ],
    apps: ["dev.mini.notes"],
    actions: ["recipes.activity.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "weekdays", at: "09:00" },
  },
  {
    id: "explain-terminal-error",
    title: "Explain the last terminal error",
    description: "Read the last terminal output, find the error and explain the cause and a fix.",
    icon: "term",
    category: "developer",
    inputs: [{ name: "lines", label: "Lines to read", type: "choice", options: ["80", "200", "500"], default: "200", required: true }],
    prompt:
      "Read the last {{lines}} lines of my terminal with terminal.output.v1. Find the most recent error or failing command, explain its cause in plain words, and suggest the smallest fix (the exact command or edit). Do not run anything.",
    steps: [],
    apps: ["dev.mini.terminal"],
    actions: ["terminal.output.v1", "terminal.sessions.v1"],
    mode: "read",
    builtin: true,
  },
  {
    id: "review-file",
    title: "Review a file",
    description: "Read a file from the workspace and point out bugs, risks and unclear parts.",
    icon: "code",
    category: "developer",
    inputs: [{ name: "path", label: "File", type: "path", required: true, placeholder: "${workspace}/src/main.ts" }],
    prompt:
      "Read {{path}} with editor.read.v1 and review it. Start with a two-line summary, then list concrete problems (bugs, edge cases, security, naming) with line references, most important first. Do not change the file.",
    steps: [],
    apps: ["dev.mini.editor"],
    actions: ["editor.read.v1", "editor.open.v1"],
    mode: "read",
    builtin: true,
  },
  {
    id: "read-later-digest",
    title: "Read later digest",
    description: "Your bookmarks grouped by topic in one note, to read when you have time.",
    icon: "bookmark",
    category: "browser",
    inputs: [],
    prompt:
      "List my bookmarks with browser.bookmarks.list.v1, group them by topic, and save one note with notes.create.v1 titled \"Read later — {{today}}\": for each topic a heading and the links with one line on why each is worth reading.",
    steps: [],
    apps: ["dev.mini.browser", "dev.mini.notes"],
    actions: ["browser.bookmarks.list.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [5], at: "17:00" },
  },
  {
    id: "team-board-standup",
    title: "Team board standup",
    description: "Your open Team board tasks plus yesterday's activity, as a standup note and a progress comment.",
    icon: "kanban",
    category: "team",
    inputs: [{ name: "blockers", label: "Blockers", type: "text", placeholder: "Optional" }],
    prompt:
      "Write my standup for {{today}}. Use the activity summary from the steps and my open tasks on the Team board (teamboard.tasks.list.v1). Save it as a note with notes.create.v1 (done, today, blockers: {{blockers}}). Then add one short progress comment with teamboard.task.comment.v1 on the task I worked on most; it is shared with the team, so it asks first.",
    steps: [{ label: "Collect activity", action: "recipes.activity.v1", input: { day: "yesterday" } }],
    apps: ["dev.mini.teamboard", "dev.mini.notes"],
    actions: ["recipes.activity.v1", "teamboard.tasks.list.v1", "teamboard.task.comment.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "weekdays", at: "09:30" },
  },
];

// ---------------------------------------------------------------- validation

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const INPUT_RE = /^[a-z][a-zA-Z0-9_]{0,31}$/;
const ACTION_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(v\d+|\*)$|^[a-z0-9-]+\.\*$/;
const TYPES: InputType[] = ["text", "url", "choice", "path"];
const CATS: Category[] = ["notes", "browser", "developer", "team", "other"];
const MODES: Mode[] = ["ask", "full", "read"];

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "recipe";
}

/** Does `action` match one of the recipe's allowed ids or `prefix.*` patterns? */
export function allowed(patterns: string[], action: string): boolean {
  return patterns.some((p) => (p.endsWith(".*") ? action.startsWith(p.slice(0, -1)) : p === action));
}

/** Remove one action from a grant, expanding any matching wildcard to the other visible actions. */
export function revokeAction(patterns: string[], action: string, choices: string[]): string[] {
  const kept = patterns.filter((p) => !allowed([p], action));
  return [...new Set([...kept, ...choices.filter((id) => id !== action && allowed(patterns, id))])];
}

/** Throws a plain-words error, or returns a clean copy. */
export function validateRecipe(raw: unknown): Recipe {
  if (!isRecord(raw)) throw new Error("A recipe must be an object.");
  const str = (k: string, max: number, required = false): string => {
    const v = raw[k];
    if (v === undefined || v === null) {
      if (required) throw new Error(`${k} is required.`);
      return "";
    }
    if (typeof v !== "string") throw new Error(`${k} must be text.`);
    if (v.length > max) throw new Error(`${k} is longer than ${max} characters.`);
    return v;
  };
  const title = str("title", 80, true).trim();
  if (!title) throw new Error("Give the recipe a title.");
  const id = str("id", 48) || slugify(title);
  if (!ID_RE.test(id)) throw new Error("The recipe id may use lower-case letters, digits and dashes.");
  const category = (CATS.includes(raw.category as Category) ? raw.category : "other") as Category;
  const mode = (MODES.includes(raw.mode as Mode) ? raw.mode : "ask") as Mode;
  const inputs: RecipeInput[] = [];
  for (const i of Array.isArray(raw.inputs) ? raw.inputs : []) {
    if (!isRecord(i)) throw new Error("Each input needs a name and a type.");
    const name = String(i.name ?? "");
    if (!INPUT_RE.test(name)) throw new Error(`Input name "${name}" may use letters, digits and _ and must start with a letter.`);
    if (inputs.some((x) => x.name === name)) throw new Error(`Two inputs are called "${name}".`);
    const type = TYPES.includes(i.type as InputType) ? (i.type as InputType) : "text";
    const options = type === "choice" ? (Array.isArray(i.options) ? i.options.map(String).map((o) => o.trim()).filter(Boolean).slice(0, 20) : []) : undefined;
    if (type === "choice" && !options!.length) throw new Error(`Input "${name}" is a choice: give it some options.`);
    inputs.push({
      name,
      label: String(i.label ?? name).slice(0, 60) || name,
      type,
      required: i.required === true,
      ...(typeof i.default === "string" && i.default ? { default: i.default.slice(0, 2000) } : {}),
      ...(options ? { options } : {}),
      ...(typeof i.placeholder === "string" && i.placeholder ? { placeholder: i.placeholder.slice(0, 120) } : {}),
    });
  }
  if (inputs.length > 8) throw new Error("A recipe can have at most 8 inputs.");
  const actions = (Array.isArray(raw.actions) ? raw.actions : []).map(String).map((a) => a.trim()).filter(Boolean);
  for (const a of actions) if (!ACTION_RE.test(a)) throw new Error(`"${a}" is not an action id (like notes.create.v1 or notes.*).`);
  const steps: RecipeStep[] = [];
  for (const s of Array.isArray(raw.steps) ? raw.steps : []) {
    if (!isRecord(s) || typeof s.action !== "string") throw new Error("Each step needs an action.");
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.v\d+$/.test(s.action)) throw new Error(`"${s.action}" is not an action id.`);
    if (!allowed(actions, s.action)) throw new Error(`Step ${s.action} is not in the recipe's list of actions.`);
    if (s.input !== undefined && !isRecord(s.input)) throw new Error(`The input of ${s.action} must be an object.`);
    steps.push({ action: s.action, ...(s.input ? { input: s.input as Record<string, unknown> } : {}), ...(typeof s.label === "string" && s.label ? { label: s.label.slice(0, 60) } : {}) });
  }
  if (steps.length > 10) throw new Error("A recipe can have at most 10 steps.");
  const prompt = str("prompt", 8000);
  if (!prompt.trim() && !steps.length) throw new Error("A recipe needs a prompt for the agent, steps, or both.");
  const apps = (Array.isArray(raw.apps) ? raw.apps : []).map(String).filter((a) => /^[a-z0-9.-]{3,100}$/.test(a)).slice(0, 8);
  const r: Recipe = {
    id,
    title,
    description: str("description", 300).trim(),
    icon: str("icon", 32) || "wand",
    category,
    inputs,
    prompt,
    steps,
    apps,
    actions: [...new Set(actions)],
    mode,
  };
  if (isRecord(raw.suggested)) r.suggested = raw.suggested as unknown as ScheduleForm;
  if (raw.builtin === true) r.builtin = true;
  if (typeof raw.createdAt === "number") r.createdAt = raw.createdAt;
  if (typeof raw.updatedAt === "number") r.updatedAt = raw.updatedAt;
  return r;
}

/** Fill defaults and check required inputs and types. Returns the values to render with. */
export function resolveInputs(recipe: Recipe, given: Record<string, unknown> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of recipe.inputs) {
    const raw = given[i.name];
    let v = typeof raw === "string" ? raw.trim() : raw === undefined || raw === null ? "" : String(raw);
    if (!v && i.default) v = i.default;
    if (!v && i.required) throw new Error(`${i.label} is required.`);
    if (v && i.type === "url" && !/^https?:\/\/\S+$/i.test(v)) throw new Error(`${i.label} must be a web address (https://…).`);
    if (v && i.type === "choice" && i.options && !i.options.includes(v)) throw new Error(`${i.label} must be one of: ${i.options.join(", ")}.`);
    if (v && i.type === "path" && (v.includes("\0") || v.split("/").includes(".."))) throw new Error(`${i.label} must be a path inside the workspace.`);
    out[i.name] = v.slice(0, 4000);
  }
  return out;
}

// ---------------------------------------------------------------- templates

const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Local calendar fields of `ms` at a fixed UTC offset (minutes east of UTC). */
export function localParts(ms: number, tzOffsetMinutes: number) {
  const d = new Date(ms + tzOffsetMinutes * 60_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), wd: d.getUTCDay() };
}
const ymd = (p: { y: number; m: number; d: number }) => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

export function dateVars(now: number, tz: number): Record<string, string> {
  const p = localParts(now, tz);
  return { today: ymd(p), yesterday: ymd(localParts(now - 86_400_000, tz)), now: `${ymd(p)} ${pad(p.h)}:${pad(p.min)}`, weekday: DAYS[p.wd]! };
}

function lookup(vars: Record<string, unknown>, path: string): unknown {
  let cur: unknown = vars;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join("\n");
  return JSON.stringify(v);
}

/** `{{name}}`, `{{inputs.name}}`, `{{steps.0.output.text}}`, `{{today}}` … Unknown names render empty. */
export function render(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, path: string) => asText(lookup(vars, path))).slice(0, 20_000);
}

/** Render every string inside a step's input. */
export function renderDeep(v: unknown, vars: Record<string, unknown>): unknown {
  if (typeof v === "string") return render(v, vars);
  if (Array.isArray(v)) return v.map((x) => renderDeep(x, vars));
  if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renderDeep(x, vars)]));
  return v;
}

export function mayRun(mode: Mode, side: SideEffect | undefined): boolean {
  const s = side ?? "external";
  if (mode === "read") return s === "none";
  if (mode === "ask") return s === "none" || s === "local";
  return true;
}

/** The mode a step of this side effect needs. */
export function modeNeeded(side: SideEffect | undefined): string {
  const s = side ?? "external";
  return s === "none" ? "Read, Ask or Full" : s === "local" ? "Ask or Full" : "Full";
}

/** Why the recipe's mode keeps a step from running, in plain words ("external steps need Full mode"). */
export function gateReason(side: SideEffect | undefined): string {
  const s = side ?? "external";
  return `${s === "none" ? "read-only" : s} steps need ${modeNeeded(s)} mode`;
}

/** What a step is called in a summary: its label, or the action without its app prefix and version. */
export function stepName(s: Pick<StepResult, "action" | "label">): string {
  return (s.label ?? s.action.replace(/\.v\d+$/, "").split(".").pop() ?? s.action).trim();
}

/** The prompt handed to the agent: the rendered template plus the recipe's limits and step results. */
export function composePrompt(recipe: Recipe, rendered: string, stepNotes: string[] = []): string {
  const parts = [rendered.trim()];
  if (stepNotes.length) parts.push(`Results of the recipe's steps so far:\n${stepNotes.join("\n")}`);
  const limits = [`Recipe: ${recipe.title}. Mode: ${MODE_INFO[recipe.mode].label} (${MODE_INFO[recipe.mode].sub})`];
  if (recipe.actions.length) limits.push(`Use only these actions: ${recipe.actions.join(", ")}.`);
  parts.push(limits.join(" "));
  return parts.join("\n\n");
}

// ---------------------------------------------------------------- activity digest (recipes.activity.v1)

export interface ActivityRow { at: number; appId?: string; kind: string; action?: string; summary: string; result: string }

export function dayRange(which: "today" | "yesterday", now: number, tz: number): [number, number] {
  const local = now + tz * 60_000;
  const start = Math.floor(local / 86_400_000) * 86_400_000 - tz * 60_000;
  return which === "today" ? [start, start + 86_400_000] : [start - 86_400_000, start];
}

export function digestActivity(rows: ActivityRow[], from: number, to: number, tz: number): { text: string; count: number; apps: string[] } {
  const keep = rows.filter((r) => r.at >= from && r.at < to && !r.kind.startsWith("schedule.") && r.kind !== "capability.call" && r.appId !== APP_ID);
  if (!keep.length) return { text: "- Nothing recorded in Mini.", count: 0, apps: [] };
  const by = new Map<string, ActivityRow[]>();
  for (const r of keep) {
    const k = r.appId ?? "mini";
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const lines: string[] = [];
  for (const [app, list] of [...by.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const seen = new Set<string>();
    const items = list
      .sort((a, b) => a.at - b.at)
      .filter((r) => (seen.has(r.summary) ? false : (seen.add(r.summary), true)))
      .slice(0, 6)
      .map((r) => {
        const p = localParts(r.at, tz);
        return `  - ${pad(p.h)}:${pad(p.min)} ${r.summary}${r.result !== "ok" ? ` (${r.result})` : ""}`;
      });
    lines.push(`- ${app === "mini" ? "Mini" : appInfo(app).name}: ${list.length} ${list.length === 1 ? "event" : "events"}`, ...items);
  }
  return { text: lines.join("\n"), count: keep.length, apps: [...by.keys()] };
}

// ---------------------------------------------------------------- schedules

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const DAY_NAMES: [RegExp, number][] = [[/^sun(day)?s?$/, 0], [/^mon(day)?s?$/, 1], [/^tue(s(day)?)?s?$/, 2], [/^wed(nesday)?s?$/, 3], [/^thu(r(s(day)?)?)?s?$/, 4], [/^fri(day)?s?$/, 5], [/^sat(urday)?s?$/, 6]];

/** "09:00", "9:30am", "5 pm", "17.45" (and a bare "9" after "at") → "HH:MM" (24 h), or undefined. */
function clockOf(raw: string, bareHour: boolean): string | undefined {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(raw.trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  const half = m[3]?.[0];
  if (m[2] === undefined && !half && !bareHour) return undefined; // "Mon 9" is not clearly a time; "Mon at 9" is
  if (half) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (half === "p" ? 12 : 0);
  }
  if (h > 23 || min > 59) return undefined;
  return `${pad(h)}:${pad(min)}`;
}

/**
 * A schedule in words, as Bot Studio, the Portal and bots suggest it, to the form the sheets start from: "Every hour",
 * "Hourly", "Every 30m", "Every 2 hours", "Every 15 minutes", "Every 1d", "Daily at 18:00", "Every weekday at 9:00",
 * "Weekdays 8:30am", "Weekends 10:00", "Mon, Wed at 9am", "8:30am". Undefined for anything else. The Agent reads the
 * same words for its one-click schedule (`scheduleArgsFromHint`, apps/agent/src/ui/bot.ts): keep the two in step.
 */
export function parseSchedulePreset(hint?: string): ScheduleForm | undefined {
  if (typeof hint !== "string") return undefined;
  const s = hint.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.;]$/, "");
  if (!s || s.length > 80) return undefined;
  const ok = (f: ScheduleForm) => (validateSchedule(f) ? undefined : f);
  if (/^(hourly|every hour)$/.test(s)) return { kind: "hours", every: 1 };
  if (s === "every minute") return { kind: "minutes", every: 1 };
  const interval = /^every (\d.*)$/.exec(s);
  if (interval) {
    try { return ok(everyForm(interval[1])); } catch { return undefined; }
  }
  // "<days> [at] <time>", or a time alone ("8:30am", "at 9"): every day.
  const m = /^(?:(.*?) )??(at )?(\d{1,2}(?:[:.]\d{2})?(?: ?(?:am|pm|a\.m\.|p\.m\.))?)$/.exec(s);
  if (!m) return undefined;
  const at = clockOf(m[3]!, !!m[2]);
  if (!at) return undefined;
  const head = (m[1] ?? "").trim();
  if (!head || /^(daily|every day|each day|everyday)$/.test(head)) return ok({ kind: "daily", at });
  if (/^(weekdays|every weekday|each weekday|mon(day)?\s?-\s?fri(day)?)$/.test(head)) return ok({ kind: "weekdays", at });
  if (/^(weekends|every weekend)$/.test(head)) return ok({ kind: "days", at, days: [0, 6] });
  const days: number[] = [];
  for (const word of head.replace(/^(every|each|on) /, "").replace(/\s*(?:,|&|\band\b)\s*/g, " ").split(" ").filter(Boolean)) {
    const d = DAY_NAMES.find(([re]) => re.test(word))?.[1];
    if (d === undefined) return undefined;
    if (!days.includes(d)) days.push(d);
  }
  if (!days.length) return undefined;
  days.sort((a, b) => a - b);
  return ok(days.join(",") === "1,2,3,4,5" ? { kind: "weekdays", at } : { kind: "days", at, days });
}

export function defaultCatchUp(f: ScheduleForm): boolean {
  return f.kind === "minutes" ? Number(f.every) >= 60 : true;
}

export function scheduleDays(f: ScheduleForm): number[] {
  if (f.kind === "weekdays") return [1, 2, 3, 4, 5];
  if (f.kind === "days") return [...new Set(f.days ?? [])].filter((d) => d >= 0 && d <= 6).sort();
  return [];
}

export function validateSchedule(f: ScheduleForm): string | null {
  if (f.kind === "minutes" || f.kind === "hours") {
    const n = Number(f.every);
    const max = f.kind === "minutes" ? 10080 : 168;
    if (!Number.isInteger(n) || n < 1 || n > max) return f.kind === "minutes" ? "Every 1 to 10080 minutes." : "Every 1 to 168 hours.";
    return null;
  }
  if (f.kind === "cron") return /^\s*\S+(\s+\S+){4}\s*$/.test(f.cron ?? "") ? null : "Cron needs five fields: minute hour day month weekday.";
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(f.at ?? "")) return "Pick a time like 08:30.";
  if (f.kind === "days" && !scheduleDays(f).length) return "Pick at least one day.";
  return null;
}

/** The host's `schedule/set` arguments for a form. */
export function scheduleArgs(f: ScheduleForm): Record<string, unknown> {
  switch (f.kind) {
    case "minutes": return { every: Number(f.every) };
    case "hours": return { every: `${Number(f.every)}h` };
    case "cron": return { cron: (f.cron ?? "").trim() };
    case "daily": return { daily: f.at };
    default: return { daily: f.at, days: scheduleDays(f) };
  }
}

export function describeSchedule(f: ScheduleForm): string {
  switch (f.kind) {
    case "minutes": return Number(f.every) === 1 ? "Every minute" : `Every ${f.every} minutes`;
    case "hours": return Number(f.every) === 1 ? "Every hour" : `Every ${f.every} hours`;
    case "daily": return `Daily ${f.at}`;
    case "weekdays": return `Weekdays ${f.at}`;
    case "cron": return `Cron ${f.cron}`;
    default: {
      const d = scheduleDays(f);
      if (d.length === 1) return `${DAYS[d[0]!]}s ${f.at}`;
      return `${d.map((x) => DAY_SHORT[x]).join(", ")} ${f.at}`;
    }
  }
}

/** The next `n` run times (unix ms) for a form, to preview before saving (the host is the source of truth). */
export function nextRuns(f: ScheduleForm, tz: number, from: number, n = 3): number[] {
  if (validateSchedule(f) || f.kind === "cron") return [];
  const out: number[] = [];
  if (f.kind === "minutes" || f.kind === "hours") {
    const step = Number(f.every) * (f.kind === "hours" ? 60 : 1) * 60_000;
    let t = Math.floor(from / 60_000) * 60_000;
    for (let i = 0; i < n; i++) out.push((t += step));
    return out;
  }
  const [h, m] = f.at!.split(":").map(Number) as [number, number];
  const days = scheduleDays(f);
  const [dayStart] = dayRange("today", from, tz);
  for (let i = 0; out.length < n && i < 400; i++) {
    const t = dayStart + i * 86_400_000 + (h * 60 + m) * 60_000;
    if (t <= from) continue;
    if (days.length && !days.includes(localParts(t, tz).wd)) continue;
    out.push(t);
  }
  return out;
}

export function formatWhen(ms: number, tz: number, now: number): string {
  const p = localParts(ms, tz);
  const today = localParts(now, tz);
  const hm = `${pad(p.h)}:${pad(p.min)}`;
  if (p.y === today.y && p.m === today.m && p.d === today.d) return `Today ${hm}`;
  const tm = localParts(now + 86_400_000, tz);
  if (p.y === tm.y && p.m === tm.m && p.d === tm.d) return `Tomorrow ${hm}`;
  return `${DAY_SHORT[p.wd]} ${hm}`;
}

export type TzSource = "given" | "device" | "assumed-utc";

const clampOffset = (v: number) => Math.max(-840, Math.min(840, Math.round(v)));

/**
 * Which time zone a routine (or a day's digest) uses: the one the caller gave, else the device's, which the Recipes view
 * (and the Agent, for the calls it makes) record, else UTC, said out loud so the person is told it is a guess. A routine
 * made by the agent must never fire at UTC hours without anyone knowing.
 */
export function resolveTz(given: unknown, stored: unknown): { tz: number; source: TzSource } {
  if (typeof given === "number" && Number.isFinite(given)) return { tz: clampOffset(given), source: "given" };
  const dev = stored && typeof stored === "object" ? (stored as { tzOffsetMinutes?: unknown }).tzOffsetMinutes : undefined;
  if (typeof dev === "number" && Number.isFinite(dev)) return { tz: clampOffset(dev), source: "device" };
  return { tz: 0, source: "assumed-utc" };
}

/** Offset of the device's local time from UTC, in minutes east (India +330). */
export const deviceTzOffset = (at = Date.now()) => -new Date(at).getTimezoneOffset();

export function newId(prefix: string, now = Date.now()): string {
  return `${prefix}_${now.toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

// ---------------------------------------------------------------- action map (shared by worker and views)

export interface RunInput {
  id: string;
  inputs?: Record<string, string>;
  /** Also run the agent part headless (agent.ask.v1) instead of returning a hand-off. */
  headless?: boolean;
  tzOffsetMinutes?: number;
}
export interface RunOutput extends RunRecord {
  handoff?: { app: string; view: string; params: Record<string, unknown> };
}

/** `WidgetData` (CONTRACT § 3.7) of the "Next routines" widget. Structural: no imports. */
export interface RoutinesWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; badge?: string; tint?: "accent" | "agent" | "ok" | "warn" | "danger"; time?: number; icon: string; open: { app: string; view: string; params: Record<string, unknown> } }[];
  footer?: { text: string; open: { app: string; view: string; params: Record<string, unknown> } };
  empty?: { text: string; action?: { id: string; label: string; input?: unknown } };
}

/** Enabled routines by their next run (soonest first; custom cron schedules last), flagged when the last run failed. */
export function nextRoutinesWidget(routines: (Routine & { history?: RunRecord[] })[], titleOf: (recipeId: string) => string | undefined, input: { limit?: number } | undefined, now = Date.now()): RoutinesWidget {
  const limit = typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.min(20, Math.max(1, Math.floor(input.limit))) : 5;
  const open = (params: Record<string, unknown>) => ({ app: "dev.mini.recipes", view: "main", params: { tab: "routines", ...params } });
  const on = routines.filter((r) => r.enabled).map((r) => ({ r, next: nextRuns(r.schedule, r.tzOffsetMinutes, now, 1)[0] }));
  if (!on.length) return { kind: "empty", title: "Next routines", updatedAt: now, empty: { text: routines.length ? "Every routine is paused." : "No routines yet. Schedule a recipe to run on its own." } };
  on.sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity) || a.r.createdAt - b.r.createdAt);
  const paused = routines.length - on.length;
  return {
    kind: "list", title: "Next routines", updatedAt: now,
    items: on.slice(0, limit).map(({ r, next }) => {
      const last = r.history?.[0];
      const failed = last && (last.status === "error" || last.status === "partial");
      return {
        id: r.id, title: r.label || titleOf(r.recipeId) || r.recipeId,
        subtitle: [describeSchedule(r.schedule), failed ? "last run failed" : ""].filter(Boolean).join(" · "),
        ...(next !== undefined ? { badge: formatWhen(next, r.tzOffsetMinutes, now), time: next } : { badge: "Custom" }),
        ...(failed ? { tint: "danger" as const } : {}),
        icon: "clock", open: open({ routineId: r.id }),
      };
    }),
    footer: { text: paused ? `${on.length} on · ${paused} paused` : `${on.length} routine${on.length === 1 ? "" : "s"}`, open: open({}) },
  };
}

/** `recipes.routine.create.v1`: a recipe routine (`recipeId` + `inputs`) or a heartbeat (`conversationId` + `prompt`), and when. */
export interface RoutineCreateInput {
  label?: string;
  recipeId?: string;
  inputs?: Record<string, string>;
  conversationId?: string;
  prompt?: string;
  every?: string | number;
  daily?: string;
  days?: number[];
  weekdays?: boolean;
  catchUp?: boolean;
  cron?: string;
  notify?: Routine["notify"];
  mode?: Mode;
  tzOffsetMinutes?: number;
  enabled?: boolean;
  triggerOnEvent?: string;
  cooldownSec?: number;
}

export type RecipesActions = {
  "recipes.list.v1": { input: { category?: string; q?: string }; output: { recipes: Recipe[] } };
  "recipes.save.v1": { input: { recipe: Recipe }; output: { recipe: Recipe } };
  "recipes.delete.v1": { input: { id: string }; output: { deleted: boolean; reset?: boolean } };
  "recipes.run.v1": { input: RunInput; output: RunOutput };
  "recipes.trigger.event.v1": { input: { event: string; payload?: Record<string, unknown>; conversationId?: string }; output: { records: RunRecord[] } };
  "recipes.routine.fire.v1": { input: { routineId: string; manual?: boolean }; output: RunRecord };
  "recipes.routines.list.v1": { input: Record<string, never>; output: { routines: (Routine & { history: RunRecord[] })[] } };
  "recipes.routine.list.v1": { input: Record<string, never>; output: { routines: (Routine & { history: RunRecord[] })[] } };
  "recipes.routine.create.v1": { input: RoutineCreateInput; output: { routine: Routine; schedule?: unknown; timeZone: { offsetMinutes: number; source: TzSource }; note?: string } };
  "recipes.routine.pause.v1": { input: { id: string }; output: { routine: Routine } };
  "recipes.routine.resume.v1": { input: { id: string }; output: { routine: Routine } };
  "recipes.routine.run.v1": { input: { id: string; wait?: boolean }; output: { started: boolean; skipped?: boolean; reason?: string; record?: RunRecord } };
  "recipes.routine.delete.v1": { input: { id: string }; output: { deleted: boolean } };
  "recipes.activity.v1": { input: { day?: "today" | "yesterday"; tzOffsetMinutes?: number }; output: { text: string; count: number; apps: string[] } };
  "recipes.widget.next.v1": { input: { limit?: number } | undefined; output: RoutinesWidget };
};

/** Hand-off params for the Agent's panel (apps/agent/src/core/launch.ts). */
export function handoffFor(prompt: string, recipe: Recipe, steps: StepResult[]): { app: string; view: string; params: Record<string, unknown> } {
  const attachments = steps
    .filter((s) => s.status === "ok" && s.output !== undefined)
    .slice(0, 4)
    .map((s) => ({ kind: "text", label: (s.label ?? s.action).slice(0, 60), text: asText(s.output).slice(0, 20_000) }));
  return { app: AGENT_APP, view: "panel", params: { prompt, send: true, source: "recipes", recipe: recipe.id, mode: recipe.mode, attachments } };
}

export function summarizeRun(status: RunRecord["status"], steps: StepResult[], recipe: Recipe): string {
  const ok = steps.filter((s) => s.status === "ok").length;
  const bad = steps.filter((s) => s.status === "error" || s.status === "denied");
  const skipped = steps.filter((s) => s.status === "skipped").map((s) => `Skipped ${stepName(s)}: ${s.error ?? "not run"}`);
  const head = steps.length ? `${ok}/${steps.length} steps done` : "";
  switch (status) {
    case "handoff": return [head, "handed to the agent", ...skipped].filter(Boolean).join(", ");
    case "skipped": return "Skipped";
    case "error": return bad[0]?.error ? `Failed: ${bad[0].error}` : skipped[0] ?? `${recipe.title} failed`;
    case "partial": {
      const notes = [...skipped, ...bad.map((b) => `${stepName(b)} ${b.status === "denied" ? "was not allowed" : "failed"}`)];
      return `${notes.join("; ") || head}${notes.length && head ? ` (${head})` : ""}`;
    }
    default: return head || "Done";
  }
}

// ---------------------------------------------------------------- routines made by hand or by the agent

const SCHEDULE_KEYS = ["every", "daily", "cron"] as const;

/** `15m`, `2h` (`2 hrs`, `2 hours`), `1d` or a plain number of minutes → a schedule form. */
function everyForm(v: unknown): ScheduleForm {
  let minutes: number;
  if (typeof v === "number") minutes = v;
  else if (typeof v === "string") {
    const m = /^\s*(\d+)\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?)?\s*$/i.exec(v);
    if (!m) throw new Error('"every" looks like 15m, 2h or 1d.');
    const n = Number(m[1]);
    const u = (m[2] ?? "m").toLowerCase()[0];
    minutes = u === "h" ? n * 60 : u === "d" ? n * 1440 : n;
  } else throw new Error('"every" looks like 15m, 2h or 1d.');
  if (!Number.isInteger(minutes) || minutes < 1) throw new Error('"every" must be a whole number of minutes, hours or days.');
  return minutes % 60 === 0 && minutes >= 60 ? { kind: "hours", every: minutes / 60 } : { kind: "minutes", every: minutes };
}

/** The schedule form from the simple arguments an agent gives: exactly one of `every`, `daily` (+ `days` / `weekdays`) or `cron`. */
export function scheduleFromArgs(a: Record<string, unknown>): ScheduleForm {
  const given = SCHEDULE_KEYS.filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== "");
  if (given.length !== 1) throw new Error("Give exactly one of every (like 30m or 2h), daily (like 08:30, with days or weekdays) or cron.");
  let form: ScheduleForm;
  if (given[0] === "every") form = everyForm(a.every);
  else if (given[0] === "cron") form = { kind: "cron", cron: String(a.cron).trim() };
  else {
    const at = String(a.daily).trim();
    const days = Array.isArray(a.days) ? a.days.map(Number) : [];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error("days are 0 (Sunday) to 6 (Saturday).");
    form = a.weekdays === true ? { kind: "weekdays", at } : days.length ? { kind: "days", at, days } : { kind: "daily", at };
  }
  const bad = validateSchedule(form);
  if (bad) throw new Error(bad);
  return form;
}

/** Keep the mode an agent asks for from going above Ask: a routine it makes runs later without anyone watching. */
export function modeForCreator(asked: unknown, createdBy: "you" | "agent"): Mode {
  const m: Mode = asked === "read" || asked === "ask" || asked === "full" ? asked : "ask";
  return createdBy === "agent" && m === "full" ? "ask" : m;
}

export function isHeartbeat(r: Pick<Routine, "kind">): boolean {
  return r.kind === "heartbeat";
}

/** Did this run fail in a way that should count toward switching the routine off? (Skipped steps and busy chats do not.) */
export function runFailed(rec: Pick<RunRecord, "status" | "steps" | "error">): boolean {
  return rec.status === "error" || !!rec.error || rec.steps.some((s) => s.status === "error" || s.status === "denied");
}
