// The other ways to run a collection, each its own Labs switch. One quiet line under the heading of a run, there only for what is on.
import { Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Collection } from "../core/types";
import { DRAFT, type Tests } from "../model";
import { RowsDialog } from "./Rows";

export type Way = "rows";
/** Is there any other way to run, for the menus to lead to? */
export const anyWay = ({ state: { labs } }: Tests): boolean => labs.rows || labs.compare;

export function useWays(m: Tests, set: Collection) {
  const [open, setOpen] = useState<Way | null>(null), { labs } = m.state, rows = m.state.tables[set.id]?.table.rows.length;
  const bar = set.id === DRAFT || !anyWay(m) || !set.requests.length ? null : (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not fields of a form
    <div class="ts-ways" role="group" aria-label="Other ways to run">
      {labs.rows && <button type="button" class="ts-part" data-holds={rows ? "" : undefined} aria-haspopup="dialog" onClick={() => setOpen("rows")}><Icon name="list" size={14} />Once for each row{rows ? <span>{rows}</span> : null}</button>}
      {labs.compare && <button type="button" class="ts-part" onClick={() => m.compare.show(set.id)}><Icon name="columns" size={14} />Compare two servers</button>}
    </div>
  );
  return { bar, open: setOpen, dialog: open === "rows" ? <RowsDialog m={m} set={set} onClose={() => setOpen(null)} /> : null };
}
