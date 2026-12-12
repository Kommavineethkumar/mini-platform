// Half-remembered, Not it on the palette's typed "Layouts I had" rows (labs.recall; docs/design/mini-vision/command.html#recall:
// "Not it loosens your weakest clue instead of starting over"). Round forty-nine gave the clue form its Not it offer, and
// round fifty-seven named the clue to loosen when a typed search fits nothing, but a typed "Bring back this layout" row had
// no Not it at all: the person could only pick it, forget it, or open the form and say it there.
//
// Now Not it on a typed row hides that layout for the rest of this palette's search and marks it on this device, the same
// mark the clue form keeps, so it ranks lower next time. Then one line names what the clue form will offer for those words
// with those layouts hidden: while layouts are still left there, the sure clue whose loosening adds the most
// (`notItClueLoosening`, "Not that one? Make “today” a maybe and 2 more layouts fit."); when nothing is left, the weakest
// clue (`weakestClue`, "Nothing left. Loosen “today”?"). It reads the same clues the form reads from the typed words
// (`fuzzyCluesFromQuery`), so the line and the form name the same clue. The line only opens the form; the clue changes on
// the person's press there, with Put it back. Only the local record is read; nothing is restored, fetched or sent.
import {
  clueName, loosenOffer, notItClueLoosening, notItClueOffer, rankRecall, recallChoices, weakestClue,
  type Loosening, type NotItMarks, type RecallRecord,
} from "./layoutRecall";
import { fuzzyCluesFromQuery } from "./recallMatch";

type AppName = (appId: string, recorded: string) => string;

/** What the clue form will offer after Not it on typed rows, as the palette's line says it. */
export interface TypedNotItLoosening {
  /** How the form names the clue: the app's name, "today", "room Write". */
  name: string;
  /** "maybe": a sure clue becomes a maybe; "drop": a maybe is taken off (only when nothing is left). */
  to: Loosening["to"];
  /** Layouts that loosening brings into the form's list (new ones only, while some are left). */
  back: number;
  /** True when the form, with these layouts hidden, lists nothing for these words. */
  empty: boolean;
}

/**
 * After Not it on typed rows: what the clue form opened on `query`, with `hidden` hidden, will offer to loosen. Null when
 * nothing typed is a clue the form reads, when no sure clue adds a layout (while some are left), or when no loosening brings
 * anything back (when none are left). `notIt` are the stored marks; they only lower a layout, so they never change a count.
 */
export function typedNotItLoosening(r: RecallRecord, query: string, now: number, o: { hidden: ReadonlySet<string>; notIt?: NotItMarks; appName?: AppName }): TypedNotItLoosening | null {
  if (!r.entries.length || !query.trim() || !o.hidden.size) return null;
  const appName: AppName = o.appName ?? ((_a, recorded) => recorded);
  const clues = fuzzyCluesFromQuery(query, r, now, appName);
  if (!clues.apps.length && !clues.when && !clues.room) return null;
  const opts = { hidden: o.hidden, notIt: o.notIt, appName };
  const empty = rankRecall(r, clues, now, { ...opts, limit: 1 }).length === 0;
  const l = empty ? weakestClue(r, clues, now, opts) : notItClueLoosening(r, clues, now, opts);
  if (!l) return null;
  const apps = recallChoices(r, appName).apps;
  const name = clueName(clues, l.key, (id) => apps.find((a) => a.id === id)?.name ?? id);
  return name ? { name, to: l.to, back: l.back, empty } : null;
}

/** The line: "Not that one? Make “today” a maybe and 2 more layouts fit." or "Nothing left. Loosen “today”?" */
export const typedNotItLine = (l: TypedNotItLoosening): string => (l.empty ? loosenOffer(l.name) : notItClueOffer(l.name, l.back));

/** Said after Not it on a typed row. */
export const TYPED_NOT_IT_SAID = "Not it, noted. It is hidden for this search and will rank lower next time.";
