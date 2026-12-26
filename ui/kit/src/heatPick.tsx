// HeatGrid whose days can be pressed (components.tsx, `onPick`). One Tab stop: Up and Down go a day, Left and Right a week, Home
// and End to the first and the last day in sight; Enter or Space picks. The oldest weeks, which the grid leaves out where it is
// narrow, are out of the keyboard's way too.
import { useEffect, useRef, useState } from "preact/hooks";
import "./heatPick.css";

export function HeatPick({ days, titles, cell, gap, label, picked, onPick, fill }: { days: number[]; titles?: readonly string[]; cell: number; gap: number; label: string; picked?: number; onPick: (i: number) => void; fill: (v: number) => string }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = days.length - 1;
  // Where the arrow keys went, until another day is picked.
  const [moved, setMoved] = useState<number | undefined>();
  useEffect(() => setMoved(undefined), [picked]);
  const stop = Math.min(moved ?? picked ?? last, last);
  const cols: number[] = [];
  for (let i = 0; i < days.length; i += 7) cols.unshift(i);
  const button = (i: number) => ref.current?.querySelector<HTMLElement>(`[data-day="${i}"]`);
  const inSight = (el: HTMLElement) => !!ref.current && el.offsetTop - ref.current.offsetTop <= ref.current.clientHeight;
  const keys = (e: KeyboardEvent) => {
    const by = ({ ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 } as Record<string, number>)[e.key];
    let to: number | undefined;
    if (by) to = stop + by;
    else if (e.key === "End") to = last;
    else if (e.key === "Home") to = days.findIndex((_, i) => { const el = button(i); return !!el && inSight(el); });
    if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const el = button(to);
    if (!el || !inSight(el)) return;
    setMoved(to);
    el.focus();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a form's frame round a picture of days
    <div ref={ref} class="mini-heat" role="group" aria-label={label} onKeyDown={keys} style={{ gap, height: 7 * cell + 6 * gap }}>
      {cols.map((from) => (
        <div key={from} class="mini-heat-week" style={{ gap }}>
          {days.slice(from, from + 7).map((v, n) => {
            const i = from + n, title = titles?.[i];
            return title
              ? <button key={i} type="button" data-day={i} class="mini-heat-day" aria-label={title} title={title} aria-pressed={picked === i} tabIndex={i === stop ? 0 : -1} style={{ width: cell, height: cell, background: fill(v) }} onClick={() => { setMoved(i); onPick(i); }} />
              : <span key={i} style={{ width: cell, height: cell }} />;
          })}
        </div>
      ))}
    </div>
  );
}
