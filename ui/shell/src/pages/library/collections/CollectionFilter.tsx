// Library › Installed: showing only the apps of one collection.
import { Select } from "@mini/kit";
import type { Collection } from "../../../state/collections";

/** With fewer apps than this, and no collection of one's own, there is nothing to narrow. */
const LONG = 12;
/** The collections worth choosing: those with an app that is installed. */
export const filterable = (all: readonly Collection[], installed: ReadonlySet<string>): Collection[] =>
  all.some((c) => c.mine) || installed.size >= LONG ? all.filter((c) => c.apps.some((id) => installed.has(id))) : [];

export function CollectionFilter({ list, value, onChange }: { list: readonly Collection[]; value: string; onChange: (id: string) => void }) {
  if (!list.length) return null;
  return <Select width={170} ariaLabel="Show a collection" value={value} onChange={onChange} options={[{ value: "", label: "All apps" }, ...list.map((c) => ({ value: c.id, label: c.name }))]} />;
}
