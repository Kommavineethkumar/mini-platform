// A few days as a small picture in a widget (`WidgetData.days`, `items[].days`, CONTRACT § 3.7 "A strip of days"): marks for done or
// not, or a bar a day. It says how it is going beside how it is now. Every state has its own shape and today has its own mark, so
// nothing is told by its color alone; the app's one sentence is what a screen reader says, and stands under the picture where there is room.
// Each day says itself ("Tuesday: 45 min") in the kit's tooltip, to the pointer and to the keyboard. For the keyboard the picture is one
// stop, today first, and the arrows go from day to day; on a row that is a button it is no stop of its own, and Left and Right do it there.
import { useEffect, useRef, useState } from "preact/hooks";
import { Portal } from "./components";
import { useTooltip } from "./tooltip";

export type WgDayMark = "done" | "partly" | "missed" | "off" | "today";
/** `WidgetDays` of `@mini/types`, structurally. */
export interface WgDays { text: string; from: string; marks?: WgDayMark[]; bars?: number[]; today?: number; /** Each bar's value as the app writes it ("45 min"); "" where there is nothing to say yet. */ values?: string[] }

const MARKS = 14, BARS = 31;
/** With more days than this their letters would only be a pattern. */
const LETTERS = 7;

/** A bar this many times the next one down would leave a month of others too low to compare, so it is cut. */
const FAR = 2.5, OUTLIERS = 2;

/** What a full-height bar stands for: the tallest one. In a long strip, a little over the next where one or two (the rent) stand far above the rest. */
export function barTop(heights: readonly number[]): number {
  const down = heights.filter((n) => n > 0).sort((a, b) => b - a), most = down[0] ?? 0;
  if (heights.length <= LETTERS) return most;
  for (let i = OUTLIERS; i > 0; i--) {
    const last = down[i - 1], next = down[i];
    // Two bars at least are left to compare.
    if (last !== undefined && next !== undefined && down.length > i + 1 && last > FAR * next) return next * 1.2;
  }
  return most;
}

/** One of the days: how tall its bar is (0 to 1; `cut`: it is more than there is room for), or what its mark says. */
export interface DayCell { mark?: WgDayMark; share?: number; cut?: boolean; today: boolean; letter: string }

