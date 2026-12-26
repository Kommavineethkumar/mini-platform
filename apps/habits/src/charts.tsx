// The pictures of how habits go: a bar for each part of the time, one for each weekday, a line of small bars for a row, and every day
// of a year. One colour, the green of a tick. What is pointed at, or has the keyboard, is said in words beside the title, and every bar
// and day has its numbers in its name.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { dateOfMonth, type DayId, DAY_IDS, longDate, parseDate, shortDate, shortMonth, shortWeekday, weekdayName, yearOf, monthName } from "./days";
import { type Insights, type MapDay, mapWords, type Part, type Range, shade, type Share } from "./insights";

const at = (date: string, today: number): number => parseDate(date) ?? today;
const share = (s: Share & { percent?: number }): string => (s.percent === undefined ? "nothing due" : `${s.percent}%, ${s.done} of ${s.of}`);

/** A part of the time in words: "Week of 7 December", "March 2026", "Friday 25 December". */
export function partName(p: Pick<Part, "from">, range: Range, today: number): string {
  const day = at(p.from, today);
  return range === "month" ? longDate(day, today) : range === "quarter" ? `Week of ${shortDate(day, today)}` : `${monthName(day)}${yearOf(day) === yearOf(today) ? "" : ` ${yearOf(day)}`}`;
}
/** What stands under each bar. Not every one has room for words. */
export function axisLabels(parts: readonly Pick<Part, "from">[], range: Range, today: number): string[] {
  const days = parts.map((p) => at(p.from, today));
  if (range === "year") return days.map(shortMonth);
  if (range === "month") return days.map((d, i) => ((days.length - 1 - i) % 7 === 0 ? `${dateOfMonth(d)} ${shortMonth(d)}` : ""));
  let last = "";
  return days.map((d, i) => { const month = shortMonth(d), next = days[i + 1], here = month !== last && (i > 0 || next === undefined || shortMonth(next) === month); if (here) last = month; return here ? month : ""; });
}

/** A card with a title, and what is pointed at in its picture in words. */
export function Panel({ title, says, children, class: extra, action }: { title: string; says?: ComponentChildren; children: ComponentChildren; class?: string; action?: ComponentChildren }) {
  return (
    <section class={`card panel${extra ? ` ${extra}` : ""}`} aria-label={title}>
      <header class="panel-head"><h2>{title}</h2>{says !== undefined && <span class="panel-says num" aria-hidden="true">{says}</span>}{action}</header>
      {children}
    </section>
  );
}

/** The share done in each part of the time. */
export function TrendPanel({ data, title, today }: { data: Pick<Insights, "parts" | "range" | "percent">; title: string; today: number }) {
  const { parts, range, percent } = data, [on, setOn] = useState(-1), [stop, setStop] = useState(-1), labels = axisLabels(parts, range, today), seen = parts[on], tab = parts[stop] ? stop : parts.length - 1;
  /** One tab stop: Left and Right go from bar to bar, Home and End to the ends. */
  const onKeyDown = (e: KeyboardEvent) => {
    const to = e.altKey || e.ctrlKey || e.metaKey ? undefined : { ArrowLeft: tab - 1, ArrowRight: tab + 1, Home: 0, End: parts.length - 1 }[e.key];
    if (to === undefined || !parts[to]) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")[to]?.focus();
  };
  return (
    <Panel title={title} says={seen ? <>{partName(seen, range, today)}: <b>{share(seen)}</b></> : percent === undefined ? undefined : <>Average <b>{percent}%</b></>}>
      <div class="trend">
        <div class="trend-scale num" aria-hidden="true"><span>100%</span><span>50%</span><span>0</span></div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; these are the bars of one picture */}
        <div class="trend-plot" role="group" aria-label={title} data-range={range} data-on={seen ? "" : undefined} onKeyDown={onKeyDown} onMouseLeave={() => setOn(-1)}>
          {percent !== undefined && <span class="trend-average" style={{ bottom: `${percent}%` }} />}
          {parts.map((p, i) => (
            <button key={p.from} type="button" class="trend-col" data-on={i === on ? "" : undefined} aria-label={`${partName(p, range, today)}: ${share(p)}`} tabIndex={i === tab ? 0 : -1} onMouseEnter={() => setOn(i)} onFocus={() => { setStop(i); setOn(i); }} onBlur={() => setOn(-1)} onClick={() => setOn(i)}>
              {p.percent === undefined ? <i class="trend-none" /> : <i class="trend-bar" style={{ height: `${Math.max(2, p.percent)}%` }} />}
            </button>
          ))}
        </div>
        <span />
        <div class="trend-axis" aria-hidden="true">{labels.map((l, i) => <span key={parts[i]?.from}>{l && <em>{l}</em>}</span>)}</div>
      </div>
    </Panel>
  );
}

