// The person's working hours today, as they set them in Schedule (`schedule.hours.read.v1`), for "Plan the day" and the free time
// beside it. Asked only with that lab on, and only of a Schedule that is here; otherwise a day is 8 AM to 6 PM.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { DAY, HOUR, USUAL_WORK, type Gap, type Work } from "./dayTime";
import { actionIds } from "./planDay";

export const HOURS_ACTION = "schedule.hours.read.v1";
/** `dayOff`: they set this day as one they do not work. It can be planned all the same, in the hours it would have. */
export interface Workday { work: Work; dayOff: boolean }
const USUAL: Workday = { work: USUAL_WORK, dayOff: false };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A local `YYYY-MM-DDTHH:mm` as minutes of `day`; the next midnight is the end of it. */
function minutesAt(stamp: unknown, day: string): number | null {
  const m = typeof stamp === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(stamp) : null;
  return !m?.[1] || m[1] < day ? null : m[1] > day ? DAY : Number(m[2]) * HOUR + Number(m[3]);
}

/** What Schedule answers for one day, or the usual hours when that is not it. */
export function readWorkday(answer: unknown, day: string): Workday {
  const days = rec(answer)?.days, said = Array.isArray(days) ? rec(days.find(d => rec(d)?.day === day)) : null;
  const work = (Array.isArray(said?.hours) ? said.hours : []).flatMap((h): Gap[] => {
    const start = minutesAt(rec(h)?.start, day), end = minutesAt(rec(h)?.end, day);
    return start === null || end === null || end <= start ? [] : [{ start, end }];
  });
  return work.length ? { work, dayOff: said?.off === true && rec(answer)?.own === true } : USUAL;
}

export function useWorkday(on: boolean, day: string): Workday {
  const [workday, setWorkday] = useState(USUAL);
  useEffect(() => {
    if (!on) { setWorkday(USUAL); return; }
    let live = true;
    const read = async () => {
      let next = USUAL;
      try { if (actionIds(await mini.cap("actions.invoke", "list", {})).has(HOURS_ACTION)) next = readWorkday(await mini.call<unknown>(HOURS_ACTION, { from: day, to: day }), day); } catch { /* the usual hours */ }
      if (live) setWorkday(next);
    };
    void read();
    // They may have been changed in Schedule meanwhile.
    const off = mini.on("visibility", visible => { if (visible) void read(); });
    return () => { live = false; off(); };
  }, [on, day]);
  return workday;
}
