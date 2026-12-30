// The small marks of past days, and the menu one opens to correct a day. Each state has its own shape, and its words in the name.
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { type DayView, dayWords, type HabitView, num, stepWords } from "./core";
import { longDate, localDay, parseDate } from "./days";
import { usePop } from "./motion";

/** Sets a day right: done, skipped or not done, one more or fewer of an amount, or `enter` to type it. */
export type OnDay = (h: HabitView, day: DayView, to: "done" | "skipped" | "notdone" | "more" | "less" | "enter") => void;

function Mark({ day }: { day: Pick<DayView, "state"> }) {
  const mark = useRef<HTMLSpanElement>(null);
  usePop(mark, day.state);
  return <span ref={mark} class="mark" data-state={day.state} aria-hidden="true">{day.state === "done" && <Icon name="check" size={12} stroke={2.4} />}{(day.state === "skipped" || day.state === "paused" || day.state === "dayoff") && <span class="dash" />}</span>;
}

/** The menu of a pressed day. `find` gives the day as it is now, so the menu follows what it changes. */
export function useDayMenu(habit: HabitView, find: (date: string) => DayView | undefined, onDay: OnDay) {
  const [at, setAt] = useState<{ date: string; x: number; y: number } | null>(null);
  const day = at && find(at.date), today = localDay();
  const open = (d: DayView) => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ date: d.date, x: r.left, y: r.bottom + 4 }); };
  const close = () => setAt(null);
  let menu: ComponentChildren = null;
  if (at && day) {
    const n = parseDate(day.date) ?? today, choose = (to: "done" | "skipped" | "notdone") => () => { close(); onDay(habit, day, to); };
    const counts = habit.amount > 1;
    menu = (
      <Popover x={at.x} y={at.y} width={220} label={longDate(n, today)} onClose={close}>
        <div class="menu-head" aria-hidden="true">{longDate(n, today)}</div>
        <MenuItem check={day.state === "done"} onClick={choose("done")}>Done</MenuItem>
        {day.date >= habit.from && <MenuItem check={day.state === "skipped"} onClick={choose("skipped")}>Skipped</MenuItem>}
        <MenuItem check={day.state === "notdone" || day.state === "open" || day.state === "off" || day.state === "dayoff"} onClick={choose("notdone")}>Not done</MenuItem>
        {counts && <>
          <MenuSep />
          <MenuItem icon="plus" sub={`${num(day.amount)} of ${num(habit.amount)}`} onClick={() => onDay(habit, day, "more")}>{stepWords(habit.amount)}</MenuItem>
          {day.amount > 0 && <MenuItem icon="minus" onClick={() => onDay(habit, day, "less")}>{stepWords(habit.amount, true)}</MenuItem>}
          <MenuItem icon="edit" onClick={() => { close(); onDay(habit, day, "enter"); }}>Enter an amount…</MenuItem>
        </>}
      </Popover>
    );
  }
  return { open, menu };
}

/** Left and Right go from day to day; only the newest is a stop for Tab (the kit's rowStops.ts). */
function moveDays(e: KeyboardEvent): void {
  const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
  if (!by || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const days = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".day")], to = days[days.indexOf(e.target as HTMLElement) + by];
  if (to) { e.preventDefault(); to.focus(); }
}

/** The days before today, newest last, so the big tick after them is the seventh. */
export function WeekStrip({ habit, onDay }: { habit: HabitView; onDay: OnDay }) {
  const past = habit.recent.slice(0, -1), today = localDay();
  const { open, menu } = useDayMenu(habit, (date) => past.find((d) => d.date === date), onDay);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; these are buttons that belong together
    <div class="strip" role="group" aria-label={`${habit.name}, the last days`} onKeyDown={moveDays}>
      {past.map((d, i) => { const words = dayWords(d, habit, today); return <button key={d.date} type="button" class="day" data-col={d.date} data-off={i < past.length - 1 ? "" : undefined} aria-label={words} title={words} aria-haspopup="menu" aria-expanded={false} onClick={open(d)}><Mark day={d} /></button>; })}
      {menu}
    </div>
  );
}
