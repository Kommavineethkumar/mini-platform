// What an automatic check did, in the words its list (Hooks.tsx) and a run's history (RunHistory.tsx) both use.
import type { HookLogEntry, HookOutcome } from "../core/hook-log";
import { readyHook } from "../core/ready-hooks";
import type { ActionInfo } from "../core/types";
import { toolNameWords } from "../core/virtual-names";

const DID: Record<HookOutcome, string> = {
  asked: "Asked you first", stopped: "Stopped a step", checked: "Had the work checked", changed: "Changed a step", added: "Added a note for the agent",
  ran: "Ran", failed: "Did not work", paused: "Failed 3 times and was left out",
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

/** Which check it was. */
export const hookBy = (e: HookLogEntry): string => readyHook(e.ready)?.title ?? (e.source === "project" ? `${e.hook}, from the project` : e.hook);
