// What the References side of "Sources in this note" shows: the style, the list as it will be written, and what it has to go
// without, with where to add it.
import { Select } from "@mini/kit";
import { CITE_STYLES, CITE_STYLE_NAMES, formatReferences, missingDetails } from "@mini/sdk/cite";
import { inNote } from "./references";
import type { References } from "./useReferences";

const OPTIONS = CITE_STYLES.map((value) => ({ value, label: CITE_STYLE_NAMES[value] }));

/** The words between stars, in italics, as the note's preview draws them. */
const drawn = (line: string) => line.split(/\*([^*]+)\*/).map((part, i) => (i % 2 ? <i key={part}>{part}</i> : part));

export function ReferencesList({ refs, canAdd }: { refs: References; canAdd: boolean }) {
  const bare = refs.works.filter((d) => missingDetails(d).length).length, all = refs.works.length;
  return (
    <>
      <Select label="Style" value={refs.style} options={OPTIONS} onChange={refs.setStyle} width={160} />
      <ul class={inNote(refs.style) ? "refs-list" : "refs-list code"} aria-label="References">
        {formatReferences(refs.works, refs.style, { as: "markdown" }).map((line) => <li key={line}>{inNote(refs.style) ? drawn(line) : line}</li>)}
      </ul>
      {bare > 0 && <p class="refs-hint">{`${bare === all ? (all === 1 ? "This source is" : "These sources are") : bare === 1 ? "One source is" : `${bare} sources are`} missing an author or a year. For a PDF, add it in Reader, under Properties.${canAdd ? " For a page, add it to its line in the note." : ""}`}</p>}
      {canAdd && !inNote(refs.style) && <p class="refs-hint">BibTeX is for copying into another app. Choose another style to add the list to this note.</p>}
    </>
  );
}
