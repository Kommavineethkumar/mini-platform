// "The bar knows the pane", a dry run in the Capital pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files, the Browser, the Editor, Focus, Recipes, the Reader and the Agent draw theirs; this is
// Capital's. Capital's changes are all local, so the bar runs them on Return with no confirm step, the deletes included:
// arrowing onto Plan an hour, Close an hour, Delete an hour, or adding, completing, updating or deleting an opportunity, or
// queueing or updating an agent task, now shows what it would do first. Capital answers most of these with one undo
// (undo.ts), so the look before the press also says whether Undo in the bar could take it back. The bar's own Undo row for
// a planned hour or a new opportunity is a delete with the record's id, so it gets the same look.
//
// Pure: worked out only from what the view already holds (the hours, backlog and tasks as last read, the workspace and
// today's date), by the worker's own checks and in its order. Nothing is read, written, stored or sent. The sentence for the
// shell names times, dates and counts, never what an hour or opportunity is called; the strip inside the pane does.
import { categories, type Row } from "./core";
import { CHANGED_SINCE, undoChanged, undoDeleted, undoMade } from "./undo";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** What the view holds, read when the shell asks. */
export interface CapitalDryContext {
  /** Capital has read its records at least once in this workspace. */
  loaded: boolean;
  hours: readonly Row[];
  backlog: readonly Row[];
  tasks: readonly Row[];
  /** The most hours the view reads; with this many listed, an hour not among them may still be kept. */
  hourLimit: number;
  /** The workspace the view shows. */
  workspace: string | undefined;
  /** Today as YYYY-MM-DD, local. */
  today: string;
}

export type CapitalDryAction = "plan" | "close" | "updateHour" | "deleteHour" | "add" | "complete" | "update" | "deleteItem" | "queue" | "task";
export type CapitalDryRun =
  | { kind: "plan"; intention: string; date: string; startTime: string; category: string; workMode: string; others: number; undo: boolean }
  | { kind: "close"; hour: Row; score: number; focus: number; energy: string; interruptions: number; followUp: boolean; again: boolean; undo: boolean }
  | { kind: "updateHour"; hour: Row; renamed: string | null; to: { date: string; startTime: string } | null; others: number; undo: boolean }
  | { kind: "deleteHour"; hour: Row; undo: boolean }
  | { kind: "add"; title: string; minutes: number; energy: string; category: string; undo: boolean }
  | { kind: "complete"; item: Row; already: boolean; undo: boolean }
  | { kind: "update"; item: Row; changes: string[]; undo: boolean }
  | { kind: "deleteItem"; item: Row; undo: boolean }
  | { kind: "queue"; title: string; instructions: boolean }
  | { kind: "task"; task: Row; from: string; to: string }
  | { kind: "gone"; action: CapitalDryAction; what: "hour" | "opportunity" }
  | { kind: "unknown"; action: CapitalDryAction; why: string }
  | { kind: "refused"; action: CapitalDryAction; problem: string };

export type DryResult = { run: CapitalDryRun; label: string };

const ACTIONS: Record<string, CapitalDryAction> = {
  "capital.hour.plan.v1": "plan",
  "capital.hour.close.v1": "close",
  "capital.hour.update.v1": "updateHour",
  "capital.hour.delete.v1": "deleteHour",
  "capital.backlog.add.v1": "add",
  "capital.backlog.complete.v1": "complete",
  "capital.backlog.update.v1": "update",
  "capital.backlog.delete.v1": "deleteItem",
  "capital.task.queue.v1": "queue",
  "capital.task.update.v1": "task",
};

