// A plan before a big job. A small request goes straight ahead. When a job turns out big, the run stops changing things,
// looks around, and shows the person a short plan (`submit_plan`); nothing changes until they start it. The model is asked
// to do this by itself (`PLAN_FIRST_PROMPT`), and `PlanGate` holds it to it: the first change of a big job is not run, the
// run's guard goes to "look only" for the rest of the run (so the host refuses changes too, a sub-agent's included), and
// the run ends once its plan is shown. Pure, no I/O. Design: docs/design/agent-plan-first.md.
import { classifyActionRisk, mainInputText } from "./permissions";
import { stableStringify } from "./stall";
import type { ActionInfo, InteractionMode, Mode, PlanArtifact, PlanStep, Run, TodoItem } from "./types";
import { DELEGATE_PARALLEL_TOOL, DELEGATE_TOOL, HANDOFF_TOOL, PROJECT_ASK } from "./virtual-names";

/** A job is big with this many steps still open on its own checklist when it comes to its first change. */
export const BIG_LIST = 4;
/** And with this many different things changed, or about to be, in one run. */
export const BIG_SPREAD = 8;
/** The most steps a plan before a job may have: it is read on a small screen, before anything happens. */
export const SHORT_PLAN = 8;

export type PlanWhy = NonNullable<Run["planning"]>["why"];

/**
 * Whether a message in this chat may lead to a plan first. The chat's own choice wins; without one it is the person's
 * setting, except in Vibe, which they picked so that Mini does not stop to ask. Chat, Plan and Review change nothing.
 */
export function planFirstFor(o: { chat?: boolean; setting: boolean; mode: Mode; interactionMode?: InteractionMode }): boolean {
  if ((o.interactionMode ?? "act") !== "act" || o.mode === "read") return false;
  return o.chat ?? (o.setting && o.mode !== "full");
}

/** What the run is told from its first step. The same words all run, so the provider's cache keeps them. */
export const PLAN_FIRST_PROMPT = [
  "Small requests: just do them. Before a big job, show the person a plan and change nothing until they start it. A job is big when it takes four or more separate changes, reaches across several apps or files, or is hard to put back. Changes you know already and that fit one change_together list need no plan: the person sees the list.",
  "For a big job: read what you need first, then call submit_plan once. Write it for someone who is not technical: a short title, 2 to 7 steps in plain words that say what they will get, and only the risks they should know before they say yes. Do not describe a plan in your reply and wait; submit it.",
].join("\n");

/** What the run is told, after the history, while a plan it showed earlier still waits for the person. */
export function waitingPlanNote(plan: PlanArtifact): string {
  const steps = plan.steps.slice(0, 30).map((s, i) => `${i + 1}. (${s.id}) ${s.text.slice(0, 200)}`);
  return [
    `The plan "${plan.title.slice(0, 120)}" that you showed is not started. Its steps now:`,
    ...steps,
    "If the person's latest message plainly says to go ahead with it, call start_plan (name the steps they told you to leave out). If they want it changed, submit the changed plan. If they ask for something else, do that and leave the plan alone.",
  ].join("\n");
}

/** Whether a typed message can be a go-ahead at all: a question never is. The model reads the rest. */
export const mayStart = (words: string): boolean => !!words.trim() && !/[?？؟]/u.test(words);

const ADDS = /(?:^|[._])(?:create|add|new|insert|append)(?:[._]|$)/i;
const COMMANDS = /(?:^|\.)(?:terminal|command|process|bash_background)(?:\.|$)/i;
const REACHES: ReadonlySet<string> = new Set([DELEGATE_TOOL, DELEGATE_PARALLEL_TOOL, HANDOFF_TOOL, PROJECT_ASK, "bash_background"]);

/**
 * What a call would change, as a key that is the same for the same thing, or undefined for a call that only looks. Adding
 * new things with one action counts once ("add these ten to my list" is one simple step), and so do commands: many of them
 * only look, and which ones cannot be told from here.
 */
export function changeKey(name: string, action: Pick<ActionInfo, "id" | "sideEffect"> | undefined, input: unknown): string | undefined {
  if (!action) {
    if (!REACHES.has(name)) return undefined;
    const i = (input ?? {}) as { mode?: unknown; role?: unknown };
    if (name === DELEGATE_TOOL && (i.mode === "read" || i.role === "explore" || i.role === "reviewer" || i.role === "researcher" || i.role === "planner")) return undefined;
    return name === "bash_background" ? "command" : name;
  }
  if (action.sideEffect === "none" || classifyActionRisk(action.id, action, input) === "read") return undefined;
  if (COMMANDS.test(action.id)) return "command";
  if (ADDS.test(action.id)) return action.id;
  const i = (input ?? {}) as { id?: unknown };
  const app = action.id.split(".")[0] ?? "";
  return `${app}:${typeof i.id === "string" && i.id ? i.id : mainInputText(input) ?? stableStringify(input)}`;
}

