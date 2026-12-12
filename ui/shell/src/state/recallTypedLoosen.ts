// Half-remembered, the palette's typed "Layouts I had" search when what was typed as sure leaves nothing (labs.recall;
// docs/design/mini-vision/command.html#recall: "Not it loosens your weakest clue instead of starting over"; FLOWS.md
// SRC-18, no results). Round thirteen gave the clue form its "Nothing left. Loosen “yesterday”?" line, and round
// thirty-two gave a typed "Things I had" search a row naming the clue to loosen. A typed layout search such as
// "definitely Terminal, definitely today" that nothing fits still showed no row at all, so the person met an empty list
// with no word on why.
//
// Now, when the typed rows find nothing and the clue form those same words open would also list nothing, one row names
// the clue the form will offer to loosen and how many layouts that brings back ("Nothing fits “today” for sure", "As a
// maybe, 3 layouts come back"). It is worked out from the same clues the form reads from the typed words
// (`fuzzyCluesFromQuery`) with the same choice (`weakestClue`), so the row and the form name the same clue. The row only
// opens the form; the clue changes on the person's press there, with Put it back. Only the local record is read.
import { clueName, rankRecall, recallChoices, weakestClue, type Loosening, type NotItMarks, type RecallRecord } from "./layoutRecall";
import { fuzzyCluesFromQuery, fuzzyRecall } from "./recallMatch";

type AppName = (appId: string, recorded: string) => string;

/** The clue the clue form will offer to loosen for typed words that nothing fits, as the palette's row says it. */
export interface TypedClueLoosening {
  /** How the form names the clue: the app's name, "today", "room Write". */
  name: string;
  /** What the form's press does: a sure clue becomes a maybe (a maybe would be dropped). */
  to: Loosening["to"];
  /** Layouts that fit once it is loosened. */
  back: number;
}

/**
 * For a typed layout search: null unless the typed rows find nothing, the clue form those words open lists nothing (some
 * clue was typed as sure), and loosening one clue there brings at least one layout back. `notIt` are the marks from earlier
 * searches, as the form reads them when it opens (they only lower a layout, so they never change whether one is left).
 */
export function typedClueLoosening(r: RecallRecord, query: string, now: number, o: { appName?: AppName; notIt?: NotItMarks } = {}): TypedClueLoosening | null {
  if (!r.entries.length || !query.trim()) return null;
  const appName: AppName = o.appName ?? ((_a, recorded) => recorded);
  if (fuzzyRecall(r, query, now, { limit: 1, appName, notIt: o.notIt }).length) return null;
  const clues = fuzzyCluesFromQuery(query, r, now, appName);
  if (!clues.sure?.length) return null;
  if (rankRecall(r, clues, now, { limit: 1, appName, notIt: o.notIt }).length) return null;
  const l = weakestClue(r, clues, now, { notIt: o.notIt, appName });
  if (!l) return null;
  // Named as the form names it: the app's name from the apps seen in the record.
  const apps = recallChoices(r, appName).apps;
  const name = clueName(clues, l.key, (id) => apps.find((a) => a.id === id)?.name ?? id);
  return name ? { name, to: l.to, back: l.back } : null;
}

/** The row's title: "Nothing fits “today” for sure". */
export const typedLoosenTitle = (l: TypedClueLoosening): string =>
  l.to === "maybe" ? `Nothing fits “${l.name}” for sure` : `Nothing fits with “${l.name}”`;

/** The row's line: "As a maybe, 3 layouts come back. Open the form to loosen it". */
export function typedLoosenLine(l: TypedClueLoosening): string {
  const n = l.back === 1 ? "1 layout comes" : `${l.back} layouts come`;
  return l.to === "maybe" ? `As a maybe, ${n} back. Open the form to loosen it` : `Without it, ${n} back. Open the form to drop it`;
}