const MODES = ["human", "agent", "oversight"] as const;
const ENERGIES = ["Low", "Medium", "High"] as const;
const TASK_STATUS: Record<string, string> = { inbox: "in the inbox", queued: "queued", running: "running", completed: "completed", cancelled: "cancelled", needs_input: "waiting for input" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LABEL_MAX = 120;
const NAME_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

/** What a missing field is called in a sentence. */
const NEEDS: Record<string, string> = {
  intention: "an intention", category: "a category", workMode: "a work mode", date: "a date", startTime: "a start time",
  id: "which one it is", actualActivity: "what you did", score: "a value", focus: "a focus score", energy: "an energy",
  interruptions: "the interruptions", title: "a title", minutes: "the minutes", status: "a status",
};
const REQUIRED: Record<CapitalDryAction, readonly string[]> = {
  plan: ["intention", "category", "workMode", "date", "startTime"],
  close: ["id", "actualActivity", "score", "focus", "energy", "interruptions"],
  updateHour: ["id"], deleteHour: ["id"], add: ["title", "category", "energy", "minutes"], complete: ["id"], update: ["id"], deleteItem: ["id"],
  queue: ["title"], task: ["id", "status"],
};
/** The fields of an opportunity an update can change, as the strip names them. */
const UPDATE_FIELDS: readonly [string, string][] = [["title", "title"], ["category", "category"], ["energy", "energy"], ["minutes", "minutes"], ["expectedOutput", "expected output"], ["status", "status"]];

const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** One line, invisible characters made visible, long ones cut. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(HIDDEN, "�").replace(/\s+/g, " ").trim();
  // A cut that lands inside an emoji drops its first half too, so no broken character is shown.
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
};
const quoted = (v: unknown, fallback: string): string => (str(v).trim() ? `“${short(str(v))}”` : fallback);
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? `${(tries[tries.length - 1] ?? "").slice(0, LABEL_MAX - 1)}…`;
const plural = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "an 8-minute", "a 30-minute": the article goes by how the number is said (eight, eleven and eighteen start with a vowel). */
const aMinute = (n: number): string => { const d = String(n); return `${d.startsWith("8") || (d.length % 3 === 2 && /^1[18]/.test(d)) ? "an" : "a"} ${d}-minute`; };
/** "a, b and c". */
const listed = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const filled = (v: unknown): boolean => v !== undefined && !(typeof v === "string" && !v.trim());

