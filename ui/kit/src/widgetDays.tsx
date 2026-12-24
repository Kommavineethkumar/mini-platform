// A few days as a small picture in a widget (`WidgetData.days`, `items[].days`, CONTRACT § 3.7 "A strip of days"): marks for done or
// not, or a bar a day. It says how it is going beside how it is now. Every state has its own shape and today has its own mark, so
// nothing is told by its color alone; the app's one sentence is what a screen reader says, and stands under the picture where there is room.

export type WgDayMark = "done" | "partly" | "missed" | "off" | "today";
/** `WidgetDays` of `@mini/types`, structurally. */
export interface WgDays { text: string; from: string; marks?: WgDayMark[]; bars?: number[]; today?: number }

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

/** Only the picture, said as its sentence. `quiet`: the sentence stands beside it already, so the picture is not said again. */
export function DayStrip({ days, letters, quiet }: { days?: WgDays; letters?: boolean; quiet?: boolean }) {
  const cells = dayCells(days);
  if (!days || !cells.length) return null;
  const named = letters && cells.every((c) => c.letter), kind = cells[0]?.mark ? "marks" : "bars";
  return (
    <span class="wv-days" data-of={kind} data-many={cells.length > MARKS ? "" : undefined} title={days.text} {...(quiet ? { "aria-hidden": true } : { role: "img", "aria-label": days.text })}>
      {cells.map((c, i) => (
        <span key={i} class="wv-day1" data-today={c.today ? "" : undefined}>
          {c.mark ? <i class="wv-dot" data-is={c.mark} /> : <span class="wv-bar">{!!c.share && <i data-cut={c.cut ? "" : undefined} style={{ height: `${Math.max(8, Math.round(c.share * 100))}%` }} />}</span>}
          {named ? <span class="wv-day-l">{c.letter}</span> : kind === "bars" && <i class="wv-day-now" />}
        </span>
      ))}
    </span>
  );
}

/** The picture with its sentence under it. */
export function DaysLine({ days }: { days?: WgDays }) {
  if (!dayCells(days).length) return null;
  return <div class="wv-days-line"><DayStrip days={days} letters quiet /><span class="wv-days-t">{days?.text}</span></div>;
}
