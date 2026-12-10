// What a run tried to change and did not: named when the run ends, so a reply that reads as success cannot hide it.
import type { Step, TodoItem } from "./types";

/** What the reply ends with when the step limit stopped the run: that it is not finished, and what is still open. */
export function stepLimitNote(maxSteps: number, todo: readonly TodoItem[] | undefined, shown = 5): string {
  const open = (todo ?? []).filter((t) => t.status !== "done");
  const more = open.length > shown ? `; and ${open.length - shown} more` : "";
  const left = open.length ? ` Still open: ${open.slice(0, shown).map((t) => t.text).join("; ")}${more}.` : "";
  return `Stopped: the step limit (${maxSteps}) was reached, so this is not finished.${left} Ask me to continue if you want me to keep going.`;
}

/** A result that says the action was started and may still take effect: `settled: false` or `outcome: "unknown"`. */
export function outcomeUnknown(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const o = output as { settled?: unknown; outcome?: unknown };
  return o.settled === false || o.outcome === "unknown";
}

/**
 * The run's changing actions that did not go through: denied, failed, or ended with an unknown outcome
 * (`Step.unsettled`), and not followed by a plain success of the same action.
 *
 * A later success of the same action counts as the retry that worked, so a call corrected after a bad argument is not
 * reported. The cost: one failure among several calls of one action can go unlisted. Read-only actions are left out
 * (a failed look-up changes nothing), and so are steps that never tried to act: simulated ones, ones a page dialog
 * blocked, and the loop's own questions, plans and reviews.
 */
export function unresolvedSteps(steps: readonly Step[], readOnly: (action: string) => boolean): Step[] {
  const last = new Map<string, Step>();
  for (const s of steps) {
    if (s.kind !== "tool" || !s.action || s.blocked || s.simulated) continue;
    if (s.virtual && s.virtual !== "delegate" && s.virtual !== "handoff") continue;
    if (s.status === "ok" || s.status === "denied" || s.status === "error") last.set(s.action, s);
  }
  return [...last.entries()].filter(([action, s]) => (s.status !== "ok" || s.unsettled) && !readOnly(action)).map(([, s]) => s);
}

const UNKNOWN = "(outcome unknown)";

/** One label per step, for the person's notice and for a parent agent's report: `Send mail (denied)`. */
export function unresolvedLabels(steps: readonly Step[]): string[] {
  return steps.map((s) => `${s.title} ${s.status === "denied" ? "(denied)" : s.status === "ok" ? UNKNOWN : "(failed)"}`);
}

/** The labels as sentences: what did not happen, then what may or may not have. Empty when there is nothing to say. */
export function unresolvedSentences(labels: readonly string[], lead: string, shown = 5): string {
  const list = (all: string[]) => `${all.slice(0, shown).join(", ")}${all.length > shown ? ` and ${all.length - shown} more` : ""}.`;
  const failed = labels.filter((l) => !l.endsWith(UNKNOWN));
  const unknown = labels.filter((l) => l.endsWith(UNKNOWN));
  return [failed.length ? `${lead}: ${list(failed)}` : "", unknown.length ? `Not confirmed, it may still take effect: ${list(unknown)}` : ""].filter(Boolean).join(" ");
}

/**
 * The changes a run made that went through, one label per kind with a count: `Write a note (2)`. Reads, the loop's own
 * tools, simulated steps and steps with an unknown outcome are left out; a step with no recorded risk counts as a
 * read, so nothing is claimed that was not classified as a change.
 */
export function changesMade(steps: readonly Step[]): string[] {
  const counts = new Map<string, number>();
  for (const s of steps) {
    if (s.kind !== "tool" || s.status !== "ok" || s.virtual || s.simulated || s.blocked || s.unsettled) continue;
    if (!s.risk || s.risk === "read") continue;
    counts.set(s.title, (counts.get(s.title) ?? 0) + 1);
  }
  return [...counts].map(([title, n]) => (n > 1 ? `${title} (${n})` : title));
}

/** What a sub-agent already changed, as the sentence its parent reads so the same change is not made twice. */
export function changesMadeSentence(steps: readonly Step[], shown = 5): string {
  const made = changesMade(steps);
  if (!made.length) return "";
  return `Already done by the sub-agent, do not repeat: ${made.slice(0, shown).join(", ")}${made.length > shown ? ` and ${made.length - shown} more` : ""}.`;
}

/** The notice a run ends with when some of its changes did not happen, or may not have. */
export function unresolvedNotice(labels: readonly string[], shown = 5): string {
  return `${unresolvedSentences(labels, "Did not happen in this run", shown)} Check the reply against this.`;
}

/** How the note to a model that stopped with checklist items still under way begins. */
export const OPEN_WORK = "You stopped, but your checklist still shows work under way";

/** What a model is told when its reply ends while its own checklist has items in progress. */
export function openWorkNote(items: readonly string[], shown = 3): string {
  const more = items.length > shown ? ` (and ${items.length - shown} more)` : "";
  return `${OPEN_WORK}: ${items.slice(0, shown).join("; ")}${more}. Nothing happens after your reply ends, so do not promise to do it later. Either carry on now with a tool call, or mark each item done or blocked (with the reason) and give a final answer that says where things stand.`;
}

/** How the note to a model that ended its reply by announcing an action begins. */
export const PROMISED = "Your reply ended by saying what you were about to do";

const INTENT = /^(?:ok(?:ay)?[,.]?\s+|sure[,.]?\s+|now\s+|first[,.]?\s+|next[,.]?\s+)*(?:let me|i['’]ll|i will|i am going to|i['’]m going to|i['’]m now going to|i need to|i['’]ll now)\b/i;
const TO_THE_PERSON = /^(?:let me know|i['’]ll (?:be|wait|need)|i will (?:be|wait|need))\b/i;

/**
 * True when a reply's last sentence announces something the model is about to do ("Let me do that now.") instead of
 * reporting what happened. Nothing runs after a reply ends, so such a reply is a promise nobody keeps. A question, or
 * a sentence addressed to the person ("Let me know…", "I'll wait…"), is not one.
 */
export function promisesAction(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\?\s*$/.test(trimmed)) return false;
  const sentences = trimmed.split(/(?<=[.!:…])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
  const last = sentences[sentences.length - 1] ?? "";
  return INTENT.test(last) && !TO_THE_PERSON.test(last);
}

/** What a model is told when its reply ends on an announced action with no tool call behind it. */
export function promiseNote(): string {
  return `${PROMISED}, but you made no tool call, so nothing happened. Nothing runs after your reply ends. Make the tool call now, or, if you cannot, give a final answer that says plainly what was not done and why.`;
}
