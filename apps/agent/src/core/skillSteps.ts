// A skill used as a runbook: its steps are tracked while the run follows them, a step that says to check with the person
// holds everything that sends, publishes or deletes, and `{{name}}` asks for a value before it starts. All of it is read from
// the skill's own text, so a runbook is still an ordinary `SKILL.md`. Pure: the loop and the window use what this returns.
//
// What makes one, on purpose explicit (most skills are guidance with numbered lines, and tracking those would only cost calls):
//  - a "Steps", "Runbook" or "Checklist" heading over a list, or
//  - a numbered list with a stop in it ("Check with me before sending").
//
// A skill is guidance, not authority (CONTRACT § 3.9), and this keeps it so: its words never move into the system prompt
// (`interactionPrompt` names the steps by number; the text stays in the fenced attachment), and it can only tighten a run.
// Project playbooks (core/playbooks.ts) stay what they are: a team's published, versioned method with pinned tools.
import type { AgentHooks, ContextAttachment, PlanArtifact, PlanStep, RiskClass } from "./types";

export interface SkillStep {
  text: string;
  /** The run checks with the person here before it goes on. */
  stop?: true;
}
export interface SkillInput {
  name: string;
  label: string;
}
export interface SkillRunbook {
  steps: SkillStep[];
  inputs: SkillInput[];
}

const MIN_STEPS = 2;
const MAX_STEPS = 30;
const MAX_INPUTS = 12;
const STEP_CHARS = 400;
/** The longest value one input takes: a name, a link or a few lines; a document is attached instead. */
export const SKILL_INPUT_CHARS = 2_000;

/** The same placeholder a playbook step uses (core/playbooks.ts). */
const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,39})\}\}/g;
const STEPS_HEADING = /^(#{1,6})\s+(?:the\s+)?(?:steps|runbook|checklist)\s*:?\s*$/i;
const NUMBERED = /^ {0,3}\d{1,3}[.)]\s+(.+)$/;
const ITEM = /^ {0,3}(?:\d{1,3}[.)]|[-*+](?:\s+\[[ xX]\])?)\s+(.+)$/;
const STOP = /^(?:(?:stop|pause)\b[^.]*\b(?:me|my)\b|(?:check|confirm) with me\b|ask me (?:before|first|to (?:approve|confirm))\b|wait for (?:me\b|my (?:ok|okay|approval|answer|go-ahead)\b)|get my (?:ok|okay|approval)\b)/i;

const plain = (s: string): string => s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
const isStop = (text: string): boolean => STOP.test(text);

/** The items of the first list in `lines`: each with the indented lines under it folded in; code blocks are skipped. */
function listItems(lines: readonly string[], item: RegExp): string[] {
  const out: string[] = [];
  let code = false;
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) { code = !code; continue; }
    if (code) continue;
    const m = item.exec(line);
    if (m) out.push(m[1] ?? "");
    else if (out.length && /^\s{2,}\S/.test(line)) out[out.length - 1] += ` ${line.trim()}`;
    else if (out.length && line.trim()) break; // the list ended
  }
  return out;
}

