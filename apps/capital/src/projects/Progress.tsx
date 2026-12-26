// How far a project is, as one line, and how it moved, week by week. Closed hours are filled, planned ones outlined, as in the week review.
import { type Color, dateWord, hoursWord, type Progress, type ProjectWeek, WEEKS_MAX } from "./projectModel";

/** Nothing is drawn for hours with no number to hold them against, and none planned: a full line would say it is done. */
export function ProgressBar({ of }: { of: Progress }) {
  if (of.left === null && !of.planned) return null;
  const share = (n: number) => `${(n / of.whole) * 100}%`, expected = of.over ? of.closed - of.over : 0;
  return <span class="pj-bar" aria-hidden="true">{of.closed > 0 && <span class="is-closed" style={{ width: share(of.closed) }}/>}{of.planned > 0 && <span class="is-planned" style={{ width: share(of.planned) }}/>}{expected > 0 && <i style={{ insetInlineStart: share(expected) }}/>}</span>;
}

export function Weeks({ weeks, today, color }: { color: Color; weeks: ProjectWeek[]; today: string }) {
  const shown = weeks.slice(-WEEKS_MAX), earlier = weeks.slice(0, -WEEKS_MAX).reduce((n, w) => n + w.closed, 0), most = Math.max(1, ...shown.map(w => w.closed + w.planned));
  const planned = shown.some(w => w.planned > 0), height = (n: number) => `${(n / most) * 100}%`;
  return <section class="pj-weeks mini-tone" data-tone={color} aria-labelledby="pj-weeks-h"><h2 id="pj-weeks-h">Week by week</h2>
    <ol style={{ gridTemplateColumns: `repeat(${Math.max(6, shown.length)}, minmax(0, 1fr))` }}>{shown.map((w, i) => {
      const all = w.closed + w.planned, said = `Week of ${dateWord(w.from, today)}: ${hoursWord(w.closed)} closed${w.planned ? `, ${w.planned} planned` : ""}`;
      return <li key={w.from} title={said} class={today >= w.from && i === shown.length - 1 && today < nextOf(w.from) ? "is-now" : undefined}>
        <span class="pj-col" aria-hidden="true"><span class="pj-n">{all || ""}</span>{w.planned > 0 && <span class="is-planned" style={{ height: height(w.planned) }}/>}{w.closed > 0 && <span class="is-closed" style={{ height: height(w.closed) }}/>}</span>
        <span class={`pj-week${i % 2 === (shown.length - 1) % 2 ? "" : " is-odd"}`} aria-hidden="true">{dateWord(w.from, today)}</span>
        <span class="sr-only">{said}</span>
      </li>;
    })}</ol>
    {(planned || earlier > 0) && <p class="rv-key">{planned && <><span aria-hidden="true"><span class="pj-key is-closed"/>Closed</span><span aria-hidden="true"><span class="pj-key is-planned"/>Planned</span></>}{earlier > 0 && <span>{hoursWord(earlier)} in the weeks before</span>}</p>}
  </section>;
}
const nextOf = (from: string): string => { const d = new Date(`${from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); };
