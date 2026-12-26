// What an automatic check did, in the words its list (Hooks.tsx) and a run's history (RunHistory.tsx) both use.
import type { HookLogEntry, HookOutcome } from "../core/hook-log";
import type { PersonRule } from "../core/person-rules";
import { readyHook } from "../core/ready-hooks";
import type { ActionInfo } from "../core/types";
import { toolNameWords } from "../core/virtual-names";

const DID: Record<HookOutcome, string> = {
  asked: "Asked you first", stopped: "Stopped a step", checked: "Had the work checked", changed: "Changed a step", added: "Added a note for the agent",
  ran: "Ran", followed: "The agent kept to it", failed: "Did not work", paused: "Failed 3 times and was left out",
};

/** The step an entry is about, in the words the chat uses; "" when it was not about one. */
export function stepWords(action: string | undefined, actions: readonly ActionInfo[] | undefined): string {
  if (!action) return "";
  return actions?.find((a) => a.id === action)?.title ?? toolNameWords(action.replace(/^agent\./, "").replace(/\.v\d+$/, "").replace(/\./g, "_"));
}

/** What it did and to which step: "Stopped a step: Delete a file". */
export function hookDid(e: HookLogEntry, actions: readonly ActionInfo[] | undefined): string {
  const step = stepWords(e.action, actions);
  return `${e.outcome === "ran" && step ? "Looked at" : DID[e.outcome]}${step && `: ${step}`}${e.times && e.times > 1 ? ` (${e.times} steps)` : ""}`;
}

/** Which check it was, or which of the person's rules. `rules` are the ones they have, where the caller has read them. */
export const hookBy = (e: HookLogEntry, rules?: readonly PersonRule[]): string => {
  if (!e.rule) return readyHook(e.ready)?.title ?? (e.source === "project" ? `${e.hook}, from the project` : e.hook);
  const mine = rules?.find((r) => r.id === e.hook);
  return mine ? `“${mine.text}”` : rules ? "A rule you removed" : "One of your rules";
};