/** The day after `day` (YYYY-MM-DD), or "" when it is not a date. */
function nextDay(day: string): string {
  if (!DATE.test(day)) return "";
  const d = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** "today", "tomorrow" or "on 2026-12-14". */
export function dayWords(date: string, today: string): string {
  if (date === today) return "today";
  if (date && date === nextDay(today)) return "tomorrow";
  return date ? `on ${date}` : "on no date";
}
/** "at 14:00 today": when an hour is, with no word of what it is. */
export const whenOf = (row: Row, today: string): string => `at ${str(row.startTime) || "no time"} ${dayWords(str(row.date), today)}`;

const refused = (action: CapitalDryAction, problem: string): DryResult => ({
  run: { kind: "refused", action, problem },
  label: fitLabel(`Capital would refuse this: ${problem.charAt(0).toLowerCase()}${problem.slice(1).replace(/\.$/, "")}`, "Capital would refuse this"),
});
const unknown = (action: CapitalDryAction, why: string, label: string): DryResult => ({ run: { kind: "unknown", action, why }, label: fitLabel(label) });
const notRead = (action: CapitalDryAction): DryResult =>
  unknown(action, "Capital hasn't read its hours, backlog and tasks yet. It checks them when the action runs.", "Capital hasn't read its records yet, so it can't tell what this would change");

/** The fields still to fill, as the worker would ask for them, or null when none is missing. */
function stillNeeds(action: CapitalDryAction, input: DryAsk["input"]): DryResult | null {
  const missing = REQUIRED[action].filter((f) => !filled(input[f]));
  if (!missing.length) return null;
  const words = listed(missing.map((f) => NEEDS[f] ?? f));
  return { run: { kind: "refused", action, problem: `It still needs ${words}.` }, label: fitLabel(`Capital needs ${words} first`, "Capital needs more before it can do this") };
}

/** Which listed record `id` is, or a result saying why there is none to draw. */
function find(action: CapitalDryAction, rows: readonly Row[], id: string, what: "hour" | "opportunity" | "agent task", full: boolean): Row | DryResult {
  const row = rows.find((r) => r.id === id);
  if (row) return row;
  if (full) return unknown(action, `That ${what} is not among the ones Capital lists here. It checks when the action runs.`, `Capital can't tell: that ${what} is not among the ones it lists`);
  return refused(action, `There is no such ${what} in Capital.`);
}
const isResult = (v: Row | DryResult): v is DryResult => "run" in v && "label" in v && !("id" in v);

/** A row as the worker would save it, to ask undo.ts whether its way back fits. */
const asSaved = (values: Record<string, unknown>, before?: Row): Row => {
  const stamp = new Date(0).toISOString();
  return { ...(before ?? {}), ...values, id: before?.id ?? "preview-0000000000000000", createdAt: before?.createdAt ?? stamp, updatedAt: stamp };
};

function planRun(input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds("plan", input);
  if (needs) return needs;
  const date = str(input.date).trim(), startTime = str(input.startTime).trim();
  if (!DATE.test(date) || !TIME.test(startTime)) return refused("plan", "The date must read like 2026-12-14 and the time like 14:00.");
  const category = str(input.category).trim(), workMode = str(input.workMode).trim();
  if (!(categories as readonly string[]).includes(category)) return refused("plan", "That category is not one of Capital's six.");
  if (!(MODES as readonly string[]).includes(workMode)) return refused("plan", "The work mode must be human, agent or oversight.");
  const intention = str(input.intention).trim();
  const row = asSaved({ date, startTime, intention, category, workMode, expectedOutput: str(input.expectedOutput), status: "planned" });
  const others = ctx.hours.filter((h) => h.date === date && h.startTime === startTime).length;
  const run: CapitalDryRun = { kind: "plan", intention, date, startTime, category, workMode, others, undo: !!undoMade("hour", row, ws) };
  const when = `at ${startTime} ${dayWords(date, ctx.today)}`;
  const label = !ctx.loaded
    ? fitLabel(`Would plan an hour ${when}`)
    : others
      ? fitLabel(`Would plan an hour ${when}, beside ${plural(others, "other hour", "other hours")} at that time`, `Would plan an hour ${when}`)
      : fitLabel(`Would plan an hour ${when}`);
  return { run, label };
}

function closeRun(input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds("close", input);
  if (needs) return needs;
  for (const field of ["score", "focus"] as const) {
    const v = input[field];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) return refused("close", `The ${field === "score" ? "value" : "focus"} must be a whole number from 1 to 5.`);
  }
  const n = input.interruptions;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return refused("close", "Interruptions must be a whole number, 0 or more.");
  if (!ctx.loaded) return notRead("close");
  const found = find("close", ctx.hours, str(input.id).trim(), "hour", ctx.hours.length >= ctx.hourLimit);
  if (isResult(found)) return found;
  const energy = str(input.energy).trim();
  if (!(ENERGIES as readonly string[]).includes(energy)) return refused("close", "The energy must be Low, Medium or High.");
  const score = Number(input.score), focus = Number(input.focus);
  const next = asSaved({ actualActivity: str(input.actualActivity).trim(), output: str(input.output), score, focus, energy, interruptions: n, notes: str(input.notes), followUp: str(input.followUp), status: "completed" }, found);
  const again = found.status === "completed";
  const run: CapitalDryRun = { kind: "close", hour: found, score, focus, energy, interruptions: n, followUp: !!str(input.followUp).trim(), again, undo: !!undoChanged("hour", found, next, ws) };
  const when = whenOf(found, ctx.today);
  const label = again
    ? fitLabel(`Would replace the close-out of the hour ${when}`)
    : fitLabel(`Would close the hour ${when}, value ${score} and focus ${focus} of 5`, `Would close the hour ${when}`);
  return { run, label };
}

