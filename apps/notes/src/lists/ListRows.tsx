// The kept lists where a person chooses what to see: rows in the sources rail, or items in the menu that stands for it in a
// narrow pane. How many notes each shows is counted here, so only while the rows are drawn, a few milliseconds at a time.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep } from "@mini/kit";
import { inSlices } from "../connections/useLibrary";
import type { NoteView } from "../core";
import { countWords } from "../shelf/model";
import { factsOf, inSight, listIcon, tallier, type Facts, type KeptList } from "./model";

/** A pause before counting again, so typing in a note is never kept waiting. */
const PAUSE_MS = 400;

function useCounts(lists: readonly KeptList[], notes: readonly NoteView[] | null, whole: boolean): ReadonlyMap<string, number | undefined> {
  const [counts, setCounts] = useState<ReadonlyMap<string, number | undefined>>(new Map());
  const known = useRef(new Map<string, Facts>());
  const drawn = useRef(false);
  const asked = JSON.stringify(lists);
  useEffect(() => {
    if (!notes) return;
    const tallies = lists.map((l) => tallier(l, whole)), next = new Map<string, Facts>();
    const stop = inSlices(notes, (n) => {
      const f = factsOf(n, known.current.get(n.id));
      next.set(n.id, f);
      for (const t of tallies) t.add(f);
      return undefined;
    }, () => { known.current = next; drawn.current = true; setCounts(new Map(lists.map((l, i) => [l.id, tallies[i]?.count()]))); }, drawn.current ? PAUSE_MS : 0);
    return stop;
  }, [asked, notes, whole]);
  return counts;
}

export function ListRows({ as, lists, on, notes, whole, onPick }: {
  as: "rail" | "menu"; lists: readonly KeptList[]; on: string | null; notes: readonly NoteView[] | null;
  /** Every note there is is in `notes`. */
  whole: boolean; onPick: (l: KeptList) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = inSight(lists, on, all), hidden = lists.length - shown.length;
  const counts = useCounts(shown, notes, whole);
  const box = useRef<HTMLDivElement>(null);
  const countOf = (l: KeptList) => { const n = counts.get(l.id); return n === undefined ? "" : `${countWords(n)}${whole ? "" : "+"}`; };
  const more = () => {
    const at = shown.length;
    setAll(true);
    setTimeout(() => box.current?.querySelectorAll<HTMLElement>("button")[Math.min(at, lists.length - 1)]?.focus(), 0);
  };
  if (as === "menu") return (
    // biome-ignore lint/a11y/useSemanticElements: a group of menu items, not a form; a fieldset brings a form's box and disabled semantics
    <div ref={box} role="group" aria-label="Lists">
      <MenuSep />
      <div class="mi-cap" aria-hidden="true">Lists</div>
      {shown.map((l) => <MenuItem key={l.id} icon={listIcon(l)} check={l.id === on} shortcut={countOf(l) || undefined} onClick={() => onPick(l)}>{l.name}</MenuItem>)}
      {hidden > 0 && <MenuItem icon="down" onClick={more}>Show all {lists.length}</MenuItem>}
    </div>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a captioned group of source buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div ref={box} class="rail-group" role="group" aria-labelledby="rail-lists" data-mini-region="lists" data-mini-region-label="Kept lists">
      <div class="rail-cap" id="rail-lists">Lists</div>
      {shown.map((l) => (
        <button key={l.id} type="button" class="rail-row" aria-current={l.id === on ? "page" : undefined} title={l.name} onClick={() => onPick(l)}>
          <Icon name={listIcon(l)} size={14} />
          <span class="rail-label">{l.name}</span>
          <span class="rail-count">{countOf(l)}</span>
        </button>
      ))}
      {hidden > 0 && <button type="button" class="rail-row rail-all" onClick={more}><Icon name="down" size={14} /><span class="rail-label">Show all {lists.length}</span></button>}
    </div>
  );
}
