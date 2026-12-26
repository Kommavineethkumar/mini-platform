// The days of a trip in one row, over its plan: which are full, which are free, where each night is spent, and a way to every day.
// A plan item that is dragged can be let go on a day here, so a day far down the page is as near as the next one.
import { Icon } from "@mini/kit";
import { useScrollEdges } from "@mini/kit/src/scrollEdge";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { plural } from "./core";
import { dayName, daysBetween } from "./days";
import type { Nights } from "./nights";
import { TypeIcon } from "./parts";
import type { Day } from "./plan";

/** As many marks as are drawn for what is on a day: more than that is "full". */
const MARKS = 4;
const RIDES: readonly unknown[] = ["flight", "train", "bus"];
/** "2 nights at Hotel Giotto", "1 night without a place to stay". */
export const nightsText = (n: Nights): string => `${plural(n.nights, "night")} ${n.kind === "none" ? "without a place to stay" : n.kind === "way" ? `on the way: ${n.title}` : `at ${n.title}`}${n.open ? ", not booked yet" : ""}`;

export function DayStrip({ days, nights, today, over, onDay, onNights }: { days: readonly Day[]; nights: readonly Nights[]; today: string; /** The day under what is being dragged. */ over: string | null; onDay: (day: string) => void; /** Left out for nights that can only be looked at. */ onNights: (n: Nights) => (() => void) | undefined }) {
  const box = useRef<HTMLDivElement>(null), first = days[0]?.day ?? "", last = days.at(-1)?.day ?? "";
  useScrollEdges(box, days.length, "x");
  /** The one stop for Tab in the row; the arrow keys go from day to day. */
  const [stop, setStop] = useState(() => days.find((d) => d.today)?.day ?? first), at = days.some((d) => d.day === stop) ? stop : first;
  // A trip that is on starts at today, with yesterday still in sight.
  useLayoutEffect(() => {
    const el = box.current, chip = el?.querySelector<HTMLElement>("[aria-current=date]");
    if (el && chip) el.scrollLeft = chip.offsetLeft - chip.offsetWidth;
  }, [today, first]);
  // The row goes along with what is dragged, so that a day out of sight can be reached.
  useEffect(() => {
    const el = box.current, chip = over ? el?.querySelector<HTMLElement>(`[data-chip="${over}"]`) : null;
    if (!el || !chip) return;
    // Only this row moves, never the page under the pointer.
    const start = chip.offsetLeft - chip.offsetWidth, end = chip.offsetLeft + chip.offsetWidth * 2 - el.clientWidth;
    if (el.scrollLeft > start) el.scrollLeft = start; else if (el.scrollLeft < end) el.scrollLeft = end;
  }, [over]);
  const onKey = (e: KeyboardEvent) => {
    const i = days.findIndex((d) => d.day === (e.target as HTMLElement).dataset.chip), to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: days.length - 1 }[e.key];
    if (i < 0 || to === undefined || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const next = days[Math.max(0, Math.min(days.length - 1, to))];
    if (next) { setStop(next.day); box.current?.querySelector<HTMLElement>(`[data-chip="${next.day}"]`)?.focus(); }
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form
    <div class="tr-strip" role="group" aria-label="Days of the trip" onKeyDown={onKey}>
      <div ref={box} class="tr-strip-scroll">
        <div class="tr-strip-days" style={{ "--n": String(days.length) }}>
          {days.map((d, i) => {
            const [weekday] = d.title.replace(/[,.]/g, "").split(" "), ride = d.entries.find((e) => RIDES.includes(e.type)), many = d.entries.length;
            return (
              <button key={d.day} type="button" class="tr-chip" style={{ gridArea: `1 / ${i * 2 + 1} / auto / span 2` }} data-chip={d.day} data-drop={d.day} data-over={over === d.day ? "" : undefined} data-past={d.past ? "" : undefined} aria-current={d.today ? "date" : undefined} tabIndex={d.day === at ? 0 : -1}
                aria-label={`${dayName(d.day)}, day ${d.number}${d.today ? ", today" : ""}, ${many ? plural(many, "thing") : "nothing planned"}`} onFocus={() => setStop(d.day)} onClick={() => onDay(d.day)}>
                <span class="tr-chip-week">{weekday}</span>
                <span class="tr-chip-date num">{Number(d.day.slice(8))}</span>
                <span class="tr-chip-marks" aria-hidden="true">{ride ? <TypeIcon type={ride.type} size={12} /> : d.entries.slice(0, MARKS).map((e) => <i key={`${e.id} ${e.what}`} data-kind={e.kind} />)}</span>
              </button>
            );
          })}
          {nights.map((n) => {
            // From the middle of the day they come to the middle of the day they leave.
            const press = onNights(n), start = daysBetween(first, n.from) * 2 + 2, style = { gridArea: `2 / ${start} / auto / span ${Math.min(n.nights, daysBetween(n.from, last)) * 2}` };
            const inside = <>{n.nights > 1 && (n.kind === "way" ? <Icon name="moon" size={12} /> : <TypeIcon type="stay" size={12} />)}<span>{n.kind !== "none" ? n.title : n.nights > 1 ? "No stay yet" : "No stay"}</span></>;
            const what = { class: "tr-night", "data-kind": n.kind, "data-open": n.open ? "" : undefined, "data-short": n.nights === 1 ? "" : undefined, style, title: nightsText(n) };
            return press ? <button key={n.from} type="button" {...what} aria-label={n.kind === "none" ? `Add a place to stay: ${nightsText(n)}, from ${dayName(n.from)}` : `${nightsText(n)}, from ${dayName(n.from)}`} onClick={press}>{inside}</button> : <span key={n.from} {...what}>{inside}</span>;
          })}
        </div>
      </div>
    </div>
  );
}
