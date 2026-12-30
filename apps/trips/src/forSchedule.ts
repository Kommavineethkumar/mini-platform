// The days of the trips, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md). The trip
// itself over its days, what has a time on them, and what the person has to do before it by a day. Never a booking's code, place, phone or note. Pure.
import type { DateItem } from "@mini/sdk/dates";
import { clip, type Contents, type Trip } from "./core";
import { bookingEvent, itemEvent, type TripEvent } from "./plan";
import { isMine } from "./todo";

export function tripDates(trips: readonly { trip: Trip; contents: Contents }[]): DateItem[] {
  return trips.flatMap(({ trip, contents }): DateItem[] => {
    const { id, name, from, to, places } = trip, at = (tab: string) => ({ view: "main", params: { trip: id, tab } });
    // Only the open app changes a trip that a team shares, so there it is not ticked off from outside.
    const todo = contents.todo.flatMap((t): DateItem[] => (t.day && isMine(t, trip.team) ? [{
      id: `${id}/todo/${t.id}`, title: clip(t.text, 120), day: t.day, detail: `To do before ${name}`, open: at("plan"),
      ...(trip.team ? {} : { done: { label: "Mark done", said: "Marked done", action: "trips.todo.update.v1", input: { trip: id, item: t.id, done: true } } }),
    }] : []));
    if (!from || !to) return todo;
    const whole: DateItem = { id, title: name, day: from, ...(to > from ? { until: to } : {}), ...(places ? { detail: places } : {}), open: { view: "main", params: { trip: id } } };
    const timed = (kind: string, item: string, e: TripEvent | null, tab: string, detail = name): DateItem[] =>
      e ? [{ id: `${id}/${kind}/${item}`, title: e.title, day: e.date, time: e.time, minutes: e.minutes, detail, open: at(tab) }] : [];
    return [whole, ...todo, ...contents.bookings.flatMap((b) => timed("booking", b.id, bookingEvent(b), "bookings", b.open ? `Not booked yet, ${name}` : name)), ...contents.plan.flatMap((p) => timed("plan", p.id, itemEvent(p), "plan"))];
  });
}
