// The days of the trips, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md). The trip
// itself over its days, and what has a time on them. Never a booking's code, place, phone or note. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { Contents, Trip } from "./core";
import { bookingEvent, itemEvent, type TripEvent } from "./plan";

export function tripDates(trips: readonly { trip: Trip; contents: Contents }[]): DateItem[] {
  return trips.flatMap(({ trip, contents }): DateItem[] => {
    const { id, name, from, to, places } = trip;
    if (!from || !to) return [];
    const whole: DateItem = { id, title: name, day: from, ...(to > from ? { until: to } : {}), ...(places ? { detail: places } : {}), open: { view: "main", params: { trip: id } } };
    const timed = (kind: string, item: string, e: TripEvent | null, tab: string, detail = name): DateItem[] =>
      e ? [{ id: `${id}/${kind}/${item}`, title: e.title, day: e.date, time: e.time, minutes: e.minutes, detail, open: { view: "main", params: { trip: id, tab } } }] : [];
    return [whole, ...contents.bookings.flatMap((b) => timed("booking", b.id, bookingEvent(b), "bookings", b.open ? `Not booked yet, ${name}` : name)), ...contents.plan.flatMap((p) => timed("plan", p.id, itemEvent(p), "plan"))];
  });
}