/** Move an hour or say something else about it, as the worker would: a date and a start time go together. */
function updateHourRun(input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds("updateHour", input);
  if (needs) return needs;
  if (input.intention !== undefined && !str(input.intention).trim()) return refused("updateHour", "The intention can't be empty.");
  const moves = input.date !== undefined || input.startTime !== undefined;
  const date = str(input.date).trim(), startTime = str(input.startTime).trim();
  if (moves && (!DATE.test(date) || !TIME.test(startTime))) return refused("updateHour", "To move an hour it needs both a date like 2026-12-14 and a time like 14:00.");
  if (input.intention === undefined && !moves) return refused("updateHour", "It still needs an intention, or a date and a start time.");
  if (!ctx.loaded) return notRead("updateHour");
  const found = find("updateHour", ctx.hours, str(input.id).trim(), "hour", ctx.hours.length >= ctx.hourLimit);
  if (isResult(found)) return found;
  const name = str(input.intention).trim();
  const renamed = name && name !== found.intention ? name : null;
  const to = moves && (date !== found.date || startTime !== found.startTime) ? { date, startTime } : null;
  const others = to ? ctx.hours.filter((h) => h.id !== found.id && h.date === date && h.startTime === startTime).length : 0;
  const next = asSaved({ ...(renamed ? { intention: renamed } : {}), ...(to ?? {}) }, found);
  const run: CapitalDryRun = { kind: "updateHour", hour: found, renamed, to, others, undo: !!undoChanged("hour", found, next, ws) };
  const when = whenOf(found, ctx.today);
  const moved = to ? `at ${startTime} ${dayWords(date, ctx.today)}` : "";
  const label = to
    ? fitLabel(`Would move the hour ${when} to ${moved.slice(3)}${renamed ? " and change its intention" : ""}`, `Would move an hour to ${moved.slice(3)}`)
    : fitLabel(renamed ? `Would change the intention of the hour ${when}` : "The hour would stay as it is");
  return { run, label };
}

/** Delete an hour or an opportunity, as `remove` in the worker would. */
function deleteRun(action: "deleteHour" | "deleteItem", input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds(action, input);
  if (needs) return needs;
  if (!ctx.loaded) return notRead(action);
  const hour = action === "deleteHour";
  const what = hour ? "hour" : "opportunity";
  const id = str(input.id).trim();
  const rows = hour ? ctx.hours : ctx.backlog;
  const row = rows.find((r) => r.id === id);
  const asUndo = input.expectedUpdatedAt !== undefined;
  if (!row) {
    if (hour && rows.length >= ctx.hourLimit) return unknown(action, "That hour is not among the ones Capital lists here. It checks when the action runs.", "Capital can't tell: that hour is not among the ones it lists");
    if (asUndo) return { run: { kind: "gone", action, what }, label: fitLabel(`That ${what} is already gone, so nothing would change`) };
    return refused(action, `There is no such ${what} in Capital.`);
  }
  if (asUndo && input.expectedUpdatedAt !== row.updatedAt) return refused(action, CHANGED_SINCE);
  const undo = !!undoDeleted(hour ? "hour" : "item", row, ws);
  if (hour) return { run: { kind: "deleteHour", hour: row, undo }, label: fitLabel(`Would delete the hour ${whenOf(row, ctx.today)}`) };
  return { run: { kind: "deleteItem", item: row, undo }, label: fitLabel(Number(row.minutes) > 0 ? `Would delete ${aMinute(Number(row.minutes))} opportunity from the backlog` : "Would delete an opportunity from the backlog") };
}

function addRun(input: DryAsk["input"], ws: unknown): DryResult {
  const needs = stillNeeds("add", input);
  if (needs) return needs;
  const minutes = input.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1) return refused("add", "The minutes must be a whole number, 1 or more.");
  const category = str(input.category).trim(), energy = str(input.energy).trim();
  if (!(categories as readonly string[]).includes(category)) return refused("add", "That category is not one of Capital's six.");
  if (!(ENERGIES as readonly string[]).includes(energy)) return refused("add", "The energy must be Low, Medium or High.");
  const title = str(input.title).trim();
  const row = asSaved({ title, category, energy, minutes, expectedOutput: str(input.expectedOutput), status: "open" });
  return { run: { kind: "add", title, minutes, energy, category, undo: !!undoMade("item", row, ws) }, label: fitLabel(`Would add ${aMinute(minutes)} opportunity to the backlog`) };
}

