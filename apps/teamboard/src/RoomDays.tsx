// The days beside each name in Who has room: a line of days on top, a strip for each person, and one day opened in words.
// It is one Tab stop: the arrows go from day to day and from person to person. All of it is plain ink, as these rows are about
// people: a taller fill is more of a day taken, and the number beside it says how much.
import type { ComponentChildren } from "preact";
import { gridStep } from "@mini/kit";
import type { Task } from "./core";
import { LabCard } from "./LabCard";
import { dayLabel } from "./plan";
import { busyTimes, cellOf, cellWords, coverWords, dayName, awayWords, shortLength } from "./roomAhead";
import type { Ahead, RoomDay } from "./roomAhead";
import { lengthWords } from "./todayPicks";

/** A day this full of shared time fills its cell. */
const FULL = 8 * 60;
const monthStart = (day: string) => day.endsWith("-01");

export function RoomHead({ days }: { days: readonly RoomDay[] }) {
  return (
    <div class="whr-head" aria-hidden="true">
      <div class="whr-strip" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((d, i) => <span key={d.day} class="whr-dh" data-today={d.today ? "" : undefined} data-week={d.week ? "" : undefined}>
          <span>{dayLabel(d.day, { weekday: "short" })}</span>
          <b>{i === 0 || monthStart(d.day) ? dayLabel(d.day, { month: "short", day: "numeric" }) : Number(d.day.slice(8))}</b>
        </span>)}
      </div>
    </div>
  );
}

export function RoomStrip({ name, id, open, days, ahead, shown, stop, panel, onDay, onStop }: {
  name: string; /** Null for a row that is no person of this board. */ id: string | null; open: readonly Task[]; days: readonly RoomDay[]; ahead: Ahead | null;
  shown: string | null; /** The day of this row that Tab comes to. */ stop: string | null; panel: string; onDay: (day: string) => void; onStop: (day: string) => void;
}) {
  const cells = days.map((d) => ({ ...d, cell: cellOf(d.day, open, id, ahead) }));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid of days with a name of its own, as the board's other groups of buttons
    <div class="whr-strip" role="group" aria-label={`${name}, day by day`} style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      {cells.map(({ day, week, cell }, i) => {
        const before = !!cell.away && cells[i - 1]?.cell.away === cell.away, after = !!cell.away && cells[i + 1]?.cell.away === cell.away;
        return (
          <button key={day} type="button" class="whr-day" data-cell tabIndex={stop === day ? 0 : -1} data-week={week ? "" : undefined} data-away={cell.away ? "" : undefined} data-before={before ? "" : undefined} data-after={after ? "" : undefined}
            aria-label={`${name}, ${dayName(day, days[0]?.day ?? "")}: ${cellWords(cell, !!ahead)}`} aria-expanded={shown === day} aria-controls={shown === day ? panel : undefined}
            onFocus={() => onStop(day)} onClick={() => onDay(day)}>
            {cell.minutes > 0 && !cell.away && <i class="whr-taken" style={{ height: `${Math.min(100, (cell.minutes / FULL) * 100)}%` }} />}
            {cell.away ? !before && <span class="whr-off">Away</span> : cell.minutes > 0 && <span>{shortLength(cell.minutes)}</span>}
            {cell.due.length > 0 && <b>{cell.due.length} due</b>}
          </button>
        );
      })}
    </div>
  );
}

/** Up, Down, Left, Right, Home and End over every strip in the list. */
export function moveDays(e: KeyboardEvent, columns: number): void {
  if (e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  const box = e.currentTarget as HTMLElement, cells = [...box.querySelectorAll<HTMLElement>("[data-cell]")], at = cells.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  const to = gridStep(e.key, at, cells.length, { columns, ctrl: e.ctrlKey, wrap: false, rtl: getComputedStyle(box).direction === "rtl" });
  if (to === null) return;
  e.preventDefault();
  cells[to]?.focus();
}

/** One day of one person: when they are busy, without what it is about, and the tasks due. */
export function RoomDayOpen({ panel, name, id, day, today, open, ahead, columnNames, handTo, onOpen }: {
  panel: string; name: string; id: string | null; day: string; today: string; open: readonly Task[]; ahead: Ahead | null; columnNames: ReadonlyMap<string, string>; handTo: (t: Task) => ComponentChildren; onOpen: (t: Task) => void;
}) {
  const c = cellOf(day, open, id, ahead);
  return (
    <section id={panel} class="whr-open" aria-label={`${name}, ${dayName(day, today)}`}>
      <p class="whr-open-t">{dayName(day, today)}</p>
      {c.away && <p>{[awayWords(c.away, today), coverWords(c.away)].filter(Boolean).join(". ")}.</p>}
      {c.spans.length > 0 && <p>Busy {lengthWords(c.minutes)}: {busyTimes(c.spans)}.</p>}
      {!c.away && c.spans.length === 0 && id !== null && <p class="muted">{c.unknown ? "Schedule has too many events to say more this far ahead." : ahead ? "No meetings or busy time shared for this day." : "Schedule has nothing to say here."}</p>}
      {c.due.length === 0 ? <p class="muted">No task due.</p>
        : <ul class="whr-tasks" aria-label={`Due ${dayName(day, today)}`}>{c.due.map((t) => <li key={t.id} class="whr-free"><LabCard plain task={t} columnName={columnNames.get(t.column) ?? ""} today={today} onOpen={onOpen} />{handTo(t)}</li>)}</ul>}
    </section>
  );
}
