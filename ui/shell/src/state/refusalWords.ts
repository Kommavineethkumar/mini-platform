// A decision the host refused (TRUST-HOST.md "Decide", Part 2), said in plain words on every surface that decides a request,
// not only the approval card. Surfaces that can't show the four cells (the Requests page's buttons, the menu bar glance, the
// notch island, an app's thread) say the sentence `decideRefusal` gives and keep the buttons the refusal leaves. Pure.
import type { Decision } from "@mini/types";
import { decideRefusal, type DecideRefusal, type OfferId } from "./trustModel";

/** The offer a decision stands for. An answer to a question is none of them. */
const OFFER_OF: Record<Decision, OfferId | undefined> = {
  deny: "deny", allow_once: "once", allow_task: "task", allow_task_site: "task", allow_task_where: "task", allow_always: "always", answer: undefined,
};

/** The plain sentence for a refused decision, or `otherwise(e)` for any other error. */
export function refusalWords(e: unknown, otherwise: (e: unknown) => string): string {
  return decideRefusal(e)?.text ?? otherwise(e);
}

/** Whether a decision is still offered after these refusals. Don't allow and answers always are. */
export function keptAfter(d: Decision, refused: readonly DecideRefusal[]): boolean {
  const offer = OFFER_OF[d];
  if (!offer || offer === "deny") return true;
  return refused.every((r) => r.keep.includes(offer));
}

/**
 * A list of decision buttons after these refusals: only the ones left, and Allow once primary when the primary went. Once only
 * Don't allow is left, nothing is primary (a refusal never makes Don't allow the main button).
 */
export function narrowDecisions<T extends { decision: Decision; primary?: boolean }>(list: readonly T[], refused: readonly DecideRefusal[]): T[] {
  const left = list.filter((d) => keptAfter(d.decision, refused));
  if (!refused.length || left.some((d) => d.primary)) return left;
  const once = left.find((d) => d.decision === "allow_once");
  return left.map((d) => (d === once ? { ...d, primary: true } : d));
}
