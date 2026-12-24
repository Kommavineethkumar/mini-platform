// What a session came to, in one short line: a row of the list of sessions (waitingFor.ts) and of the widget (widget.ts) says it, and cameTo.ts keeps it. Pure, and
// light enough for the worker: it imports the model alone.
import { boardOf, isTask, oneLine, rulesOf, type Entry, type Item, type Kind, type LaneView } from "./model";

export const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The counts of the lanes that say what came of a session, two at most; empty when it has come to nothing yet. */
export function countsOf(lanes: readonly LaneView[], kind: Kind): string {
  const lane = (id: string) => lanes.find((l) => l.lane.id === id)?.cards ?? [];
  // On a brainstorm, a decision that asks for something is a decision: it is counted once.
  const actions = lanes.reduce((n, { lane: l, cards }) => n + (kind === "brainstorm" && l.id === "decided" ? 0 : cards.filter((c) => isTask(l, c.card)).length), 0);
  const n = (many: number, words: string) => (many > 0 ? `${many} ${words}` : "");
  return {
    meeting: [n(actions, actions === 1 ? "action" : "actions")],
    brainstorm: [n(lane("decided").length, "decided"), n(actions, actions === 1 ? "action" : "actions")],
    build: [n(lane("done").length, "done"), n(lane("doing").length, "being built"), n(lane("todo").length, "to build")],
    review: [n(lane("change").length, "to change"), n(lane("question").length, lane("question").length === 1 ? "question" : "questions"), n(lane("good").length, lane("good").length === 1 ? "works well" : "work well")],
  }[kind].filter(Boolean).slice(0, 2).join(", ");
}

/** What a session came to, in one short line: "3 decided, 5 actions", "4 actions", "2 done, 3 to build", "4 to change, 6 work well";
 *  how many cards it has when none of its lanes says so yet, and null when it has none. */
export function resultOf(entries: readonly Entry<Item>[], kind: Kind, me: string): string | null {
  const board = boardOf(entries, kind, me);
  return board.cards === 0 ? null : countsOf(board.lanes, kind) || count(board.cards, "card", "cards");
}

/** The longest a decision is said in a row; the rest is in the session. */
const DECISION_LONGEST = 80;

/** The same for the list inside Creative, where a brainstorm that decided something says what, since that is what it is opened again
 *  for: "Decided: Warm Oven", "Decided: Warm Oven and 2 more", with its actions after it. The one with the most votes is named, or the
 *  first written while votes are hidden, which gives nothing away. */
export function saidOf(entries: readonly Entry<Item>[], kind: Kind, me: string): string | null {
  const { lanes } = boardOf(entries, kind, me, !rulesOf(entries).hidden);
  const decided = kind === "brainstorm" ? lanes.find((l) => l.lane.id === "decided")?.cards ?? [] : [];
  const top = oneLine(decided[0]?.card.text ?? "", DECISION_LONGEST);
  if (!top) return resultOf(entries, kind, me);
  const actions = countsOf(lanes.filter((l) => l.lane.id !== "decided"), kind);
  return [`Decided: ${top}${decided.length > 1 ? ` and ${decided.length - 1} more` : ""}`, actions].filter(Boolean).join(" · ");
}