/** The runbook a skill's text describes; undefined when it is plain guidance. */
export function skillRunbook(body: string): SkillRunbook | undefined {
  const lines = String(body ?? "").replace(/\r\n?/g, "\n").split("\n");
  const inputs = skillInputs(body);
  const at = lines.findIndex((l) => STEPS_HEADING.test(l));
  let items: string[];
  if (at >= 0) {
    const level = STEPS_HEADING.exec(lines[at] ?? "")?.[1]?.length ?? 1;
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((l) => { const h = /^(#{1,6})\s/.exec(l); return !!h && (h[1]?.length ?? 9) <= level; });
    items = listItems(end < 0 ? rest : rest.slice(0, end), ITEM);
  } else {
    items = listItems(lines, NUMBERED);
    if (!items.some((t) => isStop(plain(t)))) items = [];
  }
  const steps = items.map(plain).filter(Boolean).slice(0, MAX_STEPS).map((t): SkillStep => ({ text: t.length > STEP_CHARS ? `${t.slice(0, STEP_CHARS - 1)}…` : t, ...(isStop(t) ? { stop: true as const } : {}) }));
  if (steps.length < MIN_STEPS) return inputs.length ? { steps: [], inputs } : undefined;
  return { steps, inputs };
}

/** The values a skill asks for, in the order they appear: `{{client_name}}` is "Client name". */
export function skillInputs(body: string): SkillInput[] {
  const names = new Set<string>();
  for (const [, name] of String(body ?? "").matchAll(PLACEHOLDER)) if (name) names.add(name);
  return [...names].slice(0, MAX_INPUTS).map((name) => {
    const words = name.replace(/_+/g, " ").trim();
    return { name, label: `${words.charAt(0).toUpperCase()}${words.slice(1)}` };
  });
}

/** The skill's text with the person's values in it. One that is missing stays as it is written, so the agent asks for it. */
export function fillSkillInputs(body: string, values: Readonly<Record<string, string>>): string {
  return body.replace(PLACEHOLDER, (all, name: string) => (Object.hasOwn(values, name) && values[name]?.trim() ? values[name].trim().slice(0, SKILL_INPUT_CHARS) : all));
}

/** One line about a skill's text, for the screens where it is read or changed; undefined for plain guidance. */
export function runbookWords(body: string): string | undefined {
  const book = skillRunbook(body);
  if (!book) return undefined;
  const stops = book.steps.filter((s) => s.stop).length;
  const parts = [
    ...(book.steps.length ? [`Shows its ${book.steps.length} steps as they are done`] : []),
    ...(stops ? [stops === 1 ? "checks with you once" : `checks with you ${stops} times`] : []),
    ...(book.inputs.length ? [`asks for ${book.inputs.map((i) => i.label.toLowerCase()).join(", ")} first`] : []),
  ];
  const line = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
}

/**
 * The plan a run follows when the message invokes a runbook (the first one, when it names several). It is "approved" because
 * the person started it by name; it grants nothing, exactly like a plan they approved.
 */
export function skillPlan(attachments: readonly ContextAttachment[] | undefined, now: number, newId: (prefix: string) => string): PlanArtifact | undefined {
  for (const a of attachments ?? []) {
    if (a.kind !== "skill") continue;
    const book = skillRunbook(a.text);
    if (!book?.steps.length) continue;
    const steps = book.steps.map((s, i): PlanStep => ({ id: `s${i + 1}`, text: s.text, status: "pending", ...(s.stop ? { stop: true as const } : {}) }));
    return { id: newId("plan"), title: `/${a.label}`, summary: "", skill: a.label, steps, status: "approved", createdAt: now, approvedAt: now };
  }
  return undefined;
}

/** Whether the next thing to do in a skill's plan is a stop: the run ended there, and the chat's next message goes on from it. */
export function waitingAtStop(plan: Pick<PlanArtifact, "steps">): boolean {
  return plan.steps.find((s) => s.status !== "done")?.stop === true;
}

/** No step was ever marked: the agent did not use the plan (an outside agent keeps its own), so there is nothing to show. */
export const untouched = (plan: Pick<PlanArtifact, "steps">): boolean => plan.steps.every((s) => s.status === "pending");

const LEAVES: ReadonlySet<RiskClass> = new Set<RiskClass>(["write_external", "send_publish", "destructive", "credential"]);

/** The skill whose text has a stop, among everything attached to a message: any one of them holds the run, not only the one it follows. */
export function skillWithStop(attachments: readonly ContextAttachment[] | undefined): string | undefined {
  return attachments?.find((a) => a.kind === "skill" && skillRunbook(a.text)?.steps.some((s) => s.stop))?.label;
}

/** The skill a plan came from, when the plan has a stop in it. */
export const planWithStop = (plan: Pick<PlanArtifact, "skill" | "steps"> | undefined): string | undefined => (plan?.skill && plan.steps.some((s) => s.stop) ? plan.skill : undefined);

/**
 * Whether a skill's plan stays with the chat after its run. It does when the run ended at a stop, and when it failed or was
 * stopped with one still to come: "continue" then keeps the hold instead of sending unasked.
 */
export function keepSkillPlan(plan: Pick<PlanArtifact, "steps">, finished: boolean): boolean {
  if (!finished) return plan.steps.some((s) => s.stop && s.status !== "done");
  return waitingAtStop(plan) && !untouched(plan);
}

/**
 * A skill with a stop holds what cannot be taken back for the whole run, whatever the chat's mode: the person approves each
 * send, publish and delete. It does not wait for the stop to be reached, because only the model says when that is.
 * `existing` runs first and its answer stands when it is stricter.
 */
export function holdForStops(skill: string | undefined, existing?: AgentHooks): AgentHooks | undefined {
  if (!skill) return existing;
  return {
    ...existing,
    beforeToolCall: async (ctx) => {
      const first = await existing?.beforeToolCall?.(ctx);
      if (first?.decision === "deny" || !LEAVES.has(ctx.risk)) return first;
      return { ...first, decision: "ask", hookId: "skill", reason: `/${skill} checks with you before anything is sent, published or deleted.` };
    },
  };
}
