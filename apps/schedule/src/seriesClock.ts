// The hour a repeating event has where it keeps its clock, for someone whose clock reads another one: their time of it moves when
// clocks change there or here, and this says why.
import { clock, clockZone, type ScheduleEvent } from "./model";
import { zoneOf } from "./secondClock";
import { wallIn } from "./zoneTime";

/** "10 AM in Kolkata"; null for an event that keeps no other clock, and while that one reads the same as here. */
export function clockThere(e: Pick<ScheduleEvent, "start" | "zone" | "repeat">, hour12: boolean): string | null {
  const zone = (e.repeat ?? "none") === "none" ? null : clockZone(e);
  if (zone === null) return null;
  const d = new Date(wallIn(zone, e.start)), there = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()).getTime();
  return Math.abs(there - e.start) < 60_000 ? null : `${clock(there, hour12)} in ${zoneOf(zone).city}`;
}
