// Finding a row of the inbox: a box for words and chips for kinds and places, under the panel's head. They are there once the list is
// long enough to look through, or on "/". The rules are in state/inboxFindLogic.ts.
import { useState } from "preact/hooks";
import { Chip, ChipGroup, Field } from "@mini/kit";
import { chipsInSight, chipsOf, finding, pressChip, type Find } from "../state/inboxFindLogic";
import type { InboxView } from "../state/inboxLogic";
import { noteWords } from "../state/itemDiscussions";

/** More rows than this are worth a box to search them. */
export const FIND_FROM = 6;
export const meOn = (account: string): string | undefined => noteWords.me?.(account);

export function InboxFind({ rows, find, onFind, found }: { /** Every row there is, whatever is typed. */ rows: readonly InboxView[]; find: Find; onFind: (f: Find) => void; found: number }) {
  const [all, setAll] = useState(false);
  const { shown, more } = chipsInSight(chipsOf(rows, find, meOn), all);
  return (
    // biome-ignore lint/a11y/useSemanticElements: `search` is an element only newer engines know
    <div class="inbox-find" role="search" data-own-escape="">
      <Field ariaLabel="Search your inbox" placeholder="Search people, titles, places or words" icon="search" value={find.words} onInput={(words) => onFind({ ...find, words })} />
      {(shown.length > 0) && (
        <ChipGroup label="Show only" class="inbox-chips">
          {shown.map((c) => <Chip key={c.kind ?? c.place} size="sm" pressed={c.on} count={c.count} onClick={() => onFind(pressChip(find, c))}>{c.label}</Chip>)}
          {(more > 0 || all) && <Chip size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer" : `${more} more`}</Chip>}
        </ChipGroup>
      )}
      <span class="sr-only" role="status">{finding(find) ? (found === 1 ? "1 found" : `${found} found`) : ""}</span>
    </div>
  );
}
