// The two charts of the Progress page: a calendar of the days studied, and bars for one number a day. Both are tables with one tab stop:
// the arrows go from day to day, each day says its date and its numbers in words, and the line under the chart shows the day that is
// under the pointer or has the focus. So nothing is told by a colour or a height alone.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

const DAY_MS = 86_400_000;
const WEEK = 7;
export const dayIn = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const say = (day: number, how: Intl.DateTimeFormatOptions) => new Date(day * DAY_MS).toLocaleDateString([], { ...how, timeZone: "UTC" });
/** "Fri, Jan 8" on the screen, "Friday, January 8" where it is read out. */
export const shortDay = (day: number) => say(day, { weekday: "short", month: "short", day: "numeric" });
export const longDay = (day: number) => say(day, { weekday: "long", month: "long", day: "numeric" });
export const dateOnly = (day: number) => say(day, { month: "short", day: "numeric" });

/** The first day of a week where the person lives, 1 for Monday to 7 for Sunday. */
function firstWeekday(): number {
  try {
    const here = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return (here.getWeekInfo?.() ?? here.weekInfo)?.firstDay ?? 1;
  } catch { return 1; }
}
/** How many days after the first of its week a day is. 1 January 1970 was a Thursday. */
const intoWeek = (day: number, first: number) => (((day + 4 - first) % WEEK) + WEEK) % WEEK;

export function useNarrow(): boolean {
  const query = "(max-width: 460px)", [narrow, setNarrow] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(query), on = () => setNarrow(!!m?.matches);
    m?.addEventListener("change", on);
    return () => m?.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** One tab stop over `count` days, which starts on `start`. `steps`: how far each key goes. */
function useDays(count: number, start: number, steps: Record<string, number>) {
  const box = useRef<HTMLTableElement>(null), [stop, setStop] = useState(start), [over, setOver] = useState<number | null>(null), [held, setHeld] = useState(false);
  // Another deck, or a narrower pane, has other days: the stop goes back to where it begins.
  useEffect(() => { setStop(start); setOver(null); }, [count, start]);
  const active = Math.min(stop, count - 1), dayAt = (e: Event) => { const at = (e.target as Element | null)?.closest?.("[data-n]")?.getAttribute("data-n"); return at ? Number(at) : null; };
  return {
    /** The day that the line under the chart is about, if any. */
    shown: over ?? (held ? active : null),
    cell: (n: number) => ({ "data-n": n, tabIndex: n === active ? 0 : -1, "data-on": (over ?? (held ? active : null)) === n || undefined }),
    table: {
      ref: box,
      onPointerOver: (e: PointerEvent) => setOver(dayAt(e)), onPointerLeave: () => setOver(null),
      onFocusIn: (e: FocusEvent) => { const n = dayAt(e); if (n !== null) { setStop(n); setHeld(true); } }, onFocusOut: () => setHeld(false),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const to = e.key === "Home" ? 0 : e.key === "End" ? count - 1 : steps[e.key] === undefined ? null : active + (steps[e.key] ?? 0);
        if (to === null) return;
        e.preventDefault(); // an arrow at the edge does not scroll the page either
        if (to < 0 || to >= count) return;
        setOver(null);
        box.current?.querySelector<HTMLElement>(`[data-n="${to}"]`)?.focus();
      },
    },
  };
}

/** Under a chart: the day the person looks at, else what the chart says as a whole. A screen reader has heard the day already. */
const Line = ({ children, said }: { children: ComponentChildren; said: string | null }) => <p class="chart-line muted" aria-hidden={said !== null || undefined}>{said ?? children}</p>;

/** 1 to 4: how a day compares with the busy ones. The busiest few do not count, so that one long day does not make all others pale. */
export function levels(counts: readonly number[]): (n: number) => number {
  const sorted = counts.filter((n) => n > 0).sort((a, b) => a - b), top = sorted[Math.floor((sorted.length - 1) * 0.9)] ?? 1;
  return (n) => (n <= 0 ? 0 : Math.min(4, Math.ceil((4 * n) / top)));
}

