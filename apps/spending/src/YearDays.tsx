// A year day by day: a column for each week, a row for each weekday, and a shade for what was spent. All of it is one stop for Tab; the
// arrow keys go from day to day and from week to week. In a narrow window the grid scrolls by itself and begins at today.
import { IconButton, LinkButton, Skeleton } from "@mini/kit";
import { MONTHS, SHORT_MONTHS, WEEKDAYS } from "@mini/sdk/days";
import { spokenMoney } from "@mini/sdk/view-money";
import { homeWeek } from "@mini/types/region";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayInWords } from "./days";
import { entriesWord } from "./importPlan";
import { type DayPart, dayStep, shadeBounds, shadeOf, yearGrid } from "./insights";
import { entriesOf, type Open, useAnswer } from "./insightsAsk";
import { roughly } from "./month";
import { type Desk, minorOf, spending } from "./shared";

const isRtl = (el: Element): boolean => getComputedStyle(el).direction === "rtl";
const ROWS = [0, 1, 2, 3, 4, 5, 6];

export function YearDays({ desk, version, open }: { desk: Desk; version: number; open: Open }) {
  const { money, today } = desk, thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear), { data, error, again } = useAnswer(() => spending.call("spending.days.v1", { year }), [version, year, thisYear]);
  const shown = data?.year ?? year, { first } = homeWeek(), grid = useMemo(() => yearGrid(shown, first), [shown, first]);
  const days = useMemo(() => new Map((data?.days ?? []).map((d): [string, DayPart] => [d.date, { ...d, total: minorOf(d.total, money) }])), [data, money]);
  const bounds = useMemo(() => shadeBounds([...days.values()].map((d) => d.total), (n) => roughly(n, money.cash)), [days, money]);
  const start = `${shown}-01-01`, latest = data?.days[data.days.length - 1]?.date ?? start, here = shown === thisYear, end = here ? [latest, today].sort().pop() ?? today : `${shown}-12-31`;
  const [at, setAt] = useState<string | null>(null), stop = at && at >= start && at <= end ? at : here ? today : latest;
  const scroller = useRef<HTMLDivElement>(null);
  // A year begins at today, or at its first days when it is over.
  useLayoutEffect(() => {
    const box = scroller.current, cell = here ? box?.querySelector<HTMLElement>(`[data-day="${today}"]`)?.parentElement : null;
    // From the right, what is scrolled to counts below zero.
    if (box) box.scrollLeft = !cell ? 0 : isRtl(box) ? Math.min(0, cell.offsetLeft - cell.offsetWidth) : cell.offsetLeft + cell.offsetWidth * 2 - box.clientWidth;
  }, [shown, !data]);

  const words = (day: string, said = false): string => {
    const d = days.get(day), name = dayInWords(day, today).replace(/^[a-z]/, (l) => l.toUpperCase());
    return d ? `${name}: ${said ? spokenMoney(money, d.total) : money.say(d.total)}, ${entriesWord(d.count)}` : `${name}: nothing`;
  };
  const show = (day: string): void => { setAt(day); open(entriesOf(dayInWords(day, today).replace(/^[a-z]/, (l) => l.toUpperCase()), { from: day, to: day })); };
  const dayAt = (e: Event): string | undefined => (e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
  function onKeyDown(e: KeyboardEvent): void {
    const day = dayAt(e), to = !day || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ? null : dayStep(e.key, day, start, end, isRtl(e.currentTarget as HTMLElement));
    if (!to) return;
    e.preventDefault();
    setAt(to);
    scroller.current?.querySelector<HTMLElement>(`[data-day="${to}"]`)?.focus();
  }

  const years = data?.years ?? [thisYear], place = years.indexOf(shown), earlier = years[place + 1], later = place > 0 ? years[place - 1] : undefined;
  const top = [...days.values()].reduce<DayPart | null>((best, d) => (d.total > (best?.total ?? 0) ? d : best), null);
  const legend = bounds.length ? [`Under ${money.say(bounds[0] ?? 0)}`, ...bounds.map((b, i) => { const next = bounds[i + 1]; return next === undefined ? `${money.say(b)} or more` : `${money.say(b)} to ${money.say(next)}`; })] : ["Any spending"];
  const cells = (row: number) => grid.days.filter((d) => d.row === row).map(({ date, week }) => (
    // biome-ignore lint/a11y/useSemanticElements: a grid of buttons in rows, placed by week
    // biome-ignore lint/a11y/useFocusableInteractive: the button in it takes the keyboard
    <div key={date} role="gridcell" aria-colindex={week + 2} class="yd-cell" style={{ gridColumn: week + 2 }}>
      {date <= end ? <button type="button" class="yd" data-day={date} data-shade={shadeOf(days.get(date)?.total ?? 0, bounds)} data-today={date === today || undefined} tabIndex={date === stop ? 0 : -1} aria-label={words(date, true)} title={words(date)} /> : <span class="yd" data-later />}
    </div>
  ));
  return (
    <section class="ins-part" aria-labelledby="ins-year">
      <div class="yd-head">
        <h2 id="ins-year" class="mini-home-label" aria-live="polite">{`Day by day in ${shown}`}</h2>
        {years.length > 1 && <><IconButton icon="left" label="Earlier year" disabled={earlier === undefined} onClick={() => earlier !== undefined && setYear(earlier)} /><IconButton icon="right" label="Later year" disabled={later === undefined} onClick={() => later !== undefined && setYear(later)} /></>}
      </div>
      {error ? <p class="ins-note" role="alert">{error} <LinkButton size="inline" onClick={again}>Try again</LinkButton></p> : !data ? <Skeleton height={120} radius={8} /> : (
        <div class="mini-home-card yd-card">
          <div ref={scroller} class="yd-scroll" style={{ "--yd-weeks": grid.weeks }}>
            <div class="yd-months" aria-hidden="true">{MONTHS.map((_, i) => { const d = grid.days.find((x) => x.date === `${shown}-${String(i + 1).padStart(2, "0")}-01`); return <span key={i} style={{ gridColumn: `${(d?.week ?? 0) + (d?.row ? 3 : 2)} / span 4` }}>{SHORT_MONTHS[i]}</span>; })}</div>
            {/* biome-ignore lint/a11y/useSemanticElements: the days are placed by week in a CSS grid */}
            <div role="grid" tabIndex={-1} aria-label={`What was spent on each day of ${shown}`} aria-colcount={grid.weeks + 1} onKeyDown={onKeyDown} onFocusIn={(e) => { const d = dayAt(e); if (d) setAt(d); }} onClick={(e) => { const d = dayAt(e); if (d) show(d); }}>
              {ROWS.map((row) => {
                const name = WEEKDAYS[(first + row) % 7] ?? "";
                return (
                  // biome-ignore lint/a11y/useSemanticElements: see the grid
                  // biome-ignore lint/a11y/useFocusableInteractive: the days in it take the keyboard
                  <div key={row} role="row" class="yd-row">
                    {/* biome-ignore lint/a11y/useSemanticElements: see the grid */}
                    {/* biome-ignore lint/a11y/useFocusableInteractive: a name only */}
                    <span role="rowheader" aria-colindex={1} class="yd-weekday"><span aria-hidden="true">{row % 2 ? "" : name.slice(0, 3)}</span><span class="sr-only">{name}</span></span>
                    {cells(row)}
                  </div>
                );
              })}
            </div>
          </div>
          <p class="yd-said num" aria-hidden="true">{words(stop)}</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="yd-legend" aria-label="What the shades mean">
            {legend.map((l, i) => <li key={l}><span class="yd" data-shade={i + 1} aria-hidden="true" />{l}</li>)}
          </ul>
          {top && days.size > 1 && <p class="ins-note"><LinkButton tone="muted" onClick={() => show(top.date)}>{`The most in one day: ${money.say(top.total)}, ${dayInWords(top.date, today)}`}</LinkButton></p>}
        </div>
      )}
    </section>
  );
}
