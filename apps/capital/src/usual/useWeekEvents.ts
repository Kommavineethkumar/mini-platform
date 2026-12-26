// What is on Schedule on days that may lie weeks apart, a week at a time: each week is asked for once, and again when the person comes back.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type DayEvent, readEvents } from "../day/read";
import { askEvents, miniSources } from "../day/sources";
import { addDays } from "../planTimes";

/** The first day of the seven-day stretch a date falls in, the same for each date of it. */
export function stretchOf(date: string): string {
  const day = Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);
  return new Date((day - (day % 7)) * 86400000).toISOString().slice(0, 10);
}

/** The events on `dates`; `reading` until the first answer for each of them is here. */
export function useDayEventsOf(dates: readonly string[], lookedAt: number): { events: DayEvent[]; reading: boolean } {
  const workspace = mini.context?.workspace, weeks = [...new Set(dates.map(stretchOf))].sort(), key = weeks.join(" ");
  const [read, setRead] = useState<{ of: string; weeks: ReadonlyMap<string, DayEvent[]> }>({ of: "", weeks: new Map() });
  const of = `${workspace}|${lookedAt}`, known = read.of === of ? read.weeks : null;
  useEffect(() => {
    let live = true;
    for (const week of weeks) {
      if (known?.has(week)) continue;
      void askEvents(miniSources, week, addDays(week, 6)).then((out) => {
        if (live) setRead((was) => ({ of, weeks: new Map([...(was.of === of ? was.weeks : []), [week, readEvents(out)]]) }));
      });
    }
    return () => { live = false; };
  }, [key, of]);
  // While they are read again, what was known stays, so nothing jumps under a press.
  const seen = new Set<string>(), events = weeks.flatMap((w) => read.weeks.get(w) ?? []).filter((e) => { const k = `${e.start} ${e.end} ${e.title}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { events, reading: weeks.some((w) => !read.weeks.has(w)) };
}
