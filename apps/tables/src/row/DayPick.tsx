/** biome-ignore-all lint/a11y/noStaticElementInteractions: the keys are heard for the days in it, which take the focus themselves */
// A month to pick a day from, under a cell with a date. Arrows go from day to day, Page Up and Page Down from month to month.
import { Button, IconButton, Popover } from "@mini/kit";
import { todayOf } from "@mini/tables/ask";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { dateOf, dayName, monthOf, monthsOn, titleOf, weeksOf } from "../views/calendar/months";

const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
export function DayPick({ day, at, from, onPick, onClear, onClose }: { day: number | null; at: { x: number; y: number }; from?: HTMLElement; onPick: (day: number) => void; onClear?: () => void; onClose: () => void }) {
  const today = todayOf(Date.now()) / 86_400_000, [on, setOn] = useState(day ?? today), box = useRef<HTMLDivElement>(null), first = useRef(true);
  const month = monthOf(on), moved = useRef(true);
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const go = () => box.current?.querySelector<HTMLElement>(`[data-day="${on}"]`)?.focus();
    go();
    if (first.current) { first.current = false; requestAnimationFrame(go); }
  }, [on]);
  const to = (d: number) => { moved.current = true; setOn(d); };
  const key = (e: KeyboardEvent) => {
    if (!(e.target as Element).hasAttribute("data-day")) return;
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const next = by !== undefined ? on + by : e.key === "PageUp" ? monthsOn(on, -1) : e.key === "PageDown" ? monthsOn(on, 1) : e.key === "Home" ? on - ((((on + 3) % 7) + 7) % 7) : e.key === "End" ? on + 6 - ((((on + 3) % 7) + 7) % 7) : null;
    if (next === null || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation(); to(next);
  };
  return (
    <Popover x={at.x} y={at.y} width={264} role="dialog" label="Pick a day" from={from} onClose={onClose}>
      <div ref={box} class="daypick" onKeyDown={key}>
        <div class="daypick-h"><b aria-live="polite">{titleOf(on, "month")}</b><span class="grow" /><span data-flip=""><IconButton icon="left" label="Previous month" onClick={() => setOn(monthsOn(on, -1))} /></span><span data-flip=""><IconButton icon="right" label="Next month" onClick={() => setOn(monthsOn(on, 1))} /></span></div>
        <div class="daypick-week" aria-hidden="true">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
        {weeksOf(on, "month").map((w) => <div key={w[0]} class="daypick-week">{w.map((d) => (
          <button key={d} type="button" class="daypick-d" data-day={d} tabIndex={d === on ? 0 : -1} aria-label={dayName(d)} aria-pressed={d === day} aria-current={d === today ? "date" : undefined} data-out={monthOf(d) !== month || undefined} onClick={() => onPick(d)}>{dateOf(d).d}</button>
        ))}</div>)}
        <div class="daypick-f"><Button size="sm" kind="ghost" onClick={() => onPick(today)}>Today</Button><span class="grow" />{onClear && <Button size="sm" kind="ghost" onClick={onClear}>Take the date off</Button>}</div>
      </div>
    </Popover>
  );
}
