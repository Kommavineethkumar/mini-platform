// What is due before the person is paid, on top of "Coming up" once they said when that is: one line, and pressed, the payments it
// speaks of, what the next pay period holds, and the six after the next payday as bars.
import { Disclosure, LinkButton } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { sayAmount, useMoney } from "./amounts";
import { afterText, beforeText, heaviestText, lateText, leftWords, type PaydayOut, periodName } from "./beforePayday";
import { Rows } from "./BillList";
import { PayRow } from "./CalendarDay";
import { dateText, whenText } from "./days";
import { MonthBars } from "./MonthsView";
import type { BillOut, Say } from "./outlook";
import type { PaymentOut } from "./payments";

export function PaydayPart({ data, bills, onOpen, onMark, onChange }: { data: PaydayOut; bills: readonly BillOut[]; onOpen: (id: string) => void; onMark: (p: PaymentOut) => void; onChange: () => void }) {
  const m = useMoney(), say: Say = (n, about) => sayAmount(m, n, about), box = useRef<HTMLDivElement>(null), [open, setOpen] = useState(false);
  const { before, periods = [], paid, today } = data;
  if (!before) return null;
  const late = lateText(before, say), left = before.left === undefined ? "" : leftWords(before.left, before.estimated, say, paid?.setAside), short = (before.left ?? 0) < 0;
  const months = periods.map((x) => ({ ...x, month: x.from })), at = new Map(periods.map((x) => [x.from, x]));
  return (
    <div class="bi-pay mini-home-card" data-late={late ? "" : undefined}>
      <Disclosure open={open} onToggle={setOpen} title={beforeText(before, say)} sub={(late || left) && <>{late && <span class="bi-pay-late">{late}. </span>}{left && <span class={short ? "bi-pay-late" : undefined}>{left}.</span>}</>}>
        {open && <Rows box={box}>
          {before.payments.length > 0 && (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
            <ul role="list" class="bi-card mini-home-list" aria-label="Due before you are paid">{before.payments.map((p) => <PayRow key={`${p.id} ${p.date}`} p={p} of={before.payments.map((x) => x.amount)} bills={bills} today={today} when={p.date < today ? dateText(p.date, today) : whenText(p.date, today)} onOpen={onOpen} onMark={onMark} />)}</ul>
          )}
          <section class="bi-pay-after" aria-label="After that">
            <p>{`${afterText(periods, say)}.`}</p>
            <p class="muted">{`${heaviestText(data, say)}.`}</p>
          </section>
          {periods.some((x) => x.count) && <MonthBars months={months} today={today} onOpen={onOpen} nothing="Nothing is due then." says={(from) => { const x = at.get(from); return x ? { name: periodName(x, today), note: x.left === undefined ? undefined : leftWords(x.left, x.estimated, say) } : { name: from }; }} />}
          <p class="muted bi-pay-how">{`${data.howOften}. `}<LinkButton size="inline" haspopup="dialog" onClick={onChange}>Change when you are paid</LinkButton></p>
        </Rows>}
      </Disclosure>
    </div>
  );
}