/** The days to draw, or none when there are fewer than two or nothing in them. Data from an app, so nothing in it is taken on trust. */
export function dayCells(d: WgDays | undefined): DayCell[] {
  const marks = Array.isArray(d?.marks) ? d.marks.slice(0, MARKS) : undefined, bars = Array.isArray(d?.bars) ? d.bars.slice(0, BARS) : undefined;
  const count = (marks ?? bars)?.length ?? 0;
  if (!d || typeof d.text !== "string" || count < 2) return [];
  const heights = (bars ?? []).map((n) => (Number.isFinite(n) ? Math.max(0, n) : 0)), most = barTop(heights);
  if (!marks && !most) return [];
  const today = d.today ?? count - 1;
  // Counted in UTC, where every day has 24 hours: a clock change moves no letter to its neighbour.
  const [y = 0, m = 1, day = 1] = String(d.from).split("-").map(Number);
  const letter = (i: number): string => { const at = new Date(Date.UTC(y, m - 1, day + i)); return Number.isNaN(at.getTime()) ? "" : at.toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" }); };
  return Array.from({ length: count }, (_, i) => ({ ...(marks ? { mark: marks[i] } : { share: Math.min(1, (heights[i] ?? 0) / most), ...((heights[i] ?? 0) > most ? { cut: true } : {}) }), today: i === today, letter: count > LETTERS ? "" : letter(i) }));
}

const MARK_SAYS: Record<WgDayMark, string> = { done: "done", partly: "partly done", missed: "not done", off: "nothing due", today: "still open" };
const DAY_MS = 86_400_000;

/** What one day says for itself: "25 min", "done", "" where there is nothing to say yet. */
export function dayValue(d: WgDays, cells: readonly DayCell[], i: number): string {
  const mark = cells[i]?.mark, own = Array.isArray(d.values) && d.values.length === cells.length ? d.values[i] : undefined, n = d.bars?.[i];
  return mark ? MARK_SAYS[mark] : typeof own === "string" ? own.trim().slice(0, 40) : typeof n === "number" && Number.isFinite(n) ? n.toLocaleString() : "";
}

/** One day in words: "Today: 25 min", "Tuesday: done", or "Dec 3: €12.50" where the weekday alone could be another week's. */
export function daySays(d: WgDays, cells: readonly DayCell[], i: number): string {
  const cell = cells[i];
  if (!cell) return "";
  const [y = 0, m = 1, day = 1] = String(d.from).split("-").map(Number), at = new Date(Date.UTC(y, m - 1, day) + i * DAY_MS);
  const now = cells.findIndex((c) => c.today), near = Math.abs(i - now) < LETTERS;
  const name = Number.isNaN(at.getTime()) ? `Day ${i + 1}` : at.toLocaleDateString(undefined, near && cells.length <= 2 * LETTERS ? { weekday: "long", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" });
  const value = dayValue(d, cells, i);
  return `${cell.today ? "Today" : name}${value ? `: ${value}` : ""}`;
}

interface StripLook {
  letters?: boolean;
  /** The sentence stands beside it already, so the picture is not said again. */
  quiet?: boolean;
  /** A stop for the keyboard: the widget's own strip, where the widget is in use. A row's is not, nor one in a preview. */
  stop?: boolean;
}
/** Only the picture, said as its sentence. */
export function DayStrip({ days, ...look }: { days?: WgDays } & StripLook) {
  const cells = dayCells(days);
  return days && cells.length ? <Strip days={days} cells={cells} {...look} /> : null;
}

function Strip({ days, cells, letters, quiet, stop }: { days: WgDays; cells: DayCell[] } & StripLook) {
  const now = Math.max(0, cells.findIndex((c) => c.today)), last = cells.length - 1;
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState(now);
  /** What the arrows came to, for who cannot see the tooltip. Null while the keyboard is not here: a live region has to be there first. */
  const [said, setSaid] = useState<string | null>(null);
  const { anchor, tip } = useTooltip({ label: daySays(days, cells, Math.min(at, last)), always: true, above: true });
  const named = letters && cells.every((c) => c.letter), kind = cells[0]?.mark ? "marks" : "bars";

  const cellAt = (i: number): HTMLElement | null => (ref.current?.children[i] as HTMLElement | undefined) ?? null;
  /** The gaps belong to the nearest day: a mark is 7 px. */
  const nearest = (x: number): number => {
    const mid = cells.map((_, i) => { const r = cellAt(i)?.getBoundingClientRect(); return r ? Math.abs(x - r.left - r.width / 2) : Number.POSITIVE_INFINITY; });
    return mid.indexOf(Math.min(...mid));
  };
  const over = useRef(-1);
  const point = (e: PointerEvent) => {
    const i = nearest(e.clientX), el = cellAt(i);
    if (i === over.current || !el) return;
    over.current = i;
    anchor.onPointerLeave();
    setAt(i);
    anchor.onPointerEnter({ currentTarget: el, pointerType: e.pointerType } as unknown as PointerEvent);
  };
  const leave = () => { over.current = -1; anchor.onPointerLeave(); };
  /** `on` is what has the focus; the tooltip stands at the day. */
  const go = (i: number, on: Element) => {
    anchor.onBlur();
    setAt(i);
    anchor.onFocus({ currentTarget: on } as unknown as FocusEvent);
    anchor.ref(cellAt(i));
  };
  const step = (e: KeyboardEvent, on: Element) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const to = e.key === "ArrowLeft" ? at - 1 : e.key === "ArrowRight" ? at + 1 : !stop ? null : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    const i = Math.max(0, Math.min(last, to));
    go(i, on);
    setSaid(daySays(days, cells, i));
  };
  const rest = () => { anchor.onBlur(); setAt(now); setSaid(null); };

  const live = useRef({ step, rest });
  live.current = { step, rest };
  const arrive = () => setSaid("");
  // In a row that is a button, that is the stop.
  useEffect(() => {
    const host = stop ? null : ref.current?.parentElement?.closest("button, a[href]");
    if (!host) return;
    const key = (e: Event) => { if (e.target === host) live.current.step(e as KeyboardEvent, host); }, blur = () => live.current.rest();
    host.addEventListener("focus", arrive);
    host.addEventListener("keydown", key);
    host.addEventListener("blur", blur);
    return () => { host.removeEventListener("focus", arrive); host.removeEventListener("keydown", key); host.removeEventListener("blur", blur); };
  }, [stop]);
  // The strip is drawn again for another day or another widget: it starts at today.
  useEffect(() => { setAt(now); }, [days.from, cells.length, now]);

  const keys = !stop ? {} : { tabIndex: 0, onFocus: (e: FocusEvent) => { arrive(); go(at, e.currentTarget as Element); }, onBlur: rest, onKeyDown: (e: KeyboardEvent) => step(e, e.currentTarget as Element) };
  return (
    <>
      <span ref={ref} class="wv-days" data-of={kind} data-many={cells.length > MARKS ? "" : undefined} {...(quiet && !stop ? { "aria-hidden": true } : { role: "img", "aria-label": quiet ? "Day by day" : days.text })} {...keys}
        title={anchor.title} onPointerMove={point} onPointerLeave={leave}>
        {cells.map((c, i) => (
          <span key={i} class="wv-day1" data-today={c.today ? "" : undefined}>
            {c.mark ? <i class="wv-dot" data-is={c.mark} /> : <span class="wv-bar">{!!c.share && <i data-cut={c.cut ? "" : undefined} style={{ height: `${Math.max(8, Math.round(c.share * 100))}%` }} />}</span>}
            {named ? <span class="wv-day-l">{c.letter}</span> : kind === "bars" && <i class="wv-day-now" />}
          </span>
        ))}
      </span>
      {tip}
      {said !== null && <Portal><span class="sr-only" role="status">{said}</span></Portal>}
    </>
  );
}

/** The picture with its sentence under it. */
export function DaysLine({ days, stop }: { days?: WgDays; stop?: boolean }) {
  if (!dayCells(days).length) return null;
  return <div class="wv-days-line"><DayStrip days={days} letters quiet stop={stop} /><span class="wv-days-t">{days?.text}</span></div>;
}
