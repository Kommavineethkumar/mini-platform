// The run timeline as data: what kind of work a step is, which steps fold into an "Explored …" batch, and the order a
// run's text, reasoning, notes and steps are shown in. Pure: the thread (parts.tsx) and the run view both render from it.
import type { Run, Step } from "../../core/types";

export type StepFamily = "edit" | "command" | "read" | "page" | "mcp" | "subagent" | "question" | "plan" | "review" | "escalate" | "other";

const shortAction = (id = "") => id.replace(/\.v\d+$/, "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const EDIT_ACTION = /^(editor\.write|notes\.(create|update)|files\.write)|\.(write|create|update|edit|delete|remove|rename|move|append|patch|replace)\b/;
const READ_ACTION = /\.(read|get|list|search|find|open|snapshot|query|fetch|recall)/;
/** Acting on a page (a click, typing, a key, a form), as against looking at it: these are not "pages" in a count of pages. */
const PAGE_ACTION = /^browser\.(click|type|press|fill|fill_form|select)\b/;
const SEARCH_ACTION = /\.(search|find|query|list|grep|glob|recall)/;

/** What kind of work a step is, for the group's summary and the step's own view. */
export function stepFamily(step: Step): StepFamily {
  // A local agent's report on its own work: shown as it was told, never as a Mini read, edit or command.
  if (step.kind === "agent") return "other";
  if (step.virtualKind === "escalate") return "escalate";
  if (step.virtualKind === "fanout" || step.children?.length || step.virtual === "delegate" || step.virtual === "handoff" || step.subRunId) return "subagent";
  if (step.virtual === "ask") return "question";
  if (step.virtual === "plan") return "plan";
  if (step.virtual === "review") return "review";
  const a = shortAction(step.action);
  if (a.startsWith("terminal.") || typeof rec(step.input).command === "string") return "command";
  if (a.startsWith("mcp.")) return "mcp";
  if (step.diff || EDIT_ACTION.test(a)) return "edit";
  if (PAGE_ACTION.test(a)) return "page";
  if (READ_ACTION.test(a) || a.startsWith("browser.")) return "read";
  return "other";
}

const FAMILY_NOUN: Record<StepFamily, [string, string]> = {
  read: ["read", "reads"], page: ["action on a page", "actions on pages"], edit: ["edit", "edits"], command: ["command", "commands"], mcp: ["MCP call", "MCP calls"], subagent: ["helper", "helpers"],
  question: ["question", "questions"], plan: ["plan", "plans"], review: ["review", "reviews"], escalate: ["escalation", "escalations"], other: ["other", "other"],
};
const FAMILY_ORDER: StepFamily[] = ["read", "page", "edit", "command", "mcp", "subagent", "question", "plan", "review", "escalate", "other"];

/** "3 reads, 2 edits, 1 command": steps counted by family. */
export function familySummary(all: readonly Step[]): string {
  // A script is counted by the calls it made, not as one more beside them.
  const led = new Set(all.flatMap((s) => (s.batch ? [s.batch] : [])));
  const steps = all.filter((s) => !led.has(s.id));
  const n = new Map<StepFamily, number>();
  // What was only tried out is not counted as if it had been done.
  const held = steps.filter((s) => s.simulated).length;
  for (const s of steps) {
    if (s.simulated) continue;
    const f = stepFamily(s);
    // One call that fans out to sub-agents is that many sub-tasks, not one.
    n.set(f, (n.get(f) ?? 0) + (f === "subagent" && s.children?.length ? s.children.length : 1));
  }
  return [...FAMILY_ORDER.filter((f) => n.has(f)).map((f) => `${n.get(f)} ${FAMILY_NOUN[f][n.get(f) === 1 ? 0 : 1]}`), ...(held ? [`${held} not done`] : [])].join(", ");
}

/**
 * A step that may fold into an "Explored …" batch: a read that finished or is still going. Anything that changed
 * something, waits for the person, failed, was refused, or was only simulated stays a row of its own.
 */
export function isExplore(step: Step): boolean {
  return step.kind === "tool" && (step.status === "ok" || step.status === "running") && !step.error && !step.diff && !step.simulated && !step.customs && stepFamily(step) === "read";
}

/** `script`: a script's own step (`run_script`), with every call it made under it. */
export type StepGroup = { kind: "explore"; steps: Step[] } | { kind: "step"; step: Step } | { kind: "script"; step: Step; steps: Step[] };

export const isScript = (step: Pick<Step, "action">): boolean => step.action === "agent.run.script.v1";

/** Consecutive reads become one batch (two or more); every other step, and a lone read, is its own row. */
export function groupSteps(steps: readonly Step[]): StepGroup[] {
  const out: StepGroup[] = [];
  const scripts = new Map<string, Step[]>();
  for (const step of steps) {
    const of = step.batch ? scripts.get(step.batch) : undefined;
    if (of) { of.push(step); continue; }
    if (isScript(step)) {
      const own: Step[] = [];
      scripts.set(step.id, own);
      out.push({ kind: "script", step, steps: own });
      continue;
    }
    const last = out[out.length - 1];
    if (!isExplore(step)) out.push({ kind: "step", step });
    else if (last?.kind === "explore") last.steps.push(step);
    else out.push({ kind: "explore", steps: [step] });
  }
  return out.map((g) => (g.kind === "explore" && g.steps.length === 1 ? { kind: "step", step: g.steps[0] } : g));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Reads one note (`notes.get`), as against its other reads (open to-dos, tags, history). */
const NOTE_READ = /^notes\.(get|read|open)$/;
/** Reads a file: the action of an app of files, or any read that was given a path. */
const FILE_READ = /^(files|editor)\./;
/** What a batch of reads looked at: "5 files, 2 searches". Only a file is called a file and a note a note; a read of anything
 *  else is "1 other read" beside them, and "2 reads" when there is nothing else to name. A page that did not open was not looked at: "1 page not opened". */
export function exploreCounts(steps: readonly Step[]): string {
  let files = 0;
  let notes = 0;
  let others = 0;
  let searches = 0;
  let pages = 0;
  let missed = 0;
  let opening = 0;
  let chats = 0;
  for (const s of steps) {
    const a = shortAction(s.action);
    if (/^agent\.conversations\.read(\.v\d+)?$/.test(a)) chats++;
    else if (a.startsWith("browser.") || typeof rec(s.input).url === "string") {
      if (s.status === "error" || s.status === "denied") missed++;
      // A page still on its way has not been looked at yet.
      else if ((s.status === "running" || s.status === "waiting") && typeof rec(s.input).url === "string") opening++;
      else pages++;
    }
    else if (SEARCH_ACTION.test(a)) searches++;
    else if (NOTE_READ.test(a)) notes++;
    else if (FILE_READ.test(a) || typeof rec(s.input).path === "string") files++;
    else others++;
  }
  const named = [files ? plural(files, "file") : "", notes ? plural(notes, "note") : "", chats ? plural(chats, "chat") : "", searches ? plural(searches, "search", "searches") : "", pages ? plural(pages, "page") : "", opening ? `${plural(opening, "page")} opening` : "", missed ? `${plural(missed, "page")} not opened` : ""].filter(Boolean);
  if (others) named.push(plural(others, named.length ? "other read" : "read"));
  return named.join(", ");
}

/** How long a set of steps took, from the first start to the last end (`now` for one still going). */
export function stepsSpan(steps: readonly Step[], now: number): number {
  if (!steps.length) return 0;
  return Math.max(0, Math.max(...steps.map((s) => s.endedAt ?? now)) - Math.min(...steps.map((s) => s.startedAt)));
}

export type TimelineItem =
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string; ms?: number }
  | { kind: "note"; note: "steer" | "guard" | "info"; text: string; rules?: true }
  | { kind: "steps"; steps: Step[]; groups: StepGroup[] };

/**
 * A run in the order it is read: text, reasoning (with how long its model turn took, when that is known), notes, and
 * runs of consecutive steps with their reads batched.
 */
export function groupSegments(run: Pick<Run, "segments" | "steps" | "attempts">): TimelineItem[] {
  const stepById = new Map(run.steps.map((s) => [s.id, s]));
  // A model turn is thinking, text, then its tool calls: the next turn starts at the first text after steps. With one
  // attempt only, the turns line up with the run's model steps, which say how long each took.
  // A stop at the border before the first model turn (Customs, labs) is the loop's own note, not a turn.
  const border = (s: Step | undefined) => s?.kind === "model" && s.action === "customs";
  const turns = (run.attempts?.length ?? 0) > 1 ? [] : run.steps.filter((s) => s.kind === "model" && s.action !== "compact" && !border(s));
  let turn = 0;
  let afterSteps = false;
  const out: TimelineItem[] = [];
  for (const seg of run.segments) {
    if (seg.type === "steer") out.push({ kind: "note", note: "steer", text: seg.text });
    else if (seg.type === "notice") out.push({ kind: "note", note: seg.kind, text: seg.text, ...(seg.rules ? { rules: true as const } : {}) });
    else if (seg.type === "text" || seg.type === "thinking") {
      if (afterSteps) {
        turn++;
        afterSteps = false;
      }
      if (!seg.text.trim()) continue;
      if (seg.type === "text") out.push({ kind: "text", text: seg.text.trim() });
      else {
        const m = turns[turn];
        out.push({ kind: "thinking", text: seg.text.trim(), ...(m?.endedAt ? { ms: m.endedAt - m.startedAt } : {}) });
      }
    } else {
      const st = stepById.get(seg.stepId);
      // A local agent's own tool calls happen inside one reply, so text after them is still the same model turn.
      if (st?.kind !== "agent" && !border(st)) afterSteps = true;
      if (!st) continue;
      const last = out[out.length - 1];
      if (last?.kind === "steps") last.steps.push(st);
      else out.push({ kind: "steps", steps: [st], groups: [] });
    }
  }
  for (const item of out) if (item.kind === "steps") item.groups = groupSteps(item.steps);
  return out;
}

const num = (n: number) => n.toLocaleString("en-US");

/**
 * "Showing first 2,000 of 48,213 chars": how much of an output is on screen. Empty when all of it is. It lives here and
 * not with the full-output viewer so a step can say it without loading the viewer.
 */
export function truncationLabel(shown: number, total: number | undefined): string {
  if (!total || shown >= total) return "";
  return `Showing first ${num(shown)} of ${num(total)} chars`;
}
