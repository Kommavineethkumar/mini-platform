// The meetings on a task (linked from Schedule, linkedWork.ts): `useMeetings` reads when they are, and MeetingDue is the one line
// by the due date when the task is due before the next of them (meetingTimes.ts has the rules and the words). Read when the task
// opens and whenever the person comes back to it, as the planned time is (PlanTime.tsx), never on a timer and never kept.
//
// No Schedule here, an older one, or one that does not answer: the links show as other linked work does, and no line.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { NO_TIMES, WHEN_ACTION, dueSaid, meetingIds, readMeetings, type MeetingTimes } from "./meetingTimes";
import { ask, place } from "./PlanTime";
import type { AnyLink } from "./privateWork";

/** When the meetings of the open task are. Asks nothing at all for a task that has none. */
export function useMeetings(task: string | undefined, links: readonly AnyLink[]): MeetingTimes {
  const ids = task ? meetingIds(links) : [];
  const at = ids.length ? JSON.stringify([task, place(), ids]) : "";
  const [read, setRead] = useState<{ task: string | undefined; times: MeetingTimes }>({ task: undefined, times: NO_TIMES });
  const now = useRef(links);
  now.current = links;
  useEffect(() => {
    if (!at) return;
    let turn = 0;
    const was = place();
    /** A late answer, or one from a workspace that was left, is dropped. */
    const look = async () => {
      const mine = ++turn;
      const current = () => mine === turn && was === place();
      let here = false;
      try {
        const { actions } = await mini.cap<{ actions?: unknown }>("actions.invoke", "list", {});
        here = Array.isArray(actions) && actions.some((a: { id?: unknown } | null) => a?.id === WHEN_ACTION);
      } catch { /* cannot tell: nothing is said */ }
      const out = here && current() ? await ask(WHEN_ACTION, { ids }) : null;
      if (current()) setRead({ task, times: out ? readMeetings(out, now.current) : NO_TIMES });
    };
    const again = () => { void look(); };
    again();
    window.addEventListener("focus", again);
    const off = mini.on("visibility", (visible) => { if (visible) again(); });
    return () => { turn++; window.removeEventListener("focus", again); off?.(); };
  }, [at]);
  return at && read.task === task ? read.times : NO_TIMES;
}

/** The line under the due date; it follows the date in the sheet as it changes, saved or not. */
export function MeetingDue({ times, due, today, done }: { times: MeetingTimes; due: string; today: string; done: boolean }) {
  if (!times.size) return null;
  const late = done ? null : dueSaid(times, due, today, Date.now());
  // Always there while a meeting is, so that the words are read out when a new date brings them.
  return (
    <div class="plan-line meet-due" role="status">
      {late && <><Icon name="cal" size={12} /><span class="meet-name" title={late.title}>{late.title}</span> <span>{late.said}</span></>}
    </div>
  );
}
