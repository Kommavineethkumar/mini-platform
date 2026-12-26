// Where the person sleeps on each night of a trip, read from its bookings: a stay, a night on the way, or no place yet. Pure.
import { isFor, type Booking, type Trip } from "./core";
import { addDays, daysBetween } from "./days";

/** Nights one after another with the same bed, or without one. */
export interface Nights {
  /** The evening of the first night, and the morning after the last one. */
  from: string; to: string; nights: number;
  kind: "stay" | "way" | "none";
  /** The booking it comes from, and its title: "Hotel Giotto", "Hotel Giotto and 1 more". */
  booking?: string; title?: string;
  /** Nobody booked it yet. */
  open?: true;
}

const RIDES: readonly Booking["type"][] = ["flight", "train", "bus"];
const covers = (b: Booking, night: string): boolean => !!b.from && !!b.to && b.from <= night && b.to > night;

/**
 * The nights of a trip in order. A night has no place yet only where another one has: who sleeps at a friend's keeps no bookings for it.
 * A stay without its last day may go on for longer than its first night, so nothing is said of the nights after it, until the next one.
 */
export function nightsOf({ from, to }: Pick<Trip, "from" | "to">, bookings: readonly Booking[], self?: string): Nights[] {
  if (!from || !to || from === to) return [];
  const own = bookings.filter((b) => b.from && isFor(b, self)).sort((a, b) => (`${a.from} ${a.fromTime ?? "99"}` < `${b.from} ${b.fromTime ?? "99"}` ? -1 : 1));
  const stays = own.filter((b) => b.type === "stay"), rides = own.filter((b) => RIDES.includes(b.type));
  if (!stays.length && !rides.some((b) => b.to)) return [];
  const all: Nights[] = [];
  let loose = false;
  for (let night = from; night < to; night = addDays(night, 1)) {
    const starting = stays.filter((b) => b.from === night), beds = stays.filter((b) => covers(b, night) || (!b.to && b.from === night)), way = rides.find((b) => covers(b, night));
    if (starting.length) loose = starting.every((b) => !b.to);
    // Whoever checks in late or leaves for a night train has the bed of the day they are in: the newest one counts.
    const bed = beds.filter((b) => !b.open).at(-1) ?? beds.at(-1), next = addDays(night, 1);
    const now: Nights | null = bed ? { from: night, to: next, nights: 1, kind: "stay", booking: bed.id, title: beds.length > 1 ? `${bed.title} and ${beds.length - 1} more` : bed.title, ...(bed.open ? { open: true as const } : {}) }
      : way ? { from: night, to: next, nights: 1, kind: "way", booking: way.id, title: way.title, ...(way.open ? { open: true as const } : {}) }
      : stays.length && !loose ? { from: night, to: next, nights: 1, kind: "none" } : null;
    if (!now) continue;
    const last = all.at(-1);
    if (last && last.to === night && last.kind === now.kind && last.booking === now.booking && last.title === now.title) { last.to = next; last.nights++; } else all.push(now);
  }
  return all;
}

/** Where the person sleeps on the night of `day`, if that is known. */
export const nightOf = (all: readonly Nights[], day: string): Nights | undefined => all.find((n) => n.from <= day && n.to > day);
/** From tonight on: nights that are over need no bed. */
export function stillBare(all: readonly Nights[], today: string): Nights[] {
  return all.filter((n) => n.kind === "none" && n.to > today).map((n) => (n.from >= today ? n : { ...n, from: today, nights: daysBetween(today, n.to) }));
}
