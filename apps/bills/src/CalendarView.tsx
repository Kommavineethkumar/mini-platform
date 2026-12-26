// biome-ignore-all lint/a11y/useSemanticElements: a grid of rows and cells, and not a table: a week's total goes under its week in a narrow pane
// biome-ignore-all lint/a11y/useFocusableInteractive: the button in each cell takes the keyboard, not the cell
// “Calendar”: one month of bills on their days, with what each week and the month come to. Wide, a day names its bills; narrow, it has its
// number, a short total and a sign, and the month stands below as a list. The arrow keys walk the days, and Enter opens one.
import { EmptyPanel, Icon, IconButton, Button, KindTile, LinkButton } from "@mini/kit";
import { homeNumbers } from "@mini/types/region";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { sayAmount, useMoney } from "./amounts";
import { lookOf } from "./billPicture";
import { type CalendarActs, DayPanel, MonthAgenda } from "./CalendarDay";
import { dayTitle, leftText, lookOfPayment, markText, nothingText, sayDay, shortAmount, stepDay, sumDays, weekdayNames, weeksOf, within } from "./calendar";
import { addMonths, dayOfMonth, lastDayOf, monthName, monthOf } from "./days";
import type { MarkOut } from "./dueDays";
import { useShown } from "./motion";
import { type BillOut, capital, paymentsWord, type Say } from "./outlook";
import type { PaymentOut } from "./payments";
import type { Calendar } from "./useCalendar";

/** What a day names before it says "2 more". */
const NAMED = 2;
export const focusDay = (day: string) => document.querySelector<HTMLElement>(`.bi-day[data-day="${CSS.escape(day)}"]`)?.focus();

/** A payment on its day. How it stands is a sign and, but for one that is simply to come, a word. */
function PayChip({ p, today, bill, say }: { p: PaymentOut; today: string; bill?: BillOut; say: Say }) {
  const look = lookOfPayment(p, today);
  return (
    <span class="bi-chip" data-look={look} title={`${p.name}, ${say(p.amount, p.estimated)}`}>
      <KindTile {...lookOf(bill ?? p)} />
      <span class="bi-chip-name">{p.name}</span>
      <span class="bi-chip-cost num"><span class="bi-chip-amount">{say(p.amount, p.estimated)}</span>
        {look === "paid" && <span class="bi-chip-state"><Icon name="check" size={12} /><span class="bi-chip-word">Paid</span></span>}
        {look === "late" && <span class="bi-chip-state"><Icon name="warn" size={12} />Late</span>}
      </span>
    </span>
  );
}
const PaydayChip = () => <span class="bi-chip" data-mark="payday"><Icon name="flag" size={12} /><span class="bi-chip-says">Payday</span></span>;
const MarkChip = ({ m, today }: { m: MarkOut; today: string }) => <span class="bi-chip" data-mark={m.kind} title={markText(m, today)}><Icon name="clock" size={12} /><span class="bi-chip-says">{markText(m, today)}</span></span>;

