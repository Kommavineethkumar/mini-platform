// What a worked-out field is made of (docs/design/builder-worked-out.md): two sides and the word between them, picked and never
// typed as a formula. A part of a line of FieldRows.tsx, under it as the words of a choice are.
import { Button } from "@mini/kit";
import type { WorkOp } from "../core/app/worked";
import { type FieldRow, opsFor, type RowSide, sidesFor, withWork } from "../core/fieldRows";

const NUMBER = " number", TODAY = " today";
const valueOf = (s: RowSide) => (!s ? "" : "field" in s ? s.field : "typed" in s ? NUMBER : TODAY);
const sideFrom = (v: string): RowSide => (!v ? null : v === NUMBER ? { typed: "" } : v === TODAY ? { today: true } : { field: v });

export function WorkedOut({ row, rows, onRow, focus, onDone }: { row: FieldRow; rows: readonly FieldRow[]; onRow: (to: FieldRow) => void; focus: (at: string) => void; onDone: () => void }) {
  const w = row.work ?? { a: null, op: "plus" as WorkOp, b: null };
  const name = row.label.trim() || "this field";
  const ops = opsFor(w.a, rows);
  const side = (at: "a" | "b", label: string) => {
    const now = w[at], op = at === "b" ? w.op : undefined;
    const list = sidesFor(row, rows, op);
    const gone = now && "field" in now && !list.some((r) => r.id === now.field);
    const value = gone ? "" : valueOf(now);
    const sums = !op || (op !== "days until" && op !== "joined with"), days = !op || op === "days until";
    const pick = (v: string) => { const to = sideFrom(v); if (v === NUMBER) focus(`typed-${at}-${row.id}`); onRow(withWork(row, rows, { [at]: to })); };
    return (
      <div class="bd-calc-side">
        <select class="inp" data-at={`side-${at}-${row.id}`} aria-label={`${label} of ${name}`} value={value} onChange={(e) => pick(e.currentTarget.value)}>
          <option value="" disabled selected={!value}>Choose a field</option>
          {list.map((r) => <option key={r.id} value={r.id} selected={r.id === value}>{r.label.trim()}</option>)}
          {sums && <option value={NUMBER} selected={value === NUMBER}>A number</option>}
          {days && <option value={TODAY} selected={value === TODAY}>Today</option>}
        </select>
        {now && "typed" in now && (
          <input class="inp" data-at={`typed-${at}-${row.id}`} inputMode="decimal" maxLength={19} placeholder="12" autocomplete="off" aria-label={`The number in ${name}`} value={now.typed}
            onInput={(e) => onRow(withWork(row, rows, { [at]: { typed: e.currentTarget.value.replace(",", ".") } }))} />
        )}
      </div>
    );
  };
  return (
    <div role="group" class="bd-calc" aria-label={`How ${name} is worked out`}>
      {side("a", "First part")}
      <select class="inp bd-calc-op" aria-label={`What ${name} does with them`} value={w.op} disabled={ops.length < 2} onChange={(e) => onRow(withWork(row, rows, { op: e.currentTarget.value as WorkOp }))}>
        {ops.map((o) => <option key={o} value={o} selected={o === w.op}>{o}</option>)}
      </select>
      {side("b", "Second part")}
      <Button size="sm" kind="ghost" onClick={onDone}>Done</Button>
    </div>
  );
}