const WEEKS = 26, WEEKS_NARROW = 15;
const UP_AND_DOWN = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -WEEK, ArrowRight: WEEK, PageUp: -4 * WEEK, PageDown: 4 * WEEK };
/** The last months, a column for each week. `since`: before this day a day without answers says nothing, and is drawn so. */
export function Calendar({ today, since, answers, about, children }: { today: number; since: number; answers: ReadonlyMap<number, number>; /** What is said of a day after its date. */ about: (day: number) => string; children: ComponentChildren }) {
  const weeks = useNarrow() ? WEEKS_NARROW : WEEKS, first = firstWeekday(), from = today - intoWeek(today, first) - (weeks - 1) * WEEK, count = today - from + 1;
  const days = useDays(count, count - 1, UP_AND_DOWN), level = levels([...answers].flatMap(([day, n]) => (day >= from ? [n] : [])));
  const words = (day: number) => (day < since && !answers.get(day) ? "not kept yet" : about(day)), columns = Array.from({ length: weeks }, (_, w) => from + w * WEEK);
  const months: { name: string; span: number }[] = [];
  for (const day of columns) { const name = say(day, { month: "short" }), last = months[months.length - 1]; if (last?.name === name) last.span++; else months.push({ name, span: 1 }); }
  return (
    <figure class="chart">
      {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table of days that the arrows go through is a grid */}
      <table class="heat" role="grid" aria-label={`Days studied in the last ${weeks} weeks`} {...days.table}>
        <thead><tr><td />{months.map((m, i) => <th key={i} scope="colgroup" colSpan={m.span}>{m.span > 1 && m.name}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: WEEK }, (_, d) => (
            <tr key={d}>
              <th scope="row"><span class={d % 2 ? "sr-only" : undefined}>{say(from + d, { weekday: "short" })}</span></th>
              {columns.map((week) => { const day = week + d, n = answers.get(day) ?? 0; return day > today ? <td key={week} /> : (
                <td key={week} {...days.cell(day - from)} aria-label={`${longDay(day)}: ${words(day)}`} aria-current={day === today ? "date" : undefined}><span data-level={level(n)} data-unknown={(day < since && !n) || undefined} /></td>
              ); })}
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        <Line said={days.shown === null ? null : `${shortDay(from + days.shown)}: ${words(from + days.shown)}`}>{children}</Line>
        <span class="scale muted" aria-hidden="true">Fewer{[0, 1, 2, 3, 4].map((l) => <span key={l} class="cell" data-level={l} />)}More</span>
      </figcaption>
    </figure>
  );
}

/** `rest`: a second part that stands on top of the first, in another look. */
export interface Bar { day: number; n: number; rest?: number; words: string }
const LEFT_AND_RIGHT = { ArrowLeft: -1, ArrowRight: 1, PageUp: -WEEK, PageDown: WEEK };
/** One bar a day. `today` stands out where the days go on from it. */
export function Bars({ label, bars, today, children }: { label: string; bars: readonly Bar[]; today: number; children: ComponentChildren }) {
  const last = bars.length - 1, ahead = bars[0]?.day === today, days = useDays(bars.length, ahead ? 0 : last, LEFT_AND_RIGHT), size = (b: Bar) => b.n + (b.rest ?? 0), top = Math.max(1, ...bars.map(size)), tallest = bars.findIndex((b) => size(b) === top);
  const part = (n: number): JSX.CSSProperties => ({ height: `${(100 * n) / top}%` }), at = days.shown === null ? undefined : bars[days.shown];
  return (
    <figure class="chart">
      {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table of days that the arrows go through is a grid */}
      <table class="bars" role="grid" aria-label={label} {...days.table}>
        <tbody><tr>{bars.map((b, i) => (
          <td key={b.day} {...days.cell(i)} aria-label={`${b.day === today ? "Today" : longDay(b.day)}: ${b.words}`} aria-current={b.day === today ? "date" : undefined}>
            <span class="stack">
              {i === tallest && size(b) > 0 && <span class="top num" aria-hidden="true" data-edge={i < 2 ? "start" : i > last - 2 ? "end" : undefined}>{size(b)}</span>}
              {!!b.rest && <span class="bar" data-rest style={part(b.rest)} />}
              {b.n > 0 && <span class="bar" style={part(b.n)} />}
            </span>
          </td>
        ))}</tr></tbody>
      </table>
      <p class="ends muted" aria-hidden="true"><span>{ahead ? "Today" : dateOnly(bars[0]?.day ?? today)}</span><span>{ahead ? dateOnly(bars[last]?.day ?? today) : "Today"}</span></p>
      <figcaption><Line said={at ? `${at.day === today ? "Today" : shortDay(at.day)}: ${at.words}` : null}>{children}</Line></figcaption>
    </figure>
  );
}