export function CalendarView({ cal, bills, beside, onAdd, ...on }: CalendarActs & { cal: Calendar; bills: readonly BillOut[]; /** An open day stands beside the calendar, not under it. */ beside: boolean }) {
  const m = useMoney(), grid = useRef<HTMLDivElement>(null), under = useRef<HTMLElement>(null), moved = useRef(false), keyed = useRef(false);
  const { month, today, first, data, day, at, bounds } = cal, say: Say = (n, about) => sayAmount(m, n, about), short = (n: number) => shortAmount(n, m.cash.code, homeNumbers(), say(n));
  const days = new Map((data?.days ?? []).map((d) => [d.day, d])), all = sumDays(data?.days ?? [], m.cash), name = monthName(month, today), kept = new Map(bills.map((b) => [b.id, b]));
  // Only a key moves the keyboard to another day: a month reached with its buttons leaves it on them.
  useLayoutEffect(() => { if (moved.current) { moved.current = false; focusDay(at); } }, [at, month]);
  // A day that opens under the calendar comes into sight, and takes the keyboard when it was opened with it.
  useEffect(() => {
    const el = under.current;
    if (!el || !day || beside) return;
    if (keyed.current) el.focus(); else el.scrollIntoView?.({ block: "nearest" });
    keyed.current = false;
  }, [day, beside]);
  useShown(grid, month);
  const close = () => { const was = day ?? at; cal.open(null); focusDay(was); };
  function key(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const from = (e.target as HTMLElement).dataset?.day;
    if (!from) return;
    if (e.key === "Escape" && day) { e.preventDefault(); cal.open(null); return; }
    const to = stepDay(e.key, from, first, { rtl: getComputedStyle(e.currentTarget as HTMLElement).direction === "rtl", year: e.shiftKey });
    if (!to) return;
    e.preventDefault();
    const next = within(to, bounds);
    if (next === from) return;
    moved.current = true;
    cal.move(next);
  }
  if (cal.error && !data) return <EmptyPanel size="compact" kind="error" title="This month could not be read" body={cal.error} action={{ label: "Try again", onClick: cal.retry }} />;
  const { earlier } = data ?? {};
  return (
    <div class="bi-cal">
      <div class="bi-cal-head">
        <span class="bi-cal-nav">
          <IconButton icon="left" label="Previous month" disabled={month <= bounds.first} onClick={() => cal.go(addMonths(month, -1))} />
          <h2 id="bi-cal-month" aria-live="polite">{name}</h2>
          <IconButton icon="right" label="Next month" disabled={month >= bounds.last} onClick={() => cal.go(addMonths(month, 1))} />
          {month !== monthOf(today) && <Button size="sm" onClick={() => { moved.current = true; cal.go(monthOf(today)); }}>This month</Button>}
        </span>
        <p class="bi-cal-sum">{!data ? "" : !all.count ? <span class="muted">{nothingText(month, today)}</span> : <><b class="num">{capital(say(all.amount, all.estimated))}</b> in all <span class="muted">{leftText(all, lastDayOf(month) < today, say)}</span></>}</p>
      </div>
      {earlier && <p class="bi-cal-earlier">{`${paymentsWord(earlier.count)} from before ${name} still to mark as paid, ${say(earlier.amount, earlier.estimated)}. `}<LinkButton size="inline" onClick={() => { keyed.current = true; cal.open(earlier.first); }}>{earlier.count > 1 ? "Show the oldest" : "Show it"}</LinkButton></p>}
      <div ref={grid} role="grid" class="bi-grid" aria-labelledby="bi-cal-month" aria-busy={!data} onKeyDown={key}>
        <div role="row" class="bi-week bi-week-names">
          {weekdayNames(first).map((n) => <span key={n} role="columnheader" aria-label={n}><span aria-hidden="true">{n.slice(0, 3)}</span></span>)}
          <span role="columnheader" class="bi-week-sum">Week</span>
        </div>
        {weeksOf(month, first).map((week, i) => {
          const sum = sumDays(week.flatMap((d) => (d && days.get(d)) || []), m.cash);
          return (
            // `data-id`: the week in sight stays there as a day opens beside the calendar (the kit's besidePlace.ts).
            <div role="row" class="bi-week" key={week.find(Boolean) ?? i} data-id={`week ${week.find(Boolean)}`}>
              {week.map((d, j) => {
                if (!d) return <span key={`x${j}`} role="gridcell" class="bi-out" />;
                const payments = data?.payments.filter((p) => p.date === d) ?? [], marks = data?.marks?.filter((x) => x.day === d) ?? [], total = days.get(d), looks = payments.map((p) => lookOfPayment(p, today)), payday = !!data?.paydays?.includes(d);
                const chips = [...marks.map((x) => <MarkChip key={`${x.kind} ${x.id}`} m={x} today={today} />), ...payments.map((p) => <PayChip key={p.id} p={p} today={today} bill={kept.get(p.id)} say={say} />)], more = chips.length - NAMED;
                return (
                  <span key={d} role="gridcell" aria-selected={d === day}>
                    <button type="button" class="bi-day" data-day={d} data-today={d === today ? "" : undefined} data-on={d === day ? "" : undefined} data-late={looks.includes("late") ? "" : undefined} tabIndex={d === at ? 0 : -1} aria-current={d === today ? "date" : undefined}
                      aria-label={data ? sayDay(d, payments, marks, sumDays(total ? [total] : [], m.cash), today, say, payday) : dayTitle(d, today)} onClick={(e) => { keyed.current = e.detail === 0; if (d === day) close(); else cal.open(d); }}>
                      <span class="bi-day-n num">{dayOfMonth(d)}</span>
                      <span class="bi-day-names" aria-hidden="true">{payday && <PaydayChip />}{chips.slice(0, NAMED)}{more > 0 && <span class="bi-day-more">{`${more} more`}</span>}</span>
                      {(total || marks.length > 0 || payday) && <span class="bi-day-short num" aria-hidden="true">
                        {total && <span>{short(total.amount)}</span>}
                        <span class="bi-day-signs">{payday && <span class="bi-day-paid"><Icon name="flag" size={10} /></span>}{looks.includes("late") ? <Icon name="warn" size={10} /> : total && !total.left ? <Icon name="check" size={10} /> : total && <i />}{marks.length > 0 && <Icon name="clock" size={10} />}</span>
                      </span>}
                    </button>
                  </span>
                );
              })}
              <span role="gridcell" class="bi-week-sum num" data-none={sum.count ? undefined : ""}>{sum.count > 0 && <><span class="bi-week-word">Week total </span>{say(sum.amount, sum.estimated)}</>}</span>
            </div>
          );
        })}
      </div>
      {day && !beside
        ? <section ref={under} tabIndex={-1} class="bi-under" aria-label={dayTitle(day, today)} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); close(); } }}><DayPanel title cal={cal} bills={bills} onAdd={onAdd} onClose={close} {...on} /></section>
        : !day && <div class="bi-agenda"><MonthAgenda cal={cal} bills={bills} {...on} /></div>}
    </div>
  );
}
