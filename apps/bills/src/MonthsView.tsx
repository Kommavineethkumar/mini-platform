// “By month”: this month and the eleven after it, so the expensive one stands out. A month opens to show its bills.
import { EmptyPanel, ListRow, Skeleton, useUnfold } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Amount, sayAmount, useMoney } from "./amounts";
import { BarRow } from "./BarRow";
import { Rows } from "./BillList";
import { dateText, monthName } from "./days";
import { dearest, type MonthOut } from "./outlook";
import { bills, explain } from "./useBills";
import type { Money } from "@mini/sdk/view-money";

/** A month's line, or a kind's, and, once it is pressed, its bills: they drop in, and what is under it slides to make room. */
export function OpeningRow({ open, name, line, children }: { /** For the kit's list motion. */ name?: string; open: boolean; line: (press: () => void) => ComponentChildren; children: ComponentChildren }) {
  const row = useRef<HTMLLIElement>(null), press = useUnfold(row, open);
  return <li ref={row} data-flip-key={name}>{line(press)}{children}</li>;
}

/** Twelve months as bars, in the amounts of the provider around them. `note` says what the first one counts. `says` names other stretches of time than months, by the day they begin on. */
export function MonthBars({ months, today, note, says, nothing = "Nothing comes out this month.", onOpen }: { months: readonly MonthOut[]; today: string; note?: string; says?: (from: string) => { name: string; note?: string }; nothing?: string; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null), of = months.map((x) => x.amount), most = dearest(months);
  return (
    <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="bi-bars mini-home-card" role="list">{months.map((x, i) => {
        const isOpen = open === x.month, said = says?.(x.month), full = said?.name ?? monthName(x.month, today);
        // The year is said once, where it begins.
        const name = said || i === 0 || x.month.endsWith("-01") ? full : full.replace(/ \d+$/, "");
        return (
          <OpeningRow key={x.month} open={isOpen} line={(press) => <BarRow name={name} note={said ? said.note : i === 0 ? note : undefined} strong={x.month === most?.month.month} value={x.amount} of={of} estimated={x.estimated} expanded={isOpen} controls={`bi-m-${x.month}`} onClick={() => { press(); setOpen(isOpen ? null : x.month); }} />}>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            {isOpen && (x.bills.length ? <ul role="list" id={`bi-m-${x.month}`} class="bi-card mini-home-list bi-inside" aria-label={`Bills in ${full}`}>{x.bills.map((b) => (
              <li key={b.id}><ListRow data-col="open" title={b.name} sub={b.times > 1 ? `${b.times} payments` : dateText(b.date, today)} trail={<Amount value={b.amount} of={x.bills.map((y) => y.amount)} estimated={b.estimated} />} onClick={() => onOpen(b.id)} /></li>
            ))}</ul> : <p id={`bi-m-${x.month}`} class="muted bi-inside">{nothing}</p>)}
          </OpeningRow>
        );
      })}</ul>
    </>
  );
}
/** "June costs the most, ₹5,000, because of Car insurance". */
export function dearestText(months: readonly MonthOut[], today: string, m: Money): string {
  const most = dearest(months);
  return most ? `${monthName(most.month.month, today)} costs the most, ${sayAmount(m, most.month.amount, most.month.estimated)}${most.because ? `, because of ${most.because}` : ""}` : "No month costs much more than the others";
}

export function MonthsView({ today, version, onOpen }: { today: string; version: number; onOpen: (id: string) => void }) {
  const m = useMoney();
  const [months, setMonths] = useState<MonthOut[] | null>(null);
  const [error, setError] = useState(""), [tries, setTries] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    bills.call("bills.year.v1", {}).then((r) => { if (live) { setMonths(r.months); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [version, today, tries]);
  if (error) return <EmptyPanel size="compact" kind="error" title="The months could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} />;
  if (!months) return <div aria-hidden="true"><Skeleton height={34} /></div>;
  return (
    <Rows box={list}>
      <p class="bi-say">{dearestText(months, today, m)}.</p>
      <MonthBars months={months} today={today} note="this month in full" onOpen={onOpen} />
    </Rows>
  );
}