function completeRun(input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds("complete", input);
  if (needs) return needs;
  if (!ctx.loaded) return notRead("complete");
  const found = find("complete", ctx.backlog, str(input.id).trim(), "opportunity", false);
  if (isResult(found)) return found;
  const already = found.status === "completed";
  const run: CapitalDryRun = { kind: "complete", item: found, already, undo: !!undoChanged("item", found, asSaved({ status: "completed" }, found), ws) };
  return { run, label: fitLabel(already ? "That opportunity is already completed, so nothing would change" : "Would mark the opportunity completed and take it off the open backlog") };
}

function updateRun(input: DryAsk["input"], ctx: CapitalDryContext, ws: unknown): DryResult {
  const needs = stillNeeds("update", input);
  if (needs) return needs;
  if (input.title !== undefined && !str(input.title).trim()) return refused("update", "The title can't be empty.");
  if (input.category !== undefined && !(categories as readonly string[]).includes(str(input.category).trim())) return refused("update", "That category is not one of Capital's six.");
  if (input.energy !== undefined && !(ENERGIES as readonly string[]).includes(str(input.energy).trim())) return refused("update", "The energy must be Low, Medium or High.");
  if (input.status !== undefined && !["open", "completed"].includes(str(input.status).trim())) return refused("update", "The status must be open or completed.");
  if (input.expectedOutput !== undefined && typeof input.expectedOutput !== "string") return refused("update", "The expected output must be text.");
  if (input.minutes !== undefined && (typeof input.minutes !== "number" || !Number.isInteger(input.minutes) || input.minutes < 1)) return refused("update", "The minutes must be a whole number, 1 or more.");
  if (!ctx.loaded) return notRead("update");
  const found = find("update", ctx.backlog, str(input.id).trim(), "opportunity", false);
  if (isResult(found)) return found;
  const patch: Record<string, unknown> = {};
  for (const [f] of UPDATE_FIELDS) if (input[f] !== undefined) patch[f] = typeof input[f] === "string" && f !== "expectedOutput" ? str(input[f]).trim() : input[f];
  const changes = UPDATE_FIELDS.filter(([f]) => f in patch && patch[f] !== found[f]).map(([, words]) => words);
  const run: CapitalDryRun = { kind: "update", item: found, changes, undo: !!undoChanged("item", found, asSaved(patch, found), ws) };
  return { run, label: fitLabel(changes.length ? `Would change the opportunity's ${listed(changes)}` : "The opportunity would stay as it is") };
}

function queueRun(input: DryAsk["input"]): DryResult {
  const needs = stillNeeds("queue", input);
  if (needs) return needs;
  const run: CapitalDryRun = { kind: "queue", title: str(input.title).trim(), instructions: !!str(input.instructions).trim() };
  return { run, label: fitLabel("Would add a task to the Agent queue, without handing it to the Agent") };
}

function taskRun(input: DryAsk["input"], ctx: CapitalDryContext): DryResult {
  const needs = stillNeeds("task", input);
  if (needs) return needs;
  const to = str(input.status).trim();
  if (!TASK_STATUS[to]) return refused("task", "That is not a status an agent task can have.");
  if (!ctx.loaded) return notRead("task");
  const found = find("task", ctx.tasks, str(input.id).trim(), "agent task", false);
  if (isResult(found)) return found;
  const from = str(found.status);
  const run: CapitalDryRun = { kind: "task", task: found, from, to };
  return { run, label: fitLabel(from === to ? `The agent task would stay ${TASK_STATUS[to]}` : `Would mark the agent task ${TASK_STATUS[to]}; the Agent is not told`) };
}

/**
 * What Capital would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Capital does not dry-run (its reads, widgets, the backup and Share to Board, and putting a record back, whose record the
 * shell never sends as a plain value).
 */
