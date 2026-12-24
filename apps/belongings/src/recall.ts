// "Ask for it back": whoever looks after a thing needs it again, or needs all that somebody has before they leave. Pure.
//
// One entry for each such thing, `b:<thing>`, so nobody's change to the thing itself is written over. It names who has the thing: once
// they brought it back, or somebody else has it, it counts no longer, also when nobody could clear it away.
import { addDays, dateText } from "./days";
import { type Entry, type Item, looksAfter, type Me, type Person, type Row } from "./equipment";

/** `id` and `name`: who asks. `of`: who has it. `by`: the last day it is wanted. */
export interface Recall extends Person { kind: "recall"; on: string; by: string; of: string }
/** How many days ahead the form begins with. */
export const RECALL_DAYS = 7;

export const recallKey = (item: string): string => `b:${item.slice(2)}`;
/** Written before they took it, it was about the time before. A day less, for whoever asks further west. */
export const recallOf = ({ holder }: Item, recall: Recall | undefined): Recall | undefined => (recall && holder && recall.of === holder.id && recall.on >= addDays(holder.since, -1) ? recall : undefined);
export const mayRecall = (row: Row, me: Me): boolean => !row.recall && !!row.item.holder && row.item.holder.id !== me.id && looksAfter(row.item, me);
export const mayEndRecall = (row: Row, me: Me): boolean => !!row.recall && (row.recall.id === me.id || looksAfter(row.item, me));
/** This one, and what else the same person has that this person may ask for. */
export const sameHolder = (rows: readonly Row[], row: Row, me: Me): Row[] => [row, ...rows.filter((r) => r.key !== row.key && r.item.holder?.id === row.item.holder?.id && mayRecall(r, me))];
/** I have it, and have not said yet that it is back in time. */
export const askedBack = ({ item, recall }: Row, me: Pick<Me, "id">): boolean => !!recall && item.holder?.id === me.id && recall.id !== me.id && !(item.holder.back && item.holder.back <= recall.by);

/** Nobody waits for it any more. */
export function recallIsOver(e: Entry, entries: readonly Entry[]): boolean {
  if (e.value.kind !== "recall") return false;
  const thing = entries.find((i) => i.id === `i:${e.id.slice(2)}`)?.value;
  return thing?.kind !== "item" || !recallOf(thing, e.value);
}

// ---------------------------------------------------------------- in words

/** "Asha asks for it back by 28 Dec". */
export const recallText = ({ item, recall }: Row, me: Pick<Me, "id">, today: string): string => {
  if (!recall) return "";
  const by = `by ${recall.by === today ? "today" : dateText(recall.by, today)}`, asker = recall.id === me.id ? "You" : recall.name;
  return recall.of === me.id ? `${asker} asks for it back ${by}` : `${asker} asked ${item.holder?.name} to bring it back ${by}`;
};
/** In the list of everything. */
export const askedBackText = ({ recall }: Row, today: string): string => (recall ? `asked back by ${recall.by === today ? "today" : dateText(recall.by, today)}` : "");
