// The last 7 days as small bars, today last: how much was focused each day, at a glance. Drawn from the summary the screen has
// already read. It shows only once there is something to compare: focus on at least two of the days.

export interface FocusDay { date: string; focusedMinutes: number }
export interface WeekBar { date: string; minutes: number; /** The bar's share of the tallest, 0 to 1. */ share: number; letter: string; name: string; today: boolean }

/** A "2026-12-24" day at noon here, so no time zone or clock change moves it to its neighbour. */
const noon = (date: string): Date => { const [y = 0, m = 1, d = 1] = date.split("-").map(Number); return new Date(y, m - 1, d, 12); };

export function weekBars(days: readonly FocusDay[]): WeekBar[] {
  const week = days.slice(-7).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)).map((d) => ({ date: d.date, minutes: Number.isFinite(d.focusedMinutes) ? Math.max(0, d.focusedMinutes) : 0 }));
  if (week.filter((d) => d.minutes > 0).length < 2) return [];
  const most = Math.max(...week.map((d) => d.minutes));
  return week.map((d, i) => {
    const at = noon(d.date), today = i === week.length - 1;
    return { ...d, share: d.minutes / most, letter: at.toLocaleDateString([], { weekday: "narrow" }), name: today ? "Today" : at.toLocaleDateString([], { weekday: "long" }), today };
  });
}

export function WeekBars({ days, say }: { days: readonly FocusDay[]; say: (minutes: number) => string }) {
  const bars = weekBars(days);
  if (!bars.length) return null;
  return <section class="week" aria-labelledby="week-h" data-mini-region="week" data-mini-region-label="Last 7 days">
    <h2 id="week-h">Last 7 days <span class="week-total">{say(bars.reduce((n, b) => n + b.minutes, 0))}</span></h2>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul role="list">
      {bars.map((b) => <li key={b.date} class={b.today ? "today" : undefined} title={`${b.name}: ${b.minutes ? say(b.minutes) : "no focus"}`}>
        <span class="sr-only">{b.name}: {b.minutes ? say(b.minutes) : "no focus"}</span>
        <span class="week-bar" aria-hidden="true"><i style={{ height: `${Math.round(b.share * 100)}%` }} /></span>
        <span class="week-day" aria-hidden="true">{b.letter}</span>
      </li>)}
    </ul>
  </section>;
}