/** Follows one run: small until it is big, then held until its plan is shown. */
export class PlanGate {
  private readonly changed = new Set<string>();
  /** What the model's current reply would change: seen before any of it runs, so a big batch is held whole. */
  private coming = new Set<string>();
  shown = false;
  started = false;
  /** `waiting`: a plan it showed earlier is not started yet. */
  constructor(private why?: PlanWhy, private waiting = false) {}

  get planning(): PlanWhy | undefined {
    return this.why;
  }
  batch(keys: readonly (string | undefined)[]): void {
    this.coming = new Set(keys.filter((k): k is string => !!k));
  }
  /** A change went through. */
  note(key: string | undefined): void {
    if (key) this.changed.add(key);
  }
  /**
   * Whether this change must wait: for a plan (`"plan"`, and once one had to, every later one does), or once for the model to
   * say whether the person started the plan it already showed (`"waiting"`).
   */
  holds(key: string | undefined, todo: readonly TodoItem[] | undefined): "plan" | "waiting" | undefined {
    if (!key || this.started) return undefined;
    if (this.waiting) {
      this.waiting = false;
      return "waiting";
    }
    if (!this.why) {
      const open = (todo ?? []).filter((t) => t.status === "pending" || t.status === "in_progress").length;
      if (open >= BIG_LIST) this.why = "list";
      else if (new Set([...this.changed, ...this.coming, key]).size >= BIG_SPREAD) this.why = "spread";
    }
    return this.why ? "plan" : undefined;
  }
  /** The person started the plan: the run is free to carry it out. */
  start(): void {
    this.waiting = false;
    this.started = true;
  }
  /** The model showed a plan of its own accord, or was held to one: nothing changes after it. */
  show(): void {
    this.shown = true;
  }
}

/** What the model reads in place of the result of a change that waits for a plan. */
export function planHeldNote(why: PlanWhy, already: number): string {
  const lead = why === "asked" ? "the person asked for changes to the plan, so they see the new one first" : `this is a big job (${why === "list" ? "your checklist has several steps left" : "it changes many different things"}), so the person sees a plan first`;
  return `Not done: ${lead}.${already ? ` What you changed so far stays; plan only the rest.` : ""} From now on you can only look. Read what you still need, then call submit_plan with a few short steps in plain words. Nothing changes until they start it.`;
}

/** What the model reads, once, when it starts to change things while a plan it showed still waits. */
export const PLAN_WAITS = "Not done yet: the plan you showed is not started. If the person's latest message says to go ahead with it, call start_plan first. If it wants the plan changed, submit the changed plan. If it asks for something else that is small, make this call again.";

/** After the history, for a run that begins because the person sent the plan back. */
export const PLAN_SENT_BACK = "The person wants the plan you showed changed as their latest message says. You can only look until they start a plan. Call submit_plan with the changed one.";

/** What the model is told when it ends its reply without showing the plan it was held to. */
export const PLAN_OWED = "You stopped without showing the plan. Nothing more was changed, and nothing will be from this reply. Call submit_plan now with what you would do, as a few short steps in plain words.";

/** The last resort for a model that never submits one: its own checklist, as the plan. Undefined when there is none to show. */
export function planFromList(o: { title: string; todo?: readonly TodoItem[]; id: string; now: number }): PlanArtifact | undefined {
  const open = (o.todo ?? []).filter((t) => t.status !== "done").slice(0, 30);
  if (!open.length) return undefined;
  return { id: o.id, title: o.title, summary: "", steps: open.map((t, i): PlanStep => ({ id: `s${i + 1}`, text: t.text, status: "pending" })), status: "draft", createdAt: o.now };
}

/** Steps as the person left them. A step they reworded is their own now, so what the agent noted on the old words goes. */
export function editedSteps(before: readonly PlanStep[], rows: readonly { id?: string; text: string }[]): PlanStep[] {
  const used = new Set(before.map((s) => s.id));
  let n = before.length;
  const fresh = () => { do n++; while (used.has(`s${n}`)); used.add(`s${n}`); return `s${n}`; };
  return rows.flatMap((r): PlanStep[] => {
    const text = r.text.replace(/\s+/g, " ").trim().slice(0, 500);
    if (!text) return [];
    const was = r.id ? before.find((s) => s.id === r.id) : undefined;
    return [was ? (was.text === text ? was : { id: was.id, text, status: "pending" }) : { id: fresh(), text, status: "pending" }];
  });
}
