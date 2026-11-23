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

/** The notice a run ends with when some of its changes did not happen, or may not have. */
export function unresolvedNotice(labels: readonly string[], shown = 5): string {
  return `${unresolvedSentences(labels, "Did not happen in this run", shown)} Check the reply against this.`;
}
