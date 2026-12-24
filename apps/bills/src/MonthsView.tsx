// “By month”: this month and the eleven after it, so the expensive one stands out. A month opens to show its bills.
import { ErrorNote, ListRow, Skeleton, useUnfold } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Amount, sayAmount, useMoney } from "./amounts";
import { BarRow } from "./BarRow";
import { Rows } from "./BillList";
import { dateText, monthName } from "./days";
import { dearest, type MonthOut } from "./outlook";
import { bills, explain } from "./useBills";

/** A month's line and, once it is pressed, its bills: they drop in, and the months under it slide to make room. */
function MonthRow({ open, line, children }: { open: boolean; line: (press: () => void) => ComponentChildren; children: ComponentChildren }) {
  const row = useRef<HTMLLIElement>(null), press = useUnfold(row, open);
  return <li ref={row}>{line(press)}{children}</li>;
}

export function MonthsView({ today, version, onOpen }: { today: string; version: number; onOpen: (id: string) => void }) {
  const m = useMoney();
  const [months, setMonths] = useState<MonthOut[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    bills.call("bills.year.v1", {}).then((r) => { if (live) { setMonths(r.months); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [version, today]);
  if (error) return <ErrorNote error={error} />;
  if (!months) return <div aria-hidden="true"><Skeleton height={34} /></div>;
  const of = months.map((x) => x.amount), most = dearest(months);
  return (
    <Rows box={list}>
      <p class="bi-say">{most ? `${monthName(most.month.month, today)} costs the most, ${sayAmount(m, most.month.amount, most.month.estimated)}${most.because ? `, because of ${most.because}` : ""}.` : "No month costs much more than the others."}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="bi-bars" role="list">{months.map((x, i) => {
        const isOpen = open === x.month, full = monthName(x.month, today);
        // The year is said once, where it begins.
        const name = i === 0 || x.month.endsWith("-01") ? full : full.replace(/ \d+$/, "");
        return (
          <MonthRow key={x.month} open={isOpen} line={(press) => <BarRow name={name} note={i === 0 ? "this month in full" : undefined} strong={x.month === most?.month.month} value={x.amount} of={of} estimated={x.estimated} expanded={isOpen} controls={`bi-m-${x.month}`} onClick={() => { press(); setOpen(isOpen ? null : x.month); }} />}>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            {isOpen && (x.bills.length ? <ul role="list" id={`bi-m-${x.month}`} class="bi-card bi-inside" aria-label={`Bills in ${full}`}>{x.bills.map((b) => (
              <li key={b.id}><ListRow data-col="open" title={b.name} sub={b.times > 1 ? `${b.times} payments` : dateText(b.date, today)} trail={<Amount value={b.amount} of={x.bills.map((y) => y.amount)} estimated={b.estimated} />} onClick={() => onOpen(b.id)} /></li>
            ))}</ul> : <p id={`bi-m-${x.month}`} class="muted bi-inside">Nothing comes out this month.</p>)}
          </MonthRow>
        );
      })}</ul>
    </Rows>
  );
}
