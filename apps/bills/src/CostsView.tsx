// “Costs”: a year of every bill, largest first, and the same by kind.
import { useListMotion } from "@mini/kit";
import { useMemo, useRef } from "preact/hooks";
import { useMoney } from "./amounts";
import { Rows } from "./BillList";
import { BarRow } from "./BarRow";
import { costs, type Overview } from "./outlook";

export function CostsView({ data, onOpen }: { data: Overview; onOpen: (id: string) => void }) {
  const m = useMoney(), c = useMemo(() => costs(data.bills, m.cash), [data, m]);
  const bills = c.bills.map((b) => b.amount), kinds = c.kinds.map((k) => k.amount);
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, [...(kinds.length > 1 ? c.kinds.map((k) => `kind ${k.name}`) : []), ...c.bills.map((b) => `bill ${b.id}`)]);
  return (
    <Rows box={list}>
      {c.kinds.length > 1 && (
        <section aria-labelledby="bi-kinds">
          <h2 id="bi-kinds" class="bi-group">By kind, in a year</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="bi-bars" role="list">{c.kinds.map((k) => <li key={k.name} data-flip-key={`kind ${k.name}`}><BarRow name={k.name} value={k.amount} of={kinds} estimated={k.estimated} /></li>)}</ul>
        </section>
      )}
      <section aria-labelledby="bi-each">
        <h2 id="bi-each" class="bi-group">Each bill, in a year</h2>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="bi-bars" role="list">{c.bills.map((b) => <li key={b.id} data-flip-key={`bill ${b.id}`}><BarRow name={b.name} value={b.amount} of={bills} estimated={b.estimated} onClick={() => b.id && onOpen(b.id)} /></li>)}</ul>
      </section>
    </Rows>
  );
}
