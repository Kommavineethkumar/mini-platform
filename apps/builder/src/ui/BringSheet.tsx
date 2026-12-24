// The look before the rows go in (core/bringRows.ts): each field of the app and the column it takes, what would be left out, and one
// press. A chunk of its own, loaded on the press that opens it.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, ProgressLine, Select } from "@mini/kit";
import type { TableSpec } from "../core/app/records";
import { type Brought, fieldLabel, type Match, planNotes, planRows, rowsWord, type SourceRows } from "../core/bringRows";
import type { Work } from "./BringRows";

export interface BringSheetProps {
  /** The app's name, and the table's. */
  name: string;
  from: string;
  table: TableSpec;
  src: SourceRows;
  match: Match;
  before: Brought | null;
  /** How many records the app has now. */
  has: number;
  work: Work | null;
  onBring: (match: Match) => void;
  /** Closes it. While rows come in it stops them: those that are in stay, with Undo. */
  onClose: () => void;
}

const EMPTY = "-";

export function BringSheet({ name, from, table, src, match: start, before, has, work, onBring, onClose }: BringSheetProps) {
  const [match, setMatch] = useState<Match>(start);
  const plan = useMemo(() => planRows(table, src, match, before, has), [table, src, match, before, has]);
  const fields = table.fields.filter((f) => f.type !== "file" && f.type !== "link");
  const columns = [{ value: EMPTY, label: "Leave empty" }, ...src.columns.map((c, i) => ({ value: String(i), label: c.name }))];
  const choose = (field: string, value: string) => {
    const { [field]: _, ...rest } = match;
    setMatch(value === EMPTY ? rest : { ...rest, [field]: Number(value) });
  };
  const notes = planNotes(plan, table, Boolean(before));
  return (
    <Dialog class="bd-bring" title={`Bring in ${rowsWord(plan.ready.length)}`} sub={`From “${from}” to the ${table.many} in ${name || "your app"}`} width={480} onClose={onClose}
      footer={work
        ? <Button onClick={onClose}>Stop</Button>
        : <><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!plan.now} onClick={() => onBring(match)}>{plan.now ? `Bring in ${rowsWord(plan.now)}` : "Bring in"}</Button></>}>
      {work ? (
        <div class="bd-bring-work">
          <p role="status">Bringing in <span class="num">{rowsWord(work.total)}</span>…</p>
          <ProgressLine value={work.total ? work.done / work.total : 0} label="Rows brought in" />
          <p class="muted small">Stop keeps the rows that are in. You can take them out again with Undo.</p>
        </div>
      ) : (
        <>
          <p>They go into the app on this computer. When you give the app to someone, the rows do not go with it.</p>
          <div class="bd-bring-match">
            {fields.map((f) => {
              const missing = f.required && f.type !== "choice" && f.type !== "yesno" && match[f.name] === undefined;
              const first = plan.first[f.name];
              return <Select key={f.name} label={fieldLabel(f.name)} value={match[f.name] === undefined ? EMPTY : String(match[f.name])} options={columns} invalid={missing} onChange={(v) => choose(f.name, v)}
                {...(missing ? { hint: "The app needs this. Choose a column." } : first ? { hint: <span class="ell bd-bring-first" title={first}>Such as {first}</span> } : {})} />;
            })}
          </div>
          {notes.length > 0 && <ul class="bd-bring-notes muted small" aria-live="polite">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </>
      )}
    </Dialog>
  );
}
