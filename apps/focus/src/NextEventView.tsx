// Focus fits between your meetings: the reading of today's events, and the one line about the next of them.
import { mini } from "@mini/sdk";
import { LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { useMinute } from "./BlockPlanView";
import { actionIds, personalPlace, samePlace, type TaskPlace } from "./focusTasks";
import { here } from "./FocusTasksView";
import { AHEAD_MS, askFor, cutShort, cutWords, eventsOf, EVENTS_ACTION, idleWords, inWords, nextOf, runningWords, untilMinutes, untilTime, type DayEvent } from "./nextEvent";
import { PLANNED_ACTION, plannedOf, plannedWords, type PlannedBlock } from "./planned";

const NONE: DayEvent[] = [], NO_PLAN: PlannedBlock[] = [];
/** A time inside a sentence: "11:00 AM" stays on one line. */
const timeInLine = (ms: number): string => timeOfDay(ms).replace(/\s/g, "\u00a0");

/**
 * Today's events of the place in front, and what the person set aside for a Board task now and next. `turn` names the block that runs, or that none does, and is undefined until the timer
 * has been read: Schedule is asked when it changes, when Focus is shown again, and as the next event starts. Never on a timer
 * of its own. Without Schedule, or when it does not answer, there are no events and nothing is said about it.
 */
export function useDayEvents(turn: string | undefined): { events: DayEvent[]; planned: PlannedBlock[] } {
  const [read, setRead] = useState<{ place: TaskPlace; events: DayEvent[]; planned: PlannedBlock[] }>();
  const asked = useRef(0);
  const load = async () => {
    const mine = ++asked.current, place = here();
    if (!place) { setRead(undefined); return; }
    const current = () => asked.current === mine && samePlace(place, here());
    // Mini is asked which actions are here first, so a Schedule that is not installed is never asked.
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    if (!current()) return;
    const ask = async (action: string, input: object) => (ids?.has(action) ? mini.call<unknown>(action, input).catch(() => null) : null);
    const [events, planned] = await Promise.all([ask(EVENTS_ACTION, askFor(Date.now())), ask(PLANNED_ACTION, {})]);
    if (current()) setRead({ place, events: eventsOf(events, !personalPlace(place)), planned: plannedOf(planned) });
  };
  const on = turn !== undefined;
  useEffect(() => { if (on) void load(); }, [turn]);
  useEffect(() => {
    if (!on) return;
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) void load(); });
    const offContext = mini.on("context", () => { setRead((r) => (samePlace(r?.place, here()) ? r : undefined)); void load(); });
    return () => { asked.current++; offVisible(); offContext(); };
  }, [on]);
  const mine = read && samePlace(read.place, here()) ? read : undefined;
  const events = mine?.events ?? NONE;
  const next = nextOf(events, Date.now())?.start;
  useEffect(() => {
    if (next === undefined) return;
    // The line is about this event until it starts, then about what the schedule says then.
    const t = setTimeout(() => { if (mini.visible !== false) void load(); }, Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [next]);
  return { events, planned: mine?.planned ?? NO_PLAN };
}

/** Before a block: the time set aside for a task now, with the way to set the block up. It takes the place of the line below. */
export function PlannedLine(props: { block: PlannedBlock; disabled: boolean; onPick: (block: PlannedBlock) => void }) {
  return <div class="event-line">
    <p id="next-event">{plannedWords(props.block)}</p>
    <button type="button" class="sec-btn" disabled={props.disabled} aria-describedby="next-event" title="Set up a block for this task that ends when the time does" onClick={() => props.onPick(props.block)}>Focus on it</button>
  </div>;
}

/** Before a block, and after one: `minutes` is the length Start would use. `soon` says when the event starts whatever that is. */
export function NextEventLine(props: { events: DayEvent[]; minutes: number; soon: boolean; disabled: boolean; /** Left out, the line stands alone. */ onUntil?: (minutes: number) => void }) {
  const now = useMinute(props.events.length > 0);
  const e = nextOf(props.events, now, AHEAD_MS);
  if (!e) return null;
  const { onUntil } = props;
  return <div class="event-line">
    <p id="next-event">{idleWords(e, props.soon ? null : props.minutes, now, timeInLine)}</p>
    {onUntil && untilMinutes(e, now) !== null && <button type="button" class="sec-btn" disabled={props.disabled} aria-describedby="next-event" title="Start a block that ends 5 minutes before it"
      onClick={() => { const n = untilMinutes(e, Date.now()); if (n !== null) onUntil(n); }}>Focus until {timeOfDay(untilTime(e))}</button>}
  </div>;
}

/** While a block runs: the event it would run into, with the way to end before it, or that it now ends sooner. */
export function RunningEventLine(props: { events: DayEvent[]; deadline: number | undefined; cut: boolean; disabled: boolean; onEndAt: (at: number) => void; onUndo: () => void }) {
  const now = useMinute(props.events.length > 0 && props.deadline !== undefined);
  if (props.deadline === undefined) return null;
  if (props.cut) return <div class="event-line"><p>{cutWords(nextOf(props.events, props.deadline))} <LinkButton size="inline" disabled={props.disabled} label="Undo, and end the block when it would have" onClick={props.onUndo}>Undo</LinkButton></p></div>;
  const hit = cutShort(props.events, props.deadline, now);
  if (!hit) return null;
  const { endAt } = hit;
  return <div class="event-line">
    <p id="next-event">{runningWords(hit.event, timeInLine)}</p>
    {endAt !== null && <button type="button" class="sec-btn" disabled={props.disabled} aria-describedby="next-event" title={`End this block 5 minutes before, ${inWords(endAt - now)}`} onClick={() => props.onEndAt(endAt)}>End at {timeOfDay(endAt)}</button>}
  </div>;
}