export function capitalDryRun(ask: DryAsk, ctx: CapitalDryContext): DryResult | null {
  const op = ACTIONS[ask.action];
  if (!op) return null;
  const expected = ask.input.expectedWorkspace;
  if (typeof expected === "string" && expected && expected !== ctx.workspace) return refused(op, "That is for another workspace, not the one Capital shows.");
  const ws = typeof expected === "string" && expected ? expected : ctx.workspace;
  switch (op) {
    case "plan": return planRun(ask.input, ctx, ws);
    case "close": return closeRun(ask.input, ctx, ws);
    case "updateHour": return updateHourRun(ask.input, ctx, ws);
    case "deleteHour": case "deleteItem": return deleteRun(op, ask.input, ctx, ws);
    case "add": return addRun(ask.input, ws);
    case "complete": return completeRun(ask.input, ctx, ws);
    case "update": return updateRun(ask.input, ctx, ws);
    case "queue": return queueRun(ask.input);
    case "task": return taskRun(ask.input, ctx);
  }
}

const hourName = (row: Row) => quoted(row.intention, "The hour");
const itemName = (row: Row) => quoted(row.title, "The opportunity");

/** The heading of the strip: what would happen, in a few words. */
export function dryCaption(run: CapitalDryRun): string {
  switch (run.kind) {
    case "plan": return `${quoted(run.intention, "An hour")} would go on the plan`;
    case "close": return run.again ? `${hourName(run.hour)} would get a new close-out` : `${hourName(run.hour)} would be closed`;
    case "updateHour": return `${hourName(run.hour)} would ${run.to ? "move" : run.renamed ? "change" : "stay as it is"}`;
    case "deleteHour": return `${hourName(run.hour)} would come off the plan`;
    case "add": return `${quoted(run.title, "An opportunity")} would join the backlog`;
    case "complete": return run.already ? `${itemName(run.item)} is already completed` : `${itemName(run.item)} would be completed`;
    case "update": return run.changes.length ? `${itemName(run.item)} would change` : `${itemName(run.item)} would stay as it is`;
    case "deleteItem": return `${itemName(run.item)} would leave the backlog`;
    case "queue": return `${quoted(run.title, "A task")} would join the Agent queue`;
    case "task": return run.from === run.to ? `${quoted(run.task.title, "The agent task")} would stay as it is` : `${quoted(run.task.title, "The agent task")} would be marked ${TASK_STATUS[run.to] ?? run.to}`;
    case "gone": return `That ${run.what} is already gone`;
    case "unknown": return "Capital can't tell yet";
    case "refused": return "Capital would refuse this";
  }
}

/** The lines under it: when, what is kept, what else is at that time. */
export function dryDetail(run: CapitalDryRun, today: string): string[] {
  switch (run.kind) {
    case "plan": {
      const lines = [`At ${run.startTime} ${dayWords(run.date, today)}, ${run.category}, ${run.workMode} work, planned.`];
      if (run.others) lines.push(`${plural(run.others, "other hour starts", "other hours start")} then too; Capital keeps both.`);
      return lines;
    }
    case "close": {
      const lines = [`${whenOf(run.hour, today).replace(/^at/, "At")}: value ${run.score} and focus ${run.focus} of 5, ${run.energy} energy, ${plural(run.interruptions, "interruption", "interruptions")}.`];
      if (run.again) lines.push("It was already closed; this close-out would replace the one it has.");
      if (run.followUp) lines.push("The follow-up is kept with the hour; nothing is sent anywhere.");
      return lines;
    }
    case "updateHour": {
      const lines: string[] = [];
      if (run.to) lines.push(`${whenOf(run.hour, today).replace(/^at/, "From")} to ${run.to.startTime} ${dayWords(run.to.date, today)}.`);
      if (run.renamed) lines.push(`It would be called ${quoted(run.renamed, "the new intention")}.`);
      if (run.others) lines.push(`${plural(run.others, "other hour starts", "other hours start")} then too; Capital keeps both.`);
      return lines.length ? lines : ["What you typed is what it already has."];
    }
    case "deleteHour": return [`${whenOf(run.hour, today).replace(/^at/, "At")}, ${str(run.hour.status) === "completed" ? "closed, with its close-out" : "still planned"}.`];
    case "add": return [`${plural(run.minutes, "minute", "minutes")}, ${run.energy} energy, ${run.category}. It would be open.`];
    case "complete": return run.already ? ["Nothing would change but when it was last saved."] : ["It would leave the open backlog and its filters."];
    case "update": return run.changes.length ? [`Its ${listed(run.changes)} would change; the rest stays.`] : ["What you typed is what it already has."];
    case "deleteItem": return [`${plural(Number(run.item.minutes) || 0, "minute", "minutes")}, ${str(run.item.status) === "completed" ? "completed" : "open"}.`];
    case "queue": return [run.instructions ? "With your instructions, in the inbox." : "In the inbox, with no instructions.", "Nothing goes to the Agent until you press Hand to Agent."];
    case "task": return run.from === run.to ? ["It already has that status."] : [`From ${TASK_STATUS[run.from] ?? (run.from || "no status")} to ${TASK_STATUS[run.to] ?? run.to}. Only the status in Capital changes; the Agent is not told.`];
    case "gone": return ["Nothing would change."];
    case "unknown": return [run.why];
    case "refused": return [run.problem];
  }
}

