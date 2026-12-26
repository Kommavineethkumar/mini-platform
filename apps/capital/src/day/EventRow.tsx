// An event of the day in the timeline: one muted line, no hour of the plan. A press opens the day in Schedule, where it is changed.
import { Icon } from "@mini/kit";
import { type Busy, eventName, spanWords } from "./around";

export const EventRow = ({ event, over, onOpen }: { event: Busy; over: boolean; onOpen: () => void }) =>
  <button type="button" class={`day-event${over ? " is-over" : ""}`} title="Open in Schedule" onClick={onOpen}>
    <Icon name="cal" size={12}/><span class="day-event-t"><span class="day-event-when">{spanWords(event.start, event.end)}</span> · {eventName(event)}</span><span class="sr-only">, open in Schedule</span>
  </button>;

/** The events past the first few, one press away. */
export const MoreEvents = ({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) =>
  <button type="button" class="day-event" aria-expanded={open} onClick={onToggle}>
    <Icon name={open ? "up" : "down"} size={12}/><span class="day-event-t">{open ? "Show fewer from your schedule" : `and ${count} more on your schedule`}</span>
  </button>;
