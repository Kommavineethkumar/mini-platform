// The year ahead: twelve small months with every countdown on its day, in its colour. A day opens what is on it, and an empty one to
// come starts a countdown there. One stop for Tab; the arrow keys go from day to day and week to week.
import { homeWeek } from "@mini/types/region";
import { MenuItem, Popover } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { lastDay, monthsFrom, onDays, type OnDay } from "./calendar";
import { TONES, type Row } from "./core";
import { addDays, addMonths, dateText, WEEKDAYS } from "./days";

const MENU = 260;
const hueOf = (r: Row): number | undefined => TONES.find((t) => t.id === r.tone)?.hue;
const nameOf = (x: OnDay): string => (x.step ? `${x.step.text} (${x.row.name})` : x.row.name);

export function YearView({ rows, today, onOpen, onAdd }: { rows: readonly Row[]; today: string; onOpen: (row: Row) => void; onAdd: (day: string) => void }) {
  const first = homeWeek().first % 7, from = `${today.slice(0, 8)}01`, to = lastDay(today), box = useRef<HTMLDivElement>(null);
  const on = useMemo(() => onDays(rows, from, to), [rows, from, to]), months = useMemo(() => monthsFrom(today, first, on), [today, first, on]);
  const [stop, setStop] = useState(today), at = stop >= from && stop <= to ? stop : today, [menu, setMenu] = useState<{ x: number; y: number; day: string } | null>(null);
  const press = (day: string, e: MouseEvent) => {
    const all = on.get(day) ?? [], [only] = all;
    if (only && all.length === 1) onOpen(only.row);
    else if (only) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, Math.min(r.left, innerWidth - MENU - 8)), y: r.bottom + 4, day }); }
    else if (day >= today) onAdd(day);
  };
  const key = (e: KeyboardEvent) => {
    const day = (e.target as HTMLElement).dataset.day;
    if (!day || e.altKey || e.ctrlKey || e.metaKey) return;
    const ways: Record<string, () => string> = { ArrowRight: () => addDays(day, 1), ArrowLeft: () => addDays(day, -1), ArrowDown: () => addDays(day, 7), ArrowUp: () => addDays(day, -7), PageDown: () => addMonths(day, 1), PageUp: () => addMonths(day, -1), Home: () => from, End: () => to }, go = ways[e.key]?.();
    if (!go) return;
    // Also at the ends, so that the page under the calendar does not move.
    e.preventDefault(); e.stopPropagation();
    if (go < from || go > to) return;
    setStop(go);
    box.current?.querySelector<HTMLElement>(`[data-day="${go}"]`)?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the days inside
    <div ref={box} class="cd-year" onKeyDown={key}>
      {months.map((m) => (
        <section key={m.key} class="cd-month mini-home-card" aria-labelledby={`cd-m-${m.key}`}>
          <h2 id={`cd-m-${m.key}`} class="cd-month-name">{m.name}{m.count > 0 && <><span class="sr-only">, </span><span class="cd-month-count num">{m.count}<span class="sr-only">{m.count === 1 ? " countdown" : " countdowns"}</span></span></>}</h2>
          <div class="cd-days">
            {WEEKDAYS.map((_, i) => <span key={i} class="cd-weekday" aria-hidden="true">{WEEKDAYS[(first + i) % 7]?.slice(0, 1)}</span>)}
            {m.days.map((day, i) => {
              const all = on.get(day) ?? [], main = all.find((x) => !x.step), names = all.map(nameOf).join(", ");
              return (
                <button key={day} type="button" class="cd-day num" data-day={day} style={i ? undefined : { gridColumnStart: m.before + 1 }} data-peer-hue={(main ?? all[0]) && hueOf((main ?? all[0] as OnDay).row)} data-on={main ? "" : undefined} data-step={!main && all.length ? "" : undefined} data-many={all.length > 1 ? "" : undefined} data-past={day < today ? "" : undefined}
                  aria-current={day === today ? "date" : undefined} aria-haspopup={all.length > 1 ? "menu" : all.length ? undefined : "dialog"} aria-disabled={!all.length && day < today ? "true" : undefined} aria-label={`${dateText(day, today)}${names ? `: ${names}` : ""}`} title={names || undefined}
                  tabIndex={day === at ? 0 : -1} onFocus={() => setStop(day)} onClick={(e) => press(day, e)}>{i + 1}</button>
              );
            })}
          </div>
        </section>
      ))}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={dateText(menu.day, today)} onClose={() => setMenu(null)}>
        {(on.get(menu.day) ?? []).map((x) => <MenuItem key={`${x.row.id} ${x.step?.id ?? ""}`} icon={x.step ? "check" : "cal"} onClick={() => { setMenu(null); onOpen(x.row); }}>{nameOf(x)}</MenuItem>)}
      </Popover>}
    </div>
  );
}
