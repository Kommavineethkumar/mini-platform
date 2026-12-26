// Pieces of a work period that stand elsewhere on the board (periods.ts): the chart of what is left, the choice of a period in an open
// task, and the period the board is in at the top of Insights.
import { useState, type ReactNode } from "preact/compat";
import { Button, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Task } from "./core";
import { shortDay } from "./plan";
import { axisOf } from "./insights";
import { leftWords, paceWords, rangeOf, stateOf, stateWords, type Left, type Period, type Plan } from "./periods";
import "./insights.css";
import "./periods.css";

/** What is left of a period, day by day, beside a steady pace. */
export function LeftChart({ period, left, today, tall }: { period: Period; left: Left; today: string; tall?: boolean }) {
  const [over, setOver] = useState<number | null>(null), { days, total } = left, n = days.length, { top, lines } = axisOf(Math.max(1, total, ...days.map((d) => d.left ?? 0)));
  const x = (i: number): number => ((i + 1) / n) * 100, y = (v: number): number => 100 - (v / top) * 100, drawn = days.flatMap((d, i) => (d.left === null ? [] : [{ i, v: d.left }]));
  // The line begins at everything there was, unless nobody saw the first days.
  const points = [...(left.since || !drawn.length ? [] : [{ i: -1, v: total }]), ...drawn], line = points.map((p) => `${x(p.i)} ${y(p.v)}`).join("L"), first = points[0], last = points[points.length - 1];
  const at = over === null ? undefined : days[over], step = Math.ceil(n / 6);
  if (!total) return null;
  return (
    <figure class="pd-chart" data-tall={tall ? "" : undefined} aria-label={`What is left of ${period.name}. ${paceWords(period, left, today)}`}>
      <div class="ins-plot" onPointerLeave={() => setOver(null)}>
        <div class="ins-lines" aria-hidden="true">{[0, ...lines].map((v) => <span key={v} data-base={v === 0 || undefined} style={{ bottom: `${(v / top) * 100}%` }}><b class="num">{v}</b></span>)}</div>
        <svg class="ins-area" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path class="pd-pace" d={`M0 ${y(total)}L100 ${y(0)}`} />
          {first && last && points.length > 1 && <><path class="pd-fill" d={`M${line}L${x(last.i)} 100L${x(first.i)} 100Z`} /><path class="pd-line" d={`M${line}`} /></>}
        </svg>
        {last && <i class="pd-now" aria-hidden="true" style={{ left: `${x(last.i)}%`, bottom: `${100 - y(last.v)}%` }} />}
        <div class="pd-days" aria-hidden="true">{days.map((d, i) => <span key={d.day} onPointerEnter={() => setOver(i)} />)}</div>
        {at && over !== null && <div class="ins-tip" aria-hidden="true" style={{ left: `${x(over)}%`, transform: `translateX(${over < n * 0.25 ? "0" : over > n * 0.75 ? "-100%" : "-50%"})` }}>
          <strong>{at.day === today ? "Now" : shortDay(at.day)}</strong>
          <span>{at.left === null ? (at.day > today ? "Still to come" : "Before counting began") : `${leftWords(at.left, left.unit)} left`}</span>
          <span class="muted">Steady pace: {Math.round(at.pace * 10) / 10}</span></div>}
      </div>
      <div class="ins-x" aria-hidden="true">{days.map((d, i) => <span key={d.day}>{(n - 1 - i) % step === 0 && <em>{shortDay(d.day)}</em>}</span>)}</div>
      <figcaption class="pd-cap muted"><span><i class="pd-key" />What is left</span><span><i class="pd-key pace" />Steady pace</span>
        {left.since && <span>Counted on this device since {shortDay(left.since)}</span>}{left.without > 0 && <span>{left.without} without an estimate</span>}</figcaption>
    </figure>
  );
}

export function StatePill({ p, today }: { p: Period; today: string }) { return <span class="pd-state" data-state={stateOf(p, today)}>{stateWords(p, today)}</span>; }

/** The period the board is in, at the top of Insights. */
export function PeriodCard({ period, left, today, onOpen }: { period: Period; left: Left; today: string; onOpen: () => void }) {
  return (
    <section class="ins-card pd-card" data-chart="period" aria-labelledby="ins-period">
      <header class="ins-card-head"><div class="ins-card-name"><h3 id="ins-period">{period.name}</h3><p>{rangeOf(period)}</p></div><StatePill p={period} today={today} /></header>
      <div class="pd-card-in">
        <div class="pd-card-words">
          {period.goal && <p class="pd-goal">{period.goal}</p>}
          <p class="pd-big"><b class="num">{left.now}</b> <span>{left.unit === "tasks" ? (left.now === 1 ? "task" : "tasks") : left.unit} left of {left.total}</span></p>
          <p class="muted">{paceWords(period, left, today, true)}</p>
          <span><Button size="sm" onClick={onOpen}>Open the work period</Button></span>
        </div>
        <LeftChart period={period} left={left} today={today} tall />
      </div>
    </section>
  );
}

/** In an open task's line of facts: the period it is in, with the way to another one. */
export function PeriodPick({ plan, task, today, mayWrite, onPick, onManage }: { plan: Plan; task: Task; today: string; mayWrite: boolean; onPick: (to: string) => void; onManage: () => void }): ReactNode {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), now = plan.of.get(task.id), open = plan.periods.filter((p) => !p.done);
  if (!mayWrite) return now ? <span class="muted">In {now.name}</span> : null;
  // A board that has no periods says nothing of them in every task.
  if (!open.length) return null;
  const pick = (to: string) => { setAt(null); if (to !== (now?.id ?? "")) onPick(to); };
  return <>
    <Button size="sm" kind={now ? undefined : "ghost"} icon="clock" haspopup="menu" expanded={!!at} title={now ? `${now.name}, ${rangeOf(now)}` : "Put this task in a work period"}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt((a) => (a ? null : { x: Math.max(8, Math.min(r.left, innerWidth - 268)), y: r.bottom + 4 })); }}>{now ? now.name : "Work period"}</Button>
    {at && <Popover x={at.x} y={at.y} width={260} label="Work period" onClose={() => setAt(null)}>
      {open.map((p) => <MenuItem key={p.id} check={p.id === now?.id} onClick={() => pick(p.id)}>{p.name} <span class="muted num">{rangeOf(p)}</span></MenuItem>)}
      <MenuSep />
      {now && <MenuItem onClick={() => pick("")}>Take out of {now.name}</MenuItem>}
      <MenuItem icon="clock" onClick={() => { setAt(null); onManage(); }}>All work periods</MenuItem>
    </Popover>}
  </>;
}
