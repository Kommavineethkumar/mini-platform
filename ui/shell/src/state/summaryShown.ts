// A request's summary as the shell shows it (round two hundred and twenty-seven). Every line that names a waiting or answered
// request by its summary (the island's "Needs you" line and its Tide title, the request toasts, the Agent attention's rows and
// its Declined toast, Quiet hour and Focus dim entries, the menu bar's and the notch island's line, the answered and lapsed
// notices, the Requests page, Activity's lines for requests) reads the summary through this, so a card or routing number in it
// is masked (./stainNumber.ts `numbersMasked`: "•••• 4242", "•••••• 021") before the line joins other words or is cut.
// Only for what is shown: what is sent or decided (the request, its id, Tell the agent's line) never reads through this. Pure.

import { askSentence, type Asked } from "./askWords";
import { numbersMasked, turnsShown } from "./stainNumber";

/** A summary, or a request's, with the app that asks by its name (./askWords.ts) and every card and routing number the shared
 *  rule finds masked, and a character that turns the text around it as a mark (`turnsShown`). "" for none. */
export function summaryShown(r: string | Asked | null | undefined): string {
  const s = typeof r === "string" ? r : r && askSentence(r);
  return typeof s === "string" && s ? turnsShown(numbersMasked(s)) : "";
}
