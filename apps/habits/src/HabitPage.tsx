// One habit: how it is going in three numbers, and its past weeks as a calendar where any day can be put right.
import { mini } from "@mini/sdk";
import { Button, ErrorNote, IconButton, RollingTally, Skeleton, Stat, useDelayed, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type DayState, dayWords, type HabitView, type HistoryView, sinceStart, nextPauseText, todayWords } from "./core";
import { dateOfMonth, longDate, parseDate, shortMonth, shortWeekday, weekdayOf, yearOf } from "./days";
import { type OnDay, useDayMenu } from "./DayMarks";
import { HabitTrends } from "./HabitTrends";
import { HabitMenu, type OnCommand } from "./HabitMenu";
import { Counted } from "./motion";
import { type OnTick, Tick } from "./Tick";
import { explain } from "./useHabits";
import type { Actions } from "./worker";

const actions = mini.typed<Actions>();
const WEEKS = 13;
const LEGEND: [DayState, string][] = [["done", "Done"], ["partly", "Partly done"], ["notdone", "Not done"], ["skipped", "Skipped"], ["paused", "Paused"], ["dayoff", "Day off"], ["off", "Not due"], ["unread", "Could not be read"]];

/** One tab stop: the arrows move by a day or a week, Home and End to the ends of the week. */
function moveFrom(at: number, key: string, length: number): number | null {
  const week = at - (at % 7);
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - 7, ArrowDown: at + 7, Home: week, End: Math.min(week + 6, length - 1) }[key];
  return to === undefined || to < 0 || to >= length ? null : to;
}

/** What stands beside each week: a month where it begins and, once two years are in view, the year under the first month of each. */
export function weekLabels(weeks: readonly (readonly number[])[]): string[] {
  const firsts = weeks.map((w, i) => w.find((d) => dateOfMonth(d) === 1) ?? (i === 0 ? w[0] : undefined));
  const all = weeks.flat(), years = all.length > 0 && yearOf(all[0] ?? 0) !== yearOf(all[all.length - 1] ?? 0);
  return firsts.map((first, i) => {
    if (first !== undefined) return shortMonth(first);
    const above = firsts[i - 1];
    return years && above !== undefined && (i === 1 || shortMonth(above) === "Jan") ? String(yearOf(above)) : "";
  });
}

