// Which cards say that something came of a session, and what: a decision, an action, a question or a change. Decisions and actions
// (outcomes.ts) and what Mini's Agent may read (agentSessions.ts) go by the same rule. Pure, and light enough for the worker.
import { isTask, type Card, type Lane } from "./model";

/** What came of a session, one kind to a card: the first that fits, as the session's own line counts them (result.ts). */
export const OUTCOMES = ["decision", "action", "question", "change"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** The lanes of a finished piece of work: what is there is done. */
export const DONE_LANES: ReadonlySet<string> = new Set(["done"]);
/** The lanes whose every card is work, beside a meeting's Actions. */
export const WORK_LANES: ReadonlySet<string> = new Set(["todo", "doing", "done"]);

/** What a card came to, or null for one that only talks: an idea, a note, what works well. */
export function outcomeOf(lane: Lane, card: Card, o: { asks: boolean; agreed: boolean; item: boolean }): Outcome | null {
  if (lane.id === "decided" || o.agreed) return "decision";
  if (o.asks) return "question";
  if (lane.id === "change") return "change";
  return isTask(lane, card) || o.item || WORK_LANES.has(lane.id) || card.label === "action" ? "action" : null;
}
