// "How it is going, week by week" (Labs): the strip above the feed and the hook that filters the feed to one week. See weeks.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { healthLabel, type Context, type Health, type Update } from "./core";
import { dateWords } from "./days";
import { healthWeeks, summary, weekLabel, weekStart, worthShowing, type Week } from "./weeks";

const MARK: Record<Health, string> = { on_track: "check", at_risk: "warn", off_track: "x" };
export interface WeekFilter { weeks: Week[] | null; now: number; picked: Week | null; pick(week: Week | null): void; within(feed: Update[] | null): Update[] | null }

export function useWeekFilter(on: boolean, ctx: Context, feed: Update[] | null, shared: boolean): WeekFilter {
  const [choice, setChoice] = useState<{ ctx: Context; start: number } | null>(null);
  useEffect(() => { if (!on) setChoice(null); }, [on]);
  // The weeks move on Monday at midnight: the next drawing of the page after that sees the new one.
  const now = Date.now(), monday = weekStart(now);
  const weeks = useMemo(() => {
    const all = on && feed ? healthWeeks(feed, monday, shared) : null;
    return all && worthShowing(all) ? all : null;
  }, [on, feed, shared, monday]);
  const picked = choice?.ctx === ctx ? weeks?.find(w => w.start === choice.start && w.count > 0) ?? null : null;
  return {
    weeks, now, picked, pick: week => setChoice(week && { ctx, start: week.start }),
    within: list => picked && list ? list.filter(u => u.createdAt >= picked.start && u.createdAt < picked.end) : list,
  };
}

export function HealthWeeks({ filter: { weeks, now, picked, pick } }: { filter: WeekFilter }) {
  const strip = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(-1);
  if (!weeks) return null;
  const tab = weeks[stop] ? stop : picked ? weeks.indexOf(picked) : weeks.length - 1;
  const focusWeek = (i: number) => { setStop(i); strip.current?.querySelectorAll("button")[i]?.focus(); };
  const showAll = () => { const i = picked ? weeks.indexOf(picked) : -1; pick(null); if (i >= 0) focusWeek(i); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !strip.current) return;
    if (e.key === "Escape" && picked) { e.preventDefault(); showAll(); return; }
    const on = getComputedStyle(strip.current).direction === "rtl" ? -1 : 1;
    const to = e.key === "ArrowRight" ? tab + on : e.key === "ArrowLeft" ? tab - on : e.key === "Home" ? 0 : e.key === "End" ? weeks.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (weeks[to]) focusWeek(to);
  };
  return <section class="lab-card" aria-labelledby="weeks-title">
    <div class="lab-head"><h3 id="weeks-title" class="weeks-title">How it is going, week by week</h3><span class="muted lab-small">Last {weeks.length} weeks</span></div>
    <p>{summary(weeks, now)}</p>
    <div ref={strip} class="weeks">{weeks.map((w, i) =>
      <button key={w.start} type="button" class="week" data-health={w.health ?? "none"} title={weekLabel(w, now)} aria-label={weekLabel(w, now)}
        aria-pressed={w.count > 0 ? w === picked : undefined} aria-disabled={w.count > 0 ? undefined : "true"} tabIndex={i === tab ? 0 : -1}
        onFocus={() => setStop(i)} onKeyDown={onKeyDown} onClick={() => { if (w.count > 0) pick(w === picked ? null : w); }}>
        <span class="week-plot" aria-hidden="true"><span class="week-mark">{w.health ? <Icon name={MARK[w.health]} size={14} /> : <span class="week-gap" />}{w.differed && <span class="week-differed" />}</span></span>
        <span class="week-word">{w.health ? healthLabel(w.health) : w.known ? "None" : "Older"}</span>
        <span class="week-date">{w.end > now ? "This week" : dateWords(w.start, now, false)}</span>
      </button>)}
    </div>
    <p class="muted lab-small">A week goes by its last check-in.{weeks.some(w => w.differed) ? " A dot marks a week where they differed." : ""}</p>
    {picked && <div class="lab-head weeks-picked"><span role="status">Showing {picked.end > now ? "this week" : `the week of ${dateWords(picked.start, now)}`} only.</span><Button size="sm" onClick={showAll}>Show all weeks</Button></div>}
  </section>;
}
