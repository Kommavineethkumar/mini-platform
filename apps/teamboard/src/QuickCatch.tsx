// Add a task from anywhere on the board (Q): the column it goes to, and the same form a column has (QuickAdd in Board.tsx),
// so a line is read here exactly as it is read there. What is typed and not added waits in that column's form.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Dialog, Icon, useFieldId } from "@mini/kit";
import "./quickCatch.css";

export interface CatchColumn { id: string; name: string }

export function QuickCatch({ columns, column: usual, help, form, onClose }: {
  columns: CatchColumn[]; column: string;
  /** What the end of a line can say, when the board reads more than a day. */
  help?: string | undefined;
  /** The form for one column. `added` is told the title of each task it made. */
  form: (to: CatchColumn, added: (title: string) => void) => ComponentChildren;
  onClose: () => void;
}) {
  const [column, setColumn] = useState(() => columns.find((c) => c.id === usual)?.id ?? columns[0]?.id ?? usual);
  const [added, setAdded] = useState<{ title: string; to: string; n: number } | null>(null);
  const toId = useFieldId("qc");
  const to = columns.find((c) => c.id === column) ?? columns[0];
  if (!to) return null;
  return (
    <Dialog title="Add a task" class="qc-box" width={480} onClose={onClose}>
      <div class="qc">
        <span class="qc-to"><label for={toId}>To</label>
          <select id={toId} class="inp sm" value={to.id} onChange={(e) => setColumn(e.currentTarget.value)}>
            {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </span>
        {form(to, (title) => setAdded((a) => ({ title, to: to.name, n: (a?.n ?? 0) + 1 })))}
        {added ? <p class="qc-done mini-settle-sm" role="status" key={added.n}><Icon name="check" size={13} /><span class="ell">Added to {added.to}: {added.title}</span></p>
          : help ? <p class="qc-say">{help}</p> : null}
      </div>
    </Dialog>
  );
}