/** How each weekday goes, in the order of the person's own week. */
export function WeekdayPanel({ data, first }: { data: Pick<Insights, "weekdays" | "bestDay" | "leastDay">; /** 1 for a week from Monday to 7 for one from Sunday. */ first: number }) {
  const { weekdays, bestDay, leastDay } = data, days = Array.from({ length: 7 }, (_, i) => weekdays[(first - 1 + i) % 7]).filter((d) => d !== undefined);
  const name = (d: DayId) => weekdayName(DAY_IDS.indexOf(d));
  return (
    <Panel title="By weekday" says={bestDay && leastDay ? <>Best on <b>{name(bestDay)}</b></> : undefined}>
      <ul class="weekdays" aria-label="By weekday">
        {days.map((d) => (
          <li key={d.day} data-best={d.day === bestDay ? "" : undefined} title={`${name(d.day)}: ${share(d)}`}>
            <span class="weekday-name" aria-hidden="true">{shortWeekday(DAY_IDS.indexOf(d.day))}</span><span class="sr-only">{name(d.day)}: {share(d)}</span>
            <span class="track" aria-hidden="true">{!!d.percent && <i style={{ width: `${d.percent}%` }} />}</span>
            <span class="weekday-n num" aria-hidden="true">{d.percent === undefined ? "–" : `${d.percent}%`}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Small bars in a row of the list: how one habit went over the same time. Its numbers stand beside it. */
export const Line = ({ values }: { values: readonly (number | null)[] }) => (
  <span class="line" data-many={values.length > 20 ? "" : undefined} aria-hidden="true">{values.map((v, i) => <i key={i} data-none={v === null ? "" : undefined} style={v === null ? undefined : { height: `${Math.max(8, v)}%` }} />)}</span>
);

/** Where the keyboard goes in the year: a column is a week, so Up and Down move by a day and Left and Right by a week. */
export function moveInYear(from: number, key: string, length: number): number | null {
  const to = { ArrowUp: from - 1, ArrowDown: from + 1, ArrowLeft: from - 7, ArrowRight: from + 7, Home: 0, End: length - 1 }[key];
  return to === undefined || to < 0 || to >= length ? null : to;
}

/** Every day of the last 53 weeks. A day opens with a press. */
export function YearPanel({ days, today, first, onOpen }: { days: readonly MapDay[]; today: number; first: number; onOpen: (date: string) => void }) {
  const [stop, setStop] = useState(days.length - 1), [on, setOn] = useState<number | null>(null), scroll = useRef<HTMLDivElement>(null);
  const start = at(days[0]?.date ?? "", today), full = days.filter((d) => d.of && d.done >= d.of).length;
  // The newest weeks are in sight first, where there is no room for all.
  useEffect(() => { const el = scroll.current; if (el) el.scrollLeft = el.scrollWidth; }, []);
  const months = useMemo(() => {
    const out: { week: number; name: string }[] = [];
    for (let i = 0; i < days.length; i++) { const d = start + i, week = Math.floor(i / 7); if (dateOfMonth(d) === 1 && week < 52) out.push({ week, name: shortMonth(d) }); }
    return out;
  }, [start, days.length]);
  const onKeyDown = (e: KeyboardEvent) => {
    const to = e.altKey || e.ctrlKey || e.metaKey ? null : moveInYear(stop, e.key, days.length);
    if (to === null) return;
    e.preventDefault();
    setStop(to);
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")[to]?.focus();
  };
  const seen = on === null ? undefined : days[on];
  return (
    <Panel title="Every day" class="year-panel" says={seen && on !== null ? mapWords(seen, today, start + on) : full ? <>Everything done on <b>{full} {full === 1 ? "day" : "days"}</b></> : undefined}>
      <div ref={scroll} class="year-scroll">
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; these are the days of one picture */}
        <div class="year" role="group" aria-label="Every day of the last year. The arrows move by a day or a week." onKeyDown={onKeyDown} onMouseLeave={() => setOn(null)}>
          {months.map((m) => <span key={m.week} class="year-month" aria-hidden="true" style={{ gridColumn: `${m.week + 2} / span 3` }}>{m.name}</span>)}
          {[0, 2, 4].map((row) => <span key={row} class="year-day" aria-hidden="true" style={{ gridRow: row + 2 }}>{shortWeekday((first - 1 + row) % 7)}</span>)}
          {days.map((d, i) => { const words = mapWords(d, today, start + i); return <button key={d.date} type="button" class="year-cell" data-shade={shade(d)} data-off={d.off ? "" : undefined} data-none={d.of ? undefined : ""} data-today={start + i === today ? "" : undefined} style={{ gridColumn: Math.floor(i / 7) + 2, gridRow: (i % 7) + 2 }} aria-label={words} aria-haspopup="dialog" tabIndex={i === stop ? 0 : -1} onMouseEnter={() => setOn(i)} onFocus={() => { setStop(i); setOn(i); }} onBlur={() => setOn(null)} onClick={() => onOpen(d.date)}><i /></button>; })}
        </div>
      </div>
      <p class="year-key muted" aria-hidden="true"><span>Press a day to see it.</span><span class="year-scale">Less {[0, 1, 2, 3, 4].map((s) => <i key={s} class="year-cell" data-shade={s}><i /></i>)} All done{days.some((d) => d.off) && <> <i class="year-cell" data-off="" data-none=""><i /></i> Day off</>}</span></p>
    </Panel>
  );
}

/** How far a run is on its way to the next length: "23 days in a row, 7 to go to 30". */
export function RunBar({ count, next }: { count: number; next?: { from: number; to: number } }) {
  if (!next) return null;
  return <span class="run-bar"><span class="track" aria-hidden="true"><i style={{ width: `${Math.max(4, (count / next.to) * 100)}%` }} /></span><span class="muted num">{next.to - count} to go to {next.to}</span></span>;
}
