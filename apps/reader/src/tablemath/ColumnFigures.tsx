// The same figures as the pencil's, in words (Labs, Work with a table on the page): a line for each column of figures, in the table
// dialog and in the Tables list, so nothing of it is only there for a pointer. Below them, the way to the Tables app.
import { useMemo } from "preact/hooks";
import type { LabsApi } from "../labs/useReaderLabs";
import type { ShownTable } from "../labs/useTables";
import { columnLine, numberColumns } from "./columns";
import { OpenInTables } from "./OpenInTables";
import "./tablemath.css";

/** Columns named in the list, where the line has to stay short. */
const IN_LIST = 3;

export function ColumnFigures({ api, table, label, list, onDone }: { api: LabsApi; table: ShownTable; label: string; list?: boolean; onDone?(): void }) {
  const lines = useMemo(() => numberColumns(table).map((c) => columnLine(c, list)), [table, list]);
  const shown = list ? lines.slice(0, IN_LIST) : lines, more = lines.length - shown.length;
  return (
    <div class="tm-figures" data-list={list ? "" : undefined}>
      {list
        ? shown.length > 0 && <p class="labs-note">Column figures: {shown.map((l) => `${l.name}, ${l.text}`).join("; ")}{more ? `; and ${more} more` : ""}</p>
        : shown.length > 0 && <section aria-label="Column figures"><h3 class="tm-head">Column figures</h3><dl>{shown.map((l, i) => <div key={i}><dt>{l.name}</dt><dd>{l.text}</dd></div>)}</dl></section>}
      <OpenInTables api={api} table={table} label={label} ask={list} onDone={onDone} />
    </div>
  );
}
