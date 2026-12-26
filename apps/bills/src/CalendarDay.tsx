// What one day of the calendar holds, and the same rows for a whole month: under a small calendar the month stands as a list, and one
// day opens there or, where there is room, beside the grid (App.tsx). A payment the person makes is marked from here, and taken back.
import { Button, IconButton, KindTile, ListRow } from "@mini/kit";
import { useRef } from "preact/hooks";
import { Amount, sayAmount, useMoney } from "./amounts";
import { Rows } from "./BillList";
import { lookOf } from "./billPicture";
import { dayTitle, leftText, lookOfPayment, markText, markWhy, stateText, sumDays } from "./calendar";
import { spokenDates } from "./days";
import type { MarkOut } from "./dueDays";
import { type BillOut, billsWord, capital, type Say } from "./outlook";
import type { PaymentOut } from "./payments";
import type { Calendar, MonthData } from "./useCalendar";

export interface CalendarActs { onOpen: (id: string) => void; onMark: (p: PaymentOut) => void; /** A new bill, with this day filled in. */ onAdd: (day: string) => void; /** Says anew when they are paid. */ onPayday?: () => void }
type Shown = Pick<CalendarActs, "onOpen" | "onMark" | "onPayday"> & { bills: readonly BillOut[]; today: string };

/** `when`: its day, where the rows do not stand under it. */
export function PayRow({ p, of, bills, today, when, onOpen, onMark }: Shown & { p: PaymentOut; of: readonly number[]; when?: string }) {
  const m = useMoney(), look = lookOfPayment(p, today), b = bills.find((x) => x.id === p.id), state = [when && capital(when), stateText(p, today)].filter(Boolean).join(" · "), paid = look === "paid";
  return (
    <li data-id={p.id} data-look={look}>
      <ListRow size="lg" wrap data-col="open" lead={<KindTile {...lookOf(b ?? p)} />} title={p.name} sub={<span class="bi-state">{state}</span>} aria-label={spokenDates(`${p.name}, ${sayAmount(m, p.amount, p.estimated)}, ${state.replace(" · ", ", ")}`)} onClick={() => onOpen(p.id)}
        actions={<>
          {p.payMyself && <span data-col="act"><Button size="sm" label={paid ? `Mark ${p.name} as not paid` : `Mark ${p.name} as paid`} haspopup={!paid && b?.changesEachTime ? "dialog" : undefined} onClick={() => onMark(p)}>{paid ? "Not paid" : "Mark as paid"}</Button></span>}
          <span class="bi-cost" aria-hidden="true"><Amount value={p.amount} of={of} estimated={p.estimated} /></span>
        </>} />
    </li>
  );
}
const MarkRow = ({ m, today, onOpen }: Pick<Shown, "today" | "onOpen"> & { m: MarkOut }) => (
  <li data-mark={m.kind}><ListRow size="lg" wrap data-col="open" lead={<KindTile icon="clock" tone="amber" />} title={markText(m, today)} sub={markWhy(m, today)} aria-label={spokenDates(`${markText(m, today)}. ${markWhy(m, today)}`)} onClick={() => onOpen(m.id)} /></li>
);
const PaydayRow = ({ onPayday }: Pick<Shown, "onPayday">) => (
  <li data-mark="payday"><ListRow size="lg" wrap data-col="open" lead={<KindTile icon="flag" tone="green" />} title="Payday" sub="A new pay period begins" aria-label={onPayday ? "Payday. Change when you are paid" : "Payday"} onClick={onPayday} /></li>
);
function DayRows({ day, data, label, ...on }: Shown & { day: string; data: MonthData; label: string }) {
  const payments = data.payments.filter((p) => p.date === day), of = data.payments.map((p) => p.amount);
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="bi-card mini-home-list" aria-label={label}>
      {data.paydays?.includes(day) && <PaydayRow onPayday={on.onPayday} />}
      {(data.marks ?? []).filter((m) => m.day === day).map((m) => <MarkRow key={`${m.kind} ${m.id}`} m={m} today={on.today} onOpen={on.onOpen} />)}
      {payments.map((p) => <PayRow key={p.id} p={p} of={of} {...on} />)}
    </ul>
  );
}

/** `title`: with its own name on top and a way back, for a day that opens under the calendar. */
export function DayPanel({ cal, bills, title, onAdd, onClose, ...on }: CalendarActs & { cal: Calendar; bills: readonly BillOut[]; title?: boolean; onClose?: () => void }) {
  const m = useMoney(), box = useRef<HTMLDivElement>(null), { data, today } = cal, day = cal.day ?? "", say: Say = (n, about) => sayAmount(m, n, about);
  if (!day) return null;
  const sum = sumDays((data?.days ?? []).filter((d) => d.day === day), m.cash), any = sum.count > 0 || !!data?.marks?.some((x) => x.day === day) || !!data?.paydays?.includes(day), name = dayTitle(day, today);
  return (
    <div class="bi-day-panel">
      {title && <header class="bi-day-head"><h2>{name}</h2><IconButton icon="x" label="Close this day" onClick={() => onClose?.()} /></header>}
      {data && <p class="bi-day-sum">{sum.count ? <><b class="num">{capital(say(sum.amount, sum.estimated))}</b>{` for ${billsWord(sum.count)}. ${leftText(sum, day < today, say)}.`}</> : "Nothing is due on this day."}</p>}
      {data && any && <Rows box={box}><DayRows day={day} data={data} label={`Bills on ${name}`} bills={bills} today={today} {...on} /></Rows>}
      <span><Button icon="plus" haspopup="dialog" onClick={() => onAdd(day)}>Add a bill on this day</Button></span>
    </div>
  );
}

/** The month as a list, by day: what a small calendar has no room to name. */
export function MonthAgenda({ cal, bills, ...on }: Pick<CalendarActs, "onOpen" | "onMark" | "onPayday"> & { cal: Calendar; bills: readonly BillOut[] }) {
  const box = useRef<HTMLDivElement>(null), { data, today } = cal;
  if (!data) return null;
  const days = [...new Set([...(data.days ?? []), ...(data.marks ?? [])].map((d) => d.day).concat(data.paydays ?? []))].sort();
  if (!days.length) return null; // the line on top says it
  return (
    <Rows box={box}>
      {days.map((day) => { const name = dayTitle(day, today); return (
        <section key={day}><h3 class="bi-group mini-home-label" data-now={day === today ? "" : undefined}>{day === today ? `Today, ${name}` : name}</h3><DayRows day={day} data={data} label={`Bills on ${name}`} bills={bills} today={today} {...on} /></section>
      ); })}
    </Rows>
  );
}
