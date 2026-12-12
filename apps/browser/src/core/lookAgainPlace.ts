// Look again (Labs) on the way back to a place (browse.html#look-again with sidebar.html#places, queue rows 7 and 12): when the
// person goes back to a pinned tab's place and Look again kept an earlier reading of that page, the return says whether the page
// changed since they were last there ("Changed since you were here: 2 passages") and offers Show changes. The pure part: the
// words, and when "you were here" was. The runtime is src/lookAgainPlace.ts, the state src/lookAgain.ts (`placeReturn`).
//
// "Since you were here" is the baseline Look again already keeps: the text the person last looked at. A visit with the same text
// moves its time forward, so a pin made on a later visit is the time said; changes the person has not looked at yet keep the older
// baseline, so the return never hides them.
import { CHURN_VISITS, sinceWord, type Snapshot } from "./lookAgain";

/** What the return found: changes not looked at yet, the same text as last time, or a page that changes on every visit. */
export type ReturnState = "changed" | "same" | "churn";

/** When the person last saw the text a diff would start from (the pending baseline, else the latest reading). */
export function baselineSince(s: Snapshot): number {
  return s.pending && s.prev ? s.prev.seen : s.latest.seen;
}

/** What a reading kept after the return says, when there is no change note: the same text, or a page that churns. */
export function quietState(after: Snapshot | undefined): Exclude<ReturnState, "changed"> {
  return (after?.streak ?? 0) >= CHURN_VISITS ? "churn" : "same";
}

/** "at 10:00", "yesterday", "on Tue", "on 3 Nov". */
function whenWords(since: number, now: number, locale?: string): string {
  const when = sinceWord(since, now, locale);
  return /^\d/.test(when) ? `at ${when}` : when === "yesterday" ? when : `on ${when}`;
}

const passages = (n: number) => `${n} ${n === 1 ? "passage" : "passages"}`;

/** The return's sentence for changes: "Changed since you were here: 2 passages" (added, removed and changed together). */
export function returnLabel(c: { added: number; removed: number; changed?: number }): string {
  return `Changed since you were here: ${passages(c.added + c.removed + (c.changed ?? 0))}`;
}

/** The same with when: "Changed since you were here on Tue: 2 passages", for the tooltip and screen readers. */
export function returnTitle(c: { added: number; removed: number; changed?: number; since: number }, now: number, locale?: string): string {
  return `Changed since you were here ${whenWords(c.since, now, locale)}: ${passages(c.added + c.removed + (c.changed ?? 0))}`;
}

/** The return's sentence when there are no changes to show. */
export function returnQuietText(state: Exclude<ReturnState, "changed">, since: number, now: number, locale?: string): string {
  if (state === "churn") return "This page changes on every visit, so Mini doesn’t show its changes.";
  return `Nothing changed since you were here ${whenWords(since, now, locale)}.`;
}
