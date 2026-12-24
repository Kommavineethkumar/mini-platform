// Due dates ahead (Labs): the strip above the board, one press per day, and what is chosen on it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Task } from "./core";
import { AHEAD_DAYS, aheadOf, applyDue, dayLabel, dayNumber, dayTop, onStrip, pastLabel, standsOut, untilTomorrow } from "./dueAhead";
import type { Ahead, DueOn } from "./dueAhead";

export interface DueState {
  /** Counted among the tasks that pass every other filter. Null while the switch is off. */
  ahead: Ahead | null;
  /** The day (or "past") that is shown alone, else null. */
  only: DueOn | null;
  toggle: (on: DueOn) => void;
  clear: () => void;
}

/** Draws the board again when the day changes under it, so "today" is today while the board stays open. */
export function useDayTurn(on: boolean): void {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setTimeout(() => setTurn((n) => n + 1), untilTomorrow(new Date()) + 50);
    // A device that slept through midnight fires its timers late: look again when the board is shown.
    const off = mini.on("visibility", (visible) => { if (visible) setTurn((n) => n + 1); });
    return () => { window.clearTimeout(t); off(); };
  }, [on, turn]);
}

export function useDueAhead({ on, tasks, today, doneColumn }: { on: boolean; tasks: Task[]; today: string; doneColumn: string | undefined }): DueState & { shown: Task[] } {
  const [picked, setPicked] = useState<DueOn | null>(null);
  useEffect(() => { if (!on) setPicked(null); }, [on]);
  const ahead = useMemo(() => (on ? aheadOf(tasks, today, doneColumn) : null), [on, tasks, today, doneColumn]);
  const only = ahead && picked && onStrip(picked, ahead) ? picked : null;
  useEffect(() => { if (picked && !only) setPicked(null); }, [picked, only]);
  const shown = useMemo(() => applyDue(tasks, only, today, doneColumn), [tasks, only, today, doneColumn]);
  return {
    ahead, only, shown,
    toggle: (next) => setPicked((cur) => (cur === next ? null : next)),
    clear: () => setPicked(null),
  };
}

export function DueStrip({ due, part, quiet = false }: { due: DueState; /** Other filters are on, so this counts a part of the board. */ part: boolean; /** Another line above the board has something to say: only the days show. */ quiet?: boolean }) {
  const { ahead, only } = due;
  const days = useRef<HTMLOListElement>(null);
  const shown = !!ahead && (ahead.total > 0 || !!only);
  // Where days are hidden past an edge, that edge fades, as the board's columns do.
  const cue = () => {
    const el = days.current;
    el?.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el?.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  useEffect(() => {
    cue();
    if (!days.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(cue);
    ro.observe(days.current);
    return () => ro.disconnect();
  }, [shown]);
  if (!ahead || (!ahead.total && !only)) return null;
  const words = quiet ? "" : standsOut(ahead, part);
  return (
    <section class="due-strip" aria-label="Due dates ahead">
      <ol ref={days} class="due-days" onScroll={cue} aria-label={`Open tasks by due date, the next ${AHEAD_DAYS} days`}>
        {(ahead.past > 0 || only === "past") && (
          <li class="due-li"><button type="button" class="due-day due-past" aria-pressed={only === "past"} aria-label={pastLabel(ahead.past)} onClick={() => due.toggle("past")}>
            <span class="due-top">Past date</span><b class="due-n num">{ahead.past}</b>
          </button></li>
        )}
        {ahead.days.map((d) => {
          const label = dayLabel(d);
          const inside = <><span class="due-top" aria-hidden="true">{dayTop(d)} <span class="num">{dayNumber(d)}</span></span></>;
          return (
            <li key={d.day} class="due-li" data-weekend={d.weekend ? "" : undefined} data-week={d.week ? "" : undefined} aria-current={d.today ? "date" : undefined}>
              {d.count > 0 || only === d.day
                ? <button type="button" class="due-day" aria-pressed={only === d.day} aria-label={label} title={only === d.day ? "Show every day again" : label} onClick={() => due.toggle(d.day)}>{inside}<b class="due-n num" aria-hidden="true">{d.count}</b></button>
                : <span class="due-day" title={label}><span class="tb-sr">{label}</span>{inside}<span class="due-n due-none" aria-hidden="true">·</span></span>}
            </li>
          );
        })}
      </ol>
      {words && <p class="due-words">{words}</p>}
    </section>
  );
}
