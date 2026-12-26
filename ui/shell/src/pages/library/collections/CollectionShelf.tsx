// Library › Apps: the collections as one shelf over the apps, the person's own first. It folds to its heading, and stays as it was left on
// this device. A search shows the collections it finds in the same place.
import { useState } from "preact/hooks";
import { Icon, LinkButton, useRovingGrid, useScrollEdges } from "@mini/kit";
import type { Collection } from "../../../state/collections";
import { matchesCollection } from "../../../state/collectionsModel";
import { CoverArt } from "./CollectionCover";
import { countWords, type Around } from "./members";

const KEY = "mini.library.collections.folded";
const readFolded = (): boolean => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };

export function CollectionTile({ c, around, onOpen, tabIndex }: { c: Collection; around: Around; onOpen: (id: string) => void; tabIndex?: 0 | -1 }) {
  return (
    <button type="button" class="col-tile mini-tone" data-tone={c.tone} data-collection={c.id} data-grid-focus tabIndex={tabIndex} onClick={() => onOpen(c.id)}>
      <CoverArt c={c} around={around} />
      <span class="col-tile-t"><b class="col-b">{c.name}</b><span class="col-tile-n num">{countWords(c.apps, around.apps)}</span></span>
    </button>
  );
}

export function CollectionShelf({ list, around, query, onOpen, onAll }: { list: readonly Collection[]; around: Around; query: string; onOpen: (id: string) => void; onAll: () => void }) {
  const [folded, setFolded] = useState(readFolded);
  const q = query.trim(), shown = q ? list.filter((c) => matchesCollection(c, q)) : list;
  const open = !!q || !folded;
  const row = useRovingGrid<HTMLUListElement>(shown.length);
  useScrollEdges(row.props.ref, `${open}:${shown.length}`, "x");
  if (!shown.length) return null;
  const fold = () => { setFolded(!folded); try { localStorage.setItem(KEY, folded ? "0" : "1"); } catch { /* kept for this visit */ } };
  return (
    <section class="col-shelf" aria-labelledby="col-shelf-h">
      <div class="col-shelf-head">
        {q ? <h3 id="col-shelf-h">Collections</h3>
          : <h3 id="col-shelf-h"><button type="button" class="col-fold" aria-expanded={open} onClick={fold}><Icon name="right" size={14} /><span>Collections</span></button></h3>}
        {!q && open && <LinkButton size="sm" tone="muted" label="See all collections" onClick={onAll}>See all</LinkButton>}
      </div>
      {open && <ul {...row.props} class="col-row">
        {shown.map((c, i) => <li key={c.id} data-grid-cell=""><CollectionTile c={c} around={around} onOpen={onOpen} tabIndex={row.tabIndex(i)} /></li>)}
      </ul>}
    </section>
  );
}
