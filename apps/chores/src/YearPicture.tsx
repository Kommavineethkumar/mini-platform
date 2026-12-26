// When things were done over a year, as a picture: the days of one chore on its page, and the twelve months that a page and "The year"
// (YearDialog.tsx) both draw. A day that was done is a filled square and any other a dot, and a month has its number on it, so nothing
// is told by its colour alone. Nothing here moves.
import { fullDate, MONTHS } from "./days";
import { depth, type GridWeek, type LastYear, type MonthCell } from "./year";

export const shortMonth = (m: number): string => (MONTHS[m - 1] ?? "").slice(0, 3);

export const Months = ({ cells, named }: { cells: readonly MonthCell[]; /** With each month's name under it. */ named?: boolean }) => (
  <span class="ch-months">{cells.map((c) => (
    <span key={c.month} class="ch-month">
      <span class="ch-month-box num" data-depth={c.times ? depth(c.times) : undefined} data-ahead={c.ahead ? "" : undefined}>{c.times || null}</span>
      {named && <span class="ch-month-name">{shortMonth(c.month)}</span>}
    </span>
  ))}</span>
);

const Days = ({ weeks }: { weeks: readonly GridWeek[] }) => (
  <span class="ch-weeks">{weeks.map((w) => (
    <span key={w.from} class="ch-week">
      <span class="ch-week-name">{w.month ? shortMonth(w.month) : ""}</span>
      {w.days.map((d) => <i key={d.day} data-done={d.done ? "" : undefined} data-out={d.out ? "" : undefined} data-today={d.today ? "" : undefined} title={d.done ? fullDate(d.day) : undefined} />)}
    </span>
  ))}</span>
);

export const YearPicture = ({ year }: { year: LastYear }) => (
  <section class="ch-year">
    <h3 class="ch-group mini-home-label">The last 12 months</h3>
    <p class="ch-year-line">{year.line}</p>
    <div role="img" aria-label={`When it was done: ${year.said}`}>{year.weeks ? <Days weeks={year.weeks} /> : <Months cells={year.months ?? []} named />}</div>
  </section>
);
