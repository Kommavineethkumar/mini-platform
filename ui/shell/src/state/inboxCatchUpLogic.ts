// What the inbox says when the person comes back, as pure functions: which rows came meanwhile, and one sentence for all of them.
import { namesOf } from "./homeTeam";
import { didTo, type InboxItem, type InboxView } from "./inboxLogic";

/** Away for less than this is not away: the bell's count is enough. */
export const CATCH_UP_AFTER_MS = 15 * 60_000;

/** The unread rows that were not there when the person left. */
export const since = (then: ReadonlySet<string>, items: readonly InboxItem[]): InboxItem[] => items.filter((i) => i.note.readAt === null && !then.has(i.key));

export interface CatchUp { text: string; /** The one row it is about; with more, the inbox shows them. */ open?: string }
/** `rows` is what came, one row for each thing (`group`), at least one. */
export function catchUp(rows: readonly InboxView[]): CatchUp {
  const [one] = rows;
  if (rows.length === 1) return { text: `While you were away, ${one.item.pack ? one.by : one.who} ${didTo(one.what, one.title)}.`, open: one.item.key };
  const yours = rows.filter((r) => r.yours).length, rest = rows.length - yours;
  const waits = `${yours} ${yours === 1 ? "thing waits" : "things wait"} on you`;
  if (!yours) return { text: `While you were away: ${rest} updates from ${namesOf([...new Set(rows.map((r) => r.who))].map((name) => ({ name })))}.` };
  return { text: `While you were away: ${waits}${rest ? `, and ${rest} more ${rest === 1 ? "is" : "are"} new` : ""}.` };
}
