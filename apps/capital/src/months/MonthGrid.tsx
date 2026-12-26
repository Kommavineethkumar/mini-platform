// A month as a calendar. Under each date stand its hours, one bar for each: its colour is what it was for, its height the value it
// was given. The words under the bars say it too. The arrow keys go from day to day, and on into the month beside this one.
import { useEffect, useRef } from "preact/hooks";
import { categoryName, type Row } from "../core";
import { addDays, dayWord } from "../planTimes";
import { colourOf } from "../usual/model";
import { average, bounds, type ByDay, countsOf, heldWords, isClosed, monthWeeks, periodOf, type Period, scoreOf, valueWord } from "./monthsModel";
import { lineOf } from "../review/reviewModel";

/** The most bars one day draws; the number beside them says all. */
const BARS = 12;
const weekday = (date: string, style: "long" | "short" | "narrow") => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: style });

const Bar = ({ hour }: { hour: Row }) => {
  const score = isClosed(hour) ? scoreOf(hour) : null;
  return <i class={isClosed(hour) ? (score === null ? "is-plain" : undefined) : "is-open"} data-cat={colourOf(hour.category)} style={{ height: `${score === null ? 40 : score * 20}%` }}/>;
};

export function MonthGrid({ days, period, today, first, category, open, stop, setStop, onOpen, onTurn }: {
  days: ByDay; period: Period; today: string; first: number; category: string;
  /** The day that is open beside it. */ open: string; /** The day Tab comes to, and the way to go to another; `focus` when a key went there. */
  stop: string; setStop: (date: string, focus: boolean) => void; onOpen: (date: string) => void; /** So many months on or back. */ onTurn: (n: number) => void;
}) {
  const weeks = monthWeeks(period, first), { from, to } = bounds(period), grid = useRef<HTMLTableElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const i = weeks.flat().indexOf(stop) % 7;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -i, End: 6 - i }[e.key];
    if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); onTurn(e.key === "PageUp" ? -1 : 1); return; }
    if (step === undefined) return;
    e.preventDefault();
    const next = addDays(stop, step);
    // A month still to come has nothing to look back on.
    if (periodOf(next, false) <= periodOf(today, false)) setStop(next, true);
  };
  return <table ref={grid} class="mo-month" onKeyDown={onKey}>
    <thead><tr>{(weeks[0] ?? []).map((d) => <th key={d} scope="col"><span class="mo-long" aria-hidden="true">{weekday(d, "short")}</span><span class="mo-short" aria-hidden="true">{weekday(d, "narrow")}</span><span class="sr-only">{weekday(d, "long")}</span></th>)}</tr></thead>
    <tbody>{weeks.map((week) => <tr key={week[0]}>{week.map((date) => {
      if (date < from || date > to) return <td key={date} class="mo-out"/>;
      const rows = (days.get(date) ?? []).filter((h) => !category || lineOf(h) === category), closed = rows.filter(isClosed), avg = average(closed), [main] = countsOf(closed.length ? closed : rows);
      return <td key={date}><Day date={date} today={today} rows={rows} closed={closed.length} main={main?.category ?? ""} value={avg} open={open === date} stop={stop === date} onOpen={() => { setStop(date, false); onOpen(date); }}/></td>;
    })}</tr>)}</tbody>
  </table>;
}

function Day({ date, today, rows, closed, main, value, open, stop, onOpen }: { date: string; today: string; rows: Row[]; closed: number; main: string; value: number | null; open: boolean; stop: boolean; onOpen: () => void }) {
  const said = `${dayWord(date, today)}: ${heldWords(rows, date >= today)}`;
  return <button type="button" class={`mo-day${rows.length ? "" : " is-empty"}${date === today ? " is-today" : ""}${date > today ? " is-ahead" : ""}`} data-date={date} tabIndex={stop ? 0 : -1} aria-pressed={open} aria-current={date === today ? "date" : undefined} aria-label={said} title={rows.length ? said : undefined} onClick={onOpen}>
    <span class="mo-top"><span class="mo-num">{Number(date.slice(8))}</span>{closed > 0 && <span class="mo-count">{closed}<span class="mo-unit"> h</span></span>}</span>
    <span class="mo-bars">{rows.slice(0, BARS).map((h) => <Bar key={h.id} hour={h}/>)}</span>
    <span class="mo-words">{main && <span>{categoryName(main)}</span>}{value !== null && <span>Value {valueWord(Math.round(value * 10) / 10)}</span>}{closed === 0 && rows.length > 0 && <span>{rows.length} {date < today ? "open" : "planned"}</span>}</span>
  </button>;
}

/** The keyboard goes to `key`'s own button once it is drawn, when a key asked for it. */
export function useGoTo(box: { current: HTMLElement | null }, attr: string, key: string, asked: { current: boolean }) {
  useEffect(() => { if (asked.current) { asked.current = false; box.current?.querySelector<HTMLElement>(`[${attr}="${key}"]`)?.focus(); } });
}
