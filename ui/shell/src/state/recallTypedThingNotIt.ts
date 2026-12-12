// Half-remembered, Not it on the palette's typed "Things I had" rows (labs.recall; docs/design/mini-vision/command.html#recall:
// "Not it loosens your weakest clue instead of starting over"). Round fifty-nine gave the typed "Bring back this layout"
// rows Not it, and the sketch has had Not it with its offer to loosen since round forty-seven, but a typed "Open again"
// row ("the budget table definitely left of Notes") had none: the person could only open it, forget it, or open the
// sketch and say it there.
//
// Now Not it on a typed "Open again" row hides that thing for the rest of this palette's search. Since round sixty-five it
// also keeps a mark on this device by the thing's fingerprint, so it ranks lower next time (state/recallThingNotIt.ts). Then one
// line names what the sketch the same words open will offer with those things hidden: while things are still left there,
// the sure clue whose loosening adds the most (`notItLoosening`, "Not that one? Take “budget” out of the name and 2 more
// things fit."); when nothing is left, the weakest clue (`weakestSketchClue`, "Nothing left. Loosen “Yesterday”?"). It
// starts the sketch from the typed words exactly as the sketch does (`seedSketch`), and hides by the sketch's own key
// (`sketchThingKey`), so the line and the sketch name the same clue and count. The line only opens the sketch; the clue
// changes on the person's press there, with Put it back. Only the local record is read; nothing opens, is fetched or sent.
import type { RecallRecord } from "./layoutRecall";
import {
  notItLoosening, seedSketch, sketchClueName, sketchRecall, sketchSeedChoices, weakestSketchClue, type SketchLoosening,
} from "./recallSketch";

type AppName = (appId: string, recorded: string) => string;
const keepName: AppName = (_a, r) => r;

/** What the sketch will offer after Not it on typed "Open again" rows, as the palette's line says it. */
export interface TypedThingNotItLoosening {
  /** How the sketch names it: one word of the name ("budget"), else the clue ("Notes", "Yesterday", "A table"). */
  name: string;
  /** What the sketch's press does: take one word out of a sure name, make a sure clue a maybe, widen a kept thing, or take a clue off. */
  to: SketchLoosening["to"];
  /** Things that loosening brings into the sketch's list (new ones only, while some are left). */
  back: number;
  /** True when the sketch, with these things hidden, lists nothing for these words. */
  empty: boolean;
}

/**
 * After Not it on typed "Open again" rows: what the sketch started from `query`, with the things keyed in `hidden` hidden,
 * will offer to loosen. Null when nothing is hidden, the words start no sketch, no sure clue adds a thing (while some are
 * left), or no loosening brings anything back (when none are left). Reads the record only.
 */
export function typedThingNotItLoosening(r: RecallRecord, query: string, now: number, o: { hidden: ReadonlySet<string>; appName?: AppName }): TypedThingNotItLoosening | null {
  if (!r.entries.length || !query.trim() || !o.hidden.size) return null;
  const appName = o.appName ?? keepName;
  const choices = sketchSeedChoices(r, appName);
  const s = seedSketch(r, query, now, appName, choices);
  if (!s) return null;
  const opts = { appName, hidden: o.hidden };
  const empty = sketchRecall(r, s, now, { ...opts, limit: 1 }).length === 0;
  const l = empty ? weakestSketchClue(r, s, now, opts) : notItLoosening(r, s, now, opts);
  if (!l) return null;
  const name = l.to === "word" && l.word ? l.word : sketchClueName(s, l.key, (id) => choices.apps.find((a) => a.id === id)?.name ?? id);
  return name ? { name, to: l.to, back: l.back, empty } : null;
}

/** A clue's name in quotes, unless it already holds a quoted title (as the sketch writes it). */
const q = (name: string) => (name.includes("“") ? name : `“${name}”`);
const moreFit = (n: number) => `${n} more thing${n === 1 ? " fits" : "s fit"}`;

/** The line, in the sketch's own words: "Not that one? Make “Yesterday” a maybe and 2 more things fit." or "Nothing left. Loosen “Notes”?" */
export function typedThingNotItLine(l: TypedThingNotItLoosening): string {
  if (l.empty) return l.to === "word" ? `Nothing left with every word. Take ${q(l.name)} out of the name?` : `Nothing left. Loosen ${q(l.name)}?`;
  return l.to === "word" ? `Not that one? Take ${q(l.name)} out of the name and ${moreFit(l.back)}.` : `Not that one? Make ${q(l.name)} a maybe and ${moreFit(l.back)}.`;
}

/** Said after Not it on a typed "Open again" row. */
export const TYPED_THING_NOT_IT_SAID = "Not it, noted. It is hidden for this search and will rank lower next time.";
