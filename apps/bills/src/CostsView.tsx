// “Costs”: a year of every bill, largest first, and the same by kind. A kind opens to show the bills it is made of.
import { ListRow, useListMotion } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { Amount, useMoney } from "./amounts";
import { Rows } from "./BillList";
import { BarRow } from "./BarRow";
import { KIND_LOOK, lookOf } from "./billPicture";
import type { Kind } from "./kinds";
import { OpeningRow } from "./MonthsView";
import { billsWord, costs, type Overview } from "./outlook";

export function CostsView({ data, onOpen }: { data: Overview; onOpen: (id: string) => void }) {
  const m = useMoney(), c = useMemo(() => costs(data.bills, m.cash), [data, m]);
  const bills = c.bills.map((b) => b.amount), kinds = c.kinds.map((k) => k.amount);
  const kindOf = new Map(data.bills.map((b) => [b.id, b.kind]));
  const [open, setOpen] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, [...(kinds.length > 1 ? c.kinds.map((k) => `kind ${k.name}`) : []), ...c.bills.map((b) => `bill ${b.id}`)]);
  return (
    <Rows box={list}>
      {c.kinds.length > 1 && (
        <section aria-labelledby="bi-kinds">
          <h2 id="bi-kinds" class="bi-group mini-home-label">By kind, in a year</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="bi-bars mini-home-card" role="list">{c.kinds.map((k, i) => {
            const isOpen = open === k.name, id = `bi-kind-${i}`, its = c.bills.filter((b) => kindOf.get(b.id ?? "") === k.name);
            return (
              <OpeningRow key={k.name} name={`kind ${k.name}`} open={isOpen} line={(press) => <BarRow tone={KIND_LOOK[k.name as Kind]?.tone} name={k.name} note={billsWord(its.length)} value={k.amount} of={kinds} estimated={k.estimated} expanded={isOpen} controls={id} onClick={() => { press(); setOpen(isOpen ? "" : k.name); }} />}>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                {isOpen && <ul role="list" id={id} class="bi-card mini-home-list bi-inside" aria-label={`${k.name}, in a year`}>{its.map((b) => (
                  <li key={b.id}><ListRow data-col="open" title={b.name} trail={<Amount value={b.amount} of={its.map((x) => x.amount)} estimated={b.estimated} />} onClick={() => b.id && onOpen(b.id)} /></li>
                ))}</ul>}
              </OpeningRow>
            );
          })}</ul>
        </section>
      )}
      <section aria-labelledby="bi-each">
        <h2 id="bi-each" class="bi-group mini-home-label">Each bill, in a year</h2>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="bi-bars mini-home-card" role="list">{c.bills.map((b) => <li key={b.id} data-flip-key={`bill ${b.id}`}><BarRow tone={lookOf({ name: b.name, kind: kindOf.get(b.id ?? "") }).tone} name={b.name} value={b.amount} of={bills} estimated={b.estimated} onClick={() => b.id && onOpen(b.id)} /></li>)}</ul>
      </section>
    </Rows>
  );
}
