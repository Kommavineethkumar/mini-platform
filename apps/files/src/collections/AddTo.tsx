// Collections (Labs): “Add to a collection…”: which one, or a new one.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon } from "@mini/kit";
import { fold } from "../finder/words";
import { Cover, type Shown } from "./Cover";
import { countWords, holds, plural, short, type Adding, type Collection } from "./model";

export interface AddToProps {
  items: readonly Adding[];
  list: readonly Collection[];
  faceOf: (c: Collection) => { count: number; shown: Shown[] };
  onAdd: (c: Collection) => void;
  onTakeOut: (c: Collection) => void;
  onNew: (name: string) => void;
  onClose: () => void;
}
/** A search is only in the way of a few. */
const SEARCH_FROM = 7;

export function AddTo({ items, list, faceOf, onAdd, onTakeOut, onNew, onClose }: AddToProps) {
  const [query, setQuery] = useState(""), wanted = fold(query.trim());
  const shown = useMemo(() => list.filter((c) => !wanted || fold(c.name).includes(wanted)), [list, wanted]);
  return <Dialog title="Add to a collection" sub={items.length === 1 ? short(items[0]?.path ?? "") : countWords(items)} width={440} onClose={onClose} first={list.length ? ".coll-choice" : undefined}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind={list.length ? undefined : "primary"} icon="plus" onClick={() => onNew(query.trim())}>New collection…</Button></>}>
    <div class="coll-choose">
      {list.length >= SEARCH_FROM && <Field icon="search" ariaLabel="Find a collection" placeholder="Find a collection" value={query} onInput={setQuery} />}
      {!list.length && <p class="coll-quiet">A collection keeps files from any folder together. They stay where they are, and one file can be in several.</p>}
      {list.length > 0 && !shown.length && <p class="coll-quiet" role="status">No collection is called that.</p>}
      <ul>{shown.map((c) => {
        const inIt = items.filter((i) => holds(c, i.path)).length, all = inIt === items.length, face = faceOf(c);
        return <li key={c.id}><button type="button" class="coll-choice" onClick={() => all ? onTakeOut(c) : onAdd(c)}>
          <Cover colour={c.colour} icon={c.icon} shown={face.shown} size="tile" />
          <span class="coll-choice-what"><bdi>{c.name}</bdi><small>{face.count ? plural(face.count, "item") : "Empty"}{inIt > 0 && !all ? `, ${inIt.toLocaleString("en-US")} of these in it` : ""}</small></span>
          {all && <span class="coll-in"><Icon name="check" size={14} /><span class="coll-in-is">In it</span><span class="coll-in-out">Take out</span></span>}
        </button></li>;
      })}</ul>
    </div>
  </Dialog>;
}
