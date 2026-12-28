// A recap as it is read, on Home (frame/WeekCard.tsx) and in the dialog (frame/WeekDialog.tsx). `most`: so many lines of a part.
import { markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { PARTS, type Recap } from "../state/weekRecap";
import { MadeSaid } from "./WeekMade";

export function WeekLines({ recap, scope, most }: { recap: Recap; scope: CollabScope; most?: number }) {
  return <>
    {recap.words && <p class="week-words" data-cut={most ? "" : undefined}>{markWords(recap.words, wordsIn(scope), openWord)}</p>}
    {PARTS.some(([p]) => recap.lines[p].length) && <dl class="week-lines">
      {PARTS.filter(([p]) => recap.lines[p].length).map(([p, title]) => {
        const all = recap.lines[p], shown = most && all.length > most + 1 ? all.slice(0, most) : all;
        return <div key={p}><dt>{title}</dt>{shown.map((x) => <dd key={x}>{x}</dd>)}{shown.length < all.length && <dd class="week-more">{all.length - shown.length} more</dd>}</div>;
      })}
    </dl>}
    <MadeSaid recap={recap} scope={scope} most={most} />
  </>;
}
/** Something does not show when only `most` lines of each part do. */
export const isLong = (r: Recap, most: number): boolean => r.words.length > 280 || PARTS.some(([p]) => r.lines[p].length > most + 1);
