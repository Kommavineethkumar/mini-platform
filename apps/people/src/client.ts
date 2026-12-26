// The view's calls to People's worker, typed by PeopleActions. A refusal keeps its code, so a screen can tell a card that
// changed somewhere else ("conflict") from one that could not be saved.
import { mini } from "@mini/sdk";
import type { PeopleActions } from "./types";

type Action = keyof PeopleActions;

export function call<K extends Action>(action: K, input: PeopleActions[K]["input"]): Promise<PeopleActions[K]["output"]> {
  return mini.call<PeopleActions[K]["output"]>(action, input ?? {});
}

/** The sentence to show for a failure. */
export function explain(e: unknown): string {
  const said = (e as { message?: unknown } | null)?.message;
  return typeof said === "string" && said.trim() ? said : "Mini did not answer. Try again.";
}

/** The card changed somewhere else since this view read it. A full store is a conflict too, with a reason of its own. */
export function isConflict(e: unknown): boolean {
  const { code, detail } = (e ?? {}) as { code?: unknown; detail?: { reason?: unknown } | null };
  return code === "conflict" && (detail?.reason === undefined || detail.reason === "changed");
}
