// Collections (Labs): the pockets that come up while a file is dragged, to drop it into one. A pointer's way only: the menus say
// "Add to a collection…" for the keyboard and for a finger.
import { Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { Cover, type Shown } from "./Cover";
import { plural, type Collection } from "./model";

export function Dock({ list, faceOf, count, narrow, has, onDrop }: { list: readonly Collection[]; faceOf: (c: Collection) => { shown: Shown[] }; count: number; narrow: boolean; /** All of it is in there already. */ has: (c: Collection) => boolean; onDrop: (to: Collection | undefined) => void }) {
  const [over, setOver] = useState<string>();
  const on = (id: string, to: Collection | undefined) => ({
    "data-over": over === id ? "" : undefined,
    onDragEnter: (e: DragEvent) => { e.preventDefault(); setOver(id); },
    // It goes on to Files, which follows the pointer; what a drop does here is said by the drag's own kind.
    onDragOver: (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === "move" ? "move" : "copy"; if (over !== id) setOver(id); },
    onDragLeave: (e: DragEvent) => { if (!(e.relatedTarget instanceof Node && (e.currentTarget as HTMLElement).contains(e.relatedTarget))) setOver((o) => o === id ? undefined : o); },
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(undefined); onDrop(to); },
  });
  return <div class="coll-dock" aria-hidden="true">
    <p>{over === "new" ? "Make a collection with it" : over ? `Add to ${list.find((c) => c.id === over)?.name ?? ""}` : `Drop ${count === 1 ? "it" : plural(count, "item")} into a collection`}</p>
    <div class="coll-pockets">
      {list.slice(0, narrow ? 3 : 5).map((c) => <div key={c.id} class="coll-pocket" {...on(c.id, c)}><Cover colour={c.colour} icon={c.icon} shown={faceOf(c).shown} size="tile" /><span>{c.name}</span>{has(c) && <small>In it</small>}</div>)}
      <div class="coll-pocket coll-pocket-new" {...on("new", undefined)}><span class="coll-plus"><Icon name="plus" size={18} /></span><span>New collection</span></div>
    </div>
  </div>;
}
