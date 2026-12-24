// Make a table from these files (Labs): which columns there are. A set to start from, the columns of the table, and one the person names.
import { useState } from "preact/hooks";
import { Button, Checkbox, Field, Popover, Segmented } from "@mini/kit";
import { columnName, fieldNamed, MOST_COLUMNS, NAMES, ownId, SETS, type Column, type SetId } from "./columns";

/** Columns of its set that are off can come back; so can the net sum, which the checks use. */
const spare = (set: SetId, columns: readonly Column[]): Column[] => [...(set === "own" ? [] : SETS[set].columns), ...(set === "invoices" ? [{ id: "net" as const, name: NAMES.net }] : [])].filter((c) => !columns.some((d) => d.id === c.id));

export function ColumnsMenu({ x, y, set, columns, offers, onChoose, onClose }: { x: number; y: number; set: SetId; columns: Column[]; offers: { name: string; n: number }[]; onChoose: (set: SetId, columns: Column[]) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  // Kept in their places while the panel is open, so a tick taken off can be put back.
  const [listed] = useState(() => [...columns, ...spare(set, columns)]), rows = [...listed, ...columns.filter((c) => !listed.some((l) => l.id === c.id))].filter((c) => set !== "own" || c.id.startsWith("own:") || columns.some((d) => d.id === c.id)), full = columns.length >= MOST_COLUMNS, more = offers.filter((o) => !rows.some((c) => c.name === o.name)).slice(0, 5);
  const add = (given: string) => {
    const said = columnName(given), field = fieldNamed(said), id = field ?? ownId(said);
    if (!said || id === "own:" || full) return;
    setName("");
    if (!columns.some((c) => c.id === id)) onChoose(set, [...columns, { id, name: field ? NAMES[field] : said }]);
  };
  const toggle = (column: Column, on: boolean) => onChoose(set, on ? rows.filter((c) => c.id === column.id || columns.some((d) => d.id === c.id)) : columns.filter((c) => c.id !== column.id));
  return <Popover x={x} y={y} width={320} role="dialog" label="Columns" onClose={onClose}>
    <div class="ft-cols">
      <Segmented<SetId> kind="choice" label="Start from" value={set} onChange={(next) => { if (next !== set) onChoose(next, [...(next === "own" ? [] : SETS[next].columns), ...columns.filter((c) => c.id.startsWith("own:"))]); }}
        items={[{ value: "invoices", label: "Invoices" }, { value: "letters", label: "Letters" }, { value: "own", label: "My own" }]} />
      <form onSubmit={(e) => { e.preventDefault(); add(name); }}>
        <Field label="Add a column" value={name} onInput={setName} placeholder="Order number" disabled={full} hint={full ? `A table has ${MOST_COLUMNS} columns at most.` : "Mini looks for this label in every file."} />
        <Button type="submit" disabled={!name.trim() || full}>Add</Button>
      </form>
      {more.length > 0 && !full && <fieldset class="ft-offers" aria-label="In most of these files">{more.map((o) => <button key={o.name} type="button" class="chip" title={`In ${o.n} files`} onClick={() => add(o.name)}>{o.name}</button>)}</fieldset>}
      {rows.length > 0 && <div class="ft-collist">{rows.map((c) => <Checkbox key={c.id} label={c.name} checked={columns.some((d) => d.id === c.id)} onChange={(on) => toggle(c, on)} />)}</div>}
    </div>
  </Popover>;
}
