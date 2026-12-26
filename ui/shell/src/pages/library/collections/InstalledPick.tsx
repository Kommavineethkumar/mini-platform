// Library › Installed: showing only the apps of one collection, and picking several apps to put in one.
import { Button, Select } from "@mini/kit";
import type { Collection } from "../../../state/collections";
import { AddToCollection } from "./AppCollections";
import { appsWord } from "./members";

/** With fewer apps than this, and no collection of one's own, there is nothing to narrow. */
const LONG = 12;
/** The collections worth choosing: those with an app that is installed. */
export const filterable = (all: readonly Collection[], installed: ReadonlySet<string>): Collection[] =>
  all.some((c) => c.mine) || installed.size >= LONG ? all.filter((c) => c.apps.some((id) => installed.has(id))) : [];

export function CollectionFilter({ list, value, onChange }: { list: readonly Collection[]; value: string; onChange: (id: string) => void }) {
  if (!list.length) return null;
  return <Select width={170} ariaLabel="Show a collection" value={value} onChange={onChange} options={[{ value: "", label: "All apps" }, ...list.map((c) => ({ value: c.id, label: c.name }))]} />;
}

/** What stands over the list while apps are picked. */
export function PickBar({ ids, all, nameOf, onAll, onDone }: { ids: readonly string[]; all: number; nameOf: (id: string) => string; onAll: () => void; onDone: () => void }) {
  return (
    <div class="col-pickbar" role="group" aria-label="Apps you picked">
      <span class="num" role="status">{ids.length ? `${appsWord(ids.length)} picked` : "Pick the apps you want"}</span>
      {ids.length < all && <Button size="sm" kind="ghost" onClick={onAll}>Pick all {all}</Button>}
      <span class="col-gap" />
      <Button size="sm" kind="ghost" onClick={onDone}>Cancel</Button>
      <AddToCollection small ids={ids} nameOf={nameOf} onDone={onDone} />
    </div>
  );
}