function Calendar({ history, habit, today, onDay }: { history: HistoryView; habit: HabitView; today: number; onDay: OnDay }) {
  const days = sinceStart(history), last = days.length - 1;
  /** The day the keyboard was on last. By its date, since earlier weeks come in before it. */
  const [stop, setStop] = useState("");
  const { open, menu } = useDayMenu(habit, (date) => days.find((d) => d.date === date), onDay);
  const found = days.findIndex((d) => d.date === stop), at = found < 0 ? last : found, table = useRef<HTMLTableElement>(null);
  // More weeks, asked for with a press: the calendar settles as a whole.
  useListMotion(table, [], { view: days[0]?.date });
  const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, w) => days.slice(w * 7, w * 7 + 7)), labels = weekLabels(weeks.map((week) => week.map((d) => parseDate(d.date) ?? 0)));
  const onKeyDown = (e: KeyboardEvent) => {
    const to = e.altKey || e.ctrlKey || e.metaKey ? null : moveFrom(at, e.key, days.length);
    if (to === null) return;
    e.preventDefault();
    setStop(days[to]?.date ?? "");
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")[to]?.focus();
  };
  return (
    <>
      <p class="sr-only" id="weeks-text">{history.text}</p>
      <table ref={table} class="cal" aria-label="Past weeks" aria-describedby="weeks-text">
        <thead><tr><td />{days.slice(0, 7).map((d) => { const on = weekdayOf(parseDate(d.date) ?? 0); return <th key={on} scope="col">{shortWeekday(on)}</th>; })}</tr></thead>
        <tbody onKeyDown={onKeyDown}>
          {weeks.map((week, w) => {
            return (
              <tr key={week[0]?.date}>
                <th scope="row">{labels[w]}</th>
                {week.map((d, i) => {
                  const words = dayWords(d, habit, today), n = parseDate(d.date) ?? 0;
                  return <td key={d.date}><button type="button" class="cell num" data-state={d.state} data-today={n === today ? "" : undefined} aria-label={words} title={words} aria-haspopup="menu" aria-expanded={false} tabIndex={w * 7 + i === at ? 0 : -1} onFocus={() => setStop(d.date)} onClick={open(d)}>{dateOfMonth(n)}</button></td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {menu}
    </>
  );
}

export function HabitPage({ habit, version, today, onBack, onTick, onDay, onCommand, together, away, aims, children }: { habit: HabitView; version: number; today: number; together?: "can" | "is"; away?: boolean; aims?: { goal: boolean; end: boolean }; /** Who it is kept with. */ children?: ComponentChildren; onBack: () => void; onTick: OnTick; onDay: OnDay; onCommand: OnCommand }) {
  const [weeks, setWeeks] = useState(WEEKS), [history, setHistory] = useState<HistoryView | null>(null), [error, setError] = useState("");
  // Read again after every change, here or elsewhere: an old day put right may change none of the habit's own numbers.
  useEffect(() => {
    let gone = false;
    actions.call("habits.history.v1", { id: habit.id, weeks }).then((h) => { if (!gone) { setHistory(h); setError(""); } }, (e) => { if (!gone) setError(explain(e)); });
    return () => { gone = true; };
  }, [habit.id, version, weeks]);
  const slow = useDelayed(!history);
  const { status, run, last30 } = habit, stopped = status === "stopped";
  const seen = new Set(history?.days.map((d) => d.state));
  return (
    <>
      <header class="head">
        <IconButton icon="left" label="Back" onClick={onBack} />
        <div class="head-text"><h1 class="mini-home-figure" tabIndex={-1}>{habit.name}</h1><p class="muted">{habit.howOften}, from {longDate(parseDate(habit.from) ?? today, today)}</p>{habit.ticksWith && !stopped && <p class="muted">{habit.ticksWith.text}</p>}{habit.nextPause && <p class="muted">{nextPauseText(habit.nextPause, today)}</p>}</div>
        <span class="head-acts">
          {stopped || status === "paused" ? <Button kind="primary" onClick={() => onCommand(habit, stopped ? "restart" : "resume")}>Start again</Button> : status === "active" && <Button title="Pause until I start again" onClick={() => onCommand(habit, "pause")}>Pause</Button>}
          {!stopped && <Button onClick={() => onCommand(habit, "edit")}>Edit</Button>}
          <HabitMenu page habit={habit} onCommand={onCommand} together={together} away={away} aims={aims} />
        </span>
      </header>
      <div class="now card">
        <p class="num"><Counted text={todayWords(habit)} /></p>
        {status === "active" && habit.amount > 1 && <Button haspopup="dialog" onClick={() => onCommand(habit, "amount")}>Enter an amount</Button>}
        {status === "active" && <Tick habit={habit} onTick={onTick} />}
      </div>
      {children}
      {habit.today.state === "unread" && <p class="muted">What was kept is still there. An update of Habits, or a backup, may bring the ticks back.</p>}
      <ErrorNote error={error} />
      <div class="detail">
        {/* Three zeros say nothing about a habit that has only begun: the numbers come with the first day that counts. */}
        {(run.count > 0 || last30.done > 0 || !!history?.best.count) && <div class="stats">
          <Stat n={<RollingTally value={run.count} />} unit={run.count === 1 ? run.unit.slice(0, -1) : run.unit} label="in a row now" size={26} />
          {history && <Stat n={<RollingTally value={history.best.count} />} unit={history.best.count === 1 ? history.best.unit.slice(0, -1) : history.best.unit} label="best run" size={26} />}
          <Stat n={<RollingTally value={last30.done} />} unit={last30.of ? `of ${last30.of}` : last30.done === 1 ? "day" : "days"} label="in the last 30 days" size={26} />
        </div>}
        <section class="weeks" aria-label="Past weeks">
          {history ? <>
            {history.more && <Button kind="ghost" size="sm" onClick={() => setWeeks(weeks + WEEKS)}>Show earlier weeks</Button>}
            <Calendar history={history} habit={history.habit} today={today} onDay={onDay} />
            {/* Nothing but "Not due" needs no key. */}
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            {LEGEND.some(([s]) => s !== "off" && seen.has(s)) && <ul class="legend" role="list">{LEGEND.filter(([s]) => seen.has(s)).map(([s, plain]) => [s, s === "off" && habit.every === "week" ? "Not done" : plain] as const).map(([s, words]) => <li key={s}><span class="cell num" data-state={s} aria-hidden="true">7</span>{words}</li>)}</ul>}
          </> : slow && <Skeleton height={240} radius={10} />}
        </section>
      </div>
      <HabitTrends habit={habit} version={version} today={today} />
    </>
  );
}
