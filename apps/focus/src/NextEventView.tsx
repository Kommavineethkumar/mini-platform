// Focus fits between your meetings: the reading of today's events, and the one line about the next of them.
import { mini } from "@mini/sdk";
import { LinkButton, useMakesRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { useMinute } from "./BlockPlanView";
import { actionIds, personalPlace, samePlace, type TaskPlace } from "./focusTasks";
import { here } from "./FocusTasksView";
import { AHEAD_MS, askFor, clashOf, cutShort, cutWords, DAY_ACTION, eventsOf, EVENTS_ACTION, idleWords, inWords, nextOf, onNow, onWords, runningWords, untilMinutes, untilTime, type DayEvent } from "./nextEvent";
import { keptOf, NONE_KEPT, type Span } from "./teamFree";

/** The events, and the time the team keeps free of meetings. */
export interface Day { events: DayEvent[]; kept: Span[] }
/** What the hook answers until Schedule has been asked. */
export const UNREAD: Day = { events: [], kept: NONE_KEPT };
/** A time inside a sentence: "11:00 AM" stays on one line. */
export const timeInLine = (ms: number): string => timeOfDay(ms).replace(/\s/g, "\u00a0");

/** Schedule's answer about the day of `at`, and that of `until`; null without Schedule, when it does not answer, and once `current` says it is too late. */
async function askSchedule(at: number, until: number, current: () => boolean): Promise<unknown> {
  // Mini is asked which actions are here first, so a Schedule that is not installed is never asked.
  const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
  const ask = async (action: string) => (current() && ids?.has(action) ? mini.call<unknown>(action, askFor(at, until)).catch(() => null) : null);
  return (await ask(DAY_ACTION)) ?? (await ask(EVENTS_ACTION));
}

/**
 * Today's events of the place in front, and late in the evening tomorrow's too. `turn` names the block that runs, or that none
 * does, and is undefined until the timer
 * has been read: Schedule is asked when it changes, when Focus is shown again, on another day, and as the next event starts.
 * Never on a timer of its own. Without Schedule, or when it does not answer, there are no events and nothing is said about it.
 */
export function useDayEvents(turn: string | undefined): Day {
  const [read, setRead] = useState<{ place: TaskPlace; day: Day }>();
  const asked = useRef(0);
  const load = async () => {
    const mine = ++asked.current, place = here();
    if (!place) { setRead(undefined); return; }
    const current = () => asked.current === mine && samePlace(place, here());
    const answer = await askSchedule(Date.now(), Date.now() + AHEAD_MS, current);
    if (current()) setRead({ place, day: { events: eventsOf(answer, !personalPlace(place)), kept: personalPlace(place) ? NONE_KEPT : keptOf(answer) } });
  };
  // Left open overnight, also while the computer slept, it would still have yesterday's. Focus reads its timer again by the minute.
  const on = turn !== undefined, { from, to } = askFor(Date.now(), Date.now() + AHEAD_MS);
  useEffect(() => { if (on) void load(); }, [turn, from, to]);
  useEffect(() => {
    if (!on) return;
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) void load(); });
    const offContext = mini.on("context", () => { setRead((r) => (samePlace(r?.place, here()) ? r : undefined)); void load(); });
    return () => { asked.current++; offVisible(); offContext(); };
  }, [on]);
  const day = read && samePlace(read.place, here()) ? read.day : UNREAD;
  const next = nextOf(day.events, Date.now())?.start;
  useEffect(() => {
    if (next === undefined) return;
    // The line is about this event until it starts, then about what the schedule says then.
    const t = setTimeout(() => { if (mini.visible !== false) void load(); }, Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [next]);
  return day;
}

/** The event the person has between `start` and `end`, in the place in front. Asked once for each day it is moved to; undefined while that is not known. */
export function useClash(start: number | undefined, end: number, but?: { title: string; start: number }): DayEvent | undefined {
  const [read, setRead] = useState<{ place: TaskPlace; day: string; answer: unknown }>();
  const asked = start === undefined ? undefined : askFor(start, end - 1), day = asked && `${asked.from} ${asked.to}`;
  useEffect(() => {
    const place = here();
    if (start === undefined || day === undefined || !place) return;
    let live = true;
    const current = () => live && samePlace(place, here());
    void askSchedule(start, end - 1, current).then((answer) => { if (current()) setRead({ place, day, answer }); });
    return () => { live = false; };
  }, [day]);
  if (start === undefined || !read || read.day !== day || !samePlace(read.place, here())) return undefined;
  return clashOf(read.answer, !personalPlace(read.place), start, end, but);
}

/** Before a block, and after one: what is on now, else the next event. `minutes` is the length Start would use. `soon` says when the event starts whatever that is. */
export function NextEventLine(props: { events: DayEvent[]; minutes: number; soon: boolean; disabled: boolean; /** Left out, the line stands alone. */ onUntil?: (minutes: number) => void }) {
  const now = useMinute(props.events.length > 0);
  const on = onNow(props.events, now);
  if (on) return <div class="event-line"><p>{onWords(on, timeInLine)}</p></div>;
  const e = nextOf(props.events, now, AHEAD_MS);
  if (!e) return null;
  const { onUntil } = props;
  return <div class="event-line">
    <p id="next-event">{idleWords(e, props.soon ? null : props.minutes, now, timeInLine)}</p>
    {onUntil && untilMinutes(e, now) !== null && <button type="button" class="sec-btn" disabled={props.disabled} aria-describedby="next-event" title="Start a block that ends 5 minutes before it"
      onClick={() => { const n = untilMinutes(e, Date.now()); if (n !== null) onUntil(n); }}>Focus until {timeOfDay(untilTime(e))}</button>}
  </div>;
}

/** "Move the rest of the day" (Schedule's Labs) opens there, with nothing moved: when it is and what would move is Schedule's to say. */
const openRestOfDay = () => { mini.ui.openView({ app: "dev.mini.schedule", view: "main", params: { restOfDay: true, at: Date.now() } }); };

/** While a block runs: the event it would run into, with the way to end before it, or that it now ends sooner. */
export function RunningEventLine(props: { events: DayEvent[]; deadline: number | undefined; cut: boolean; disabled: boolean; onEndAt: (at: number) => void; onUndo: () => void }) {
  const now = useMinute(props.events.length > 0 && props.deadline !== undefined);
  const hit = props.deadline === undefined || props.cut ? null : cutShort(props.events, props.deadline, now);
  // Ended sooner, or put back by Undo: the other line takes this one's place, and what stands under it makes room.
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, props.cut ? "cut" : hit ? "hit" : "");
  if (props.deadline === undefined) return null;
  if (props.cut) return <div ref={box} class="event-line"><p>{cutWords(nextOf(props.events, props.deadline))} <LinkButton size="inline" disabled={props.disabled} label="Undo, and end the block when it would have" onClick={props.onUndo}>Undo</LinkButton></p></div>;
  if (!hit) return null;
  const { endAt } = hit;
  return <div ref={box} class="event-line">
    <p id="next-event">{runningWords(hit.event, timeInLine)}</p>
    {(endAt !== null || hit.event.movable) && <div class="event-acts">
      {endAt !== null && <button type="button" class="sec-btn" disabled={props.disabled} aria-describedby="next-event" title={`End this block 5 minutes before, ${inWords(endAt - now)}`} onClick={() => props.onEndAt(endAt)}>End at {timeOfDay(endAt)}</button>}
      {hit.event.movable && <button type="button" class="sec-btn" aria-describedby="next-event" title="Opens Schedule and shows where the rest of today would go. Nothing moves yet" onClick={openRestOfDay}>Move the rest of today…</button>}
    </div>}
  </div>;
}