/**
 * Whether Undo in the bar could take the change back (undo.ts), or null when there is nothing to say (Capital would refuse,
 * can't tell, or nothing would change). The undo is kept only for a change run from the bar, which is the only place this
 * strip shows.
 */
export function dryUndo(run: CapitalDryRun): string | null {
  const can = (what: string) => `For 10 minutes, Undo in the bar can ${what}, unless it changes again first.`;
  switch (run.kind) {
    case "plan": return run.undo ? can("take it off the plan again") : "Undo in the bar can't take this back: it is too large to keep a way back.";
    case "close": return run.undo ? can("put the hour back as it was") : "Undo in the bar can't take this back: the hour is too large to keep a way back.";
    case "updateHour": if (!run.to && !run.renamed) return null; return run.undo ? can("put the hour back as it was") : "Undo in the bar can't take this back: the hour is too large to keep a way back.";
    case "deleteHour": return run.undo ? "For 10 minutes, Undo in the bar can put it back on the plan." : "Undo in the bar can't take this back: the hour is too large to keep a way back.";
    case "add": return run.undo ? can("take it off the backlog again") : "Undo in the bar can't take this back: it is too large to keep a way back.";
    case "complete": if (run.already) return null; return run.undo ? can("put it back as it was") : "Undo in the bar can't take this back: it is too large to keep a way back.";
    case "update": if (!run.changes.length) return null; return run.undo ? can("put it back as it was") : "Undo in the bar can't take this back: it is too large to keep a way back.";
    case "deleteItem": return run.undo ? "For 10 minutes, Undo in the bar can put it back on the backlog." : "Undo in the bar can't take this back: it is too large to keep a way back.";
    case "queue": case "task": return "Undo in the bar can't take this back: Capital keeps no way back for agent tasks.";
    default: return null;
  }
}

/** The page a dry run belongs to, and the record or ghost it outlines there. */
export interface DryTarget { tab: "Today" | "Backlog" | "Agent queue"; id: string | null; ghost: boolean }
export function dryTarget(run: CapitalDryRun, today: string): DryTarget | null {
  switch (run.kind) {
    case "plan": return run.date === today ? { tab: "Today", id: null, ghost: true } : null;
    case "close": case "updateHour": case "deleteHour": return str(run.hour.date) === today ? { tab: "Today", id: run.hour.id, ghost: false } : null;
    case "add": return { tab: "Backlog", id: null, ghost: true };
    case "complete": case "update": case "deleteItem": return { tab: "Backlog", id: run.item.id, ghost: false };
    case "queue": return { tab: "Agent queue", id: null, ghost: true };
    case "task": return { tab: "Agent queue", id: run.task.id, ghost: false };
    default: return null;
  }
}
