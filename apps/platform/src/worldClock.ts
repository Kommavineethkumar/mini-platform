// The World clock widget (CONTRACT § 3.7), pure: the cities a person keeps, and what they typed read as one. The widget says only the time
// zones; Mini draws the time in each from its own clock (`WidgetItem.clock`), so nothing runs here for a minute that passed.
import { canonicalZone, resolveZone } from "@mini/types/zones";
import { coded } from "./core";

export interface City { zone: string; label: string }
export const CLOCK_KEY = "clock:cities";
export const MAX_CITIES = 12;
const ADD = "platform.clock.add.v1", REMOVE = "platform.clock.remove.v1";

export function readCities(kept: unknown): City[] {
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((c: Partial<City> | null) => (c && typeof c.zone === "string" && c.zone && typeof c.label === "string" && c.label ? [{ zone: c.zone, label: c.label }] : [])).slice(0, MAX_CITIES);
}

/** What was typed, as a city. "Time in Tokyo" and "Tokyo, Japan" are Tokyo too. */
export function cityOf(typed: string): City {
  const line = typed.replace(/\s+/g, " ").trim().replace(/^(?:the )?time in /i, "");
  const z = resolveZone(line) ?? resolveZone(line.split(",")[0]!);
  const zone = z && canonicalZone(z.zone);
  if (!z || !zone) throw coded("invalid_input", `Mini does not know the time in “${[...line].slice(0, 40).join("")}”. Try a bigger city nearby, or a time zone such as Europe/Paris.`);
  return { zone, label: z.label };
}

/**
 * The list with one more city: at its end, or at `place` (0 is the top). One that is there already stays once, under the name it had. When
 * two share a time zone it is the one of that name; `named` says that the name was given, so another one in the zone is not meant.
 */
export function withCity(all: readonly City[], city: City, place?: number, named = false): City[] {
  const here = all.filter((c) => c.zone === city.zone), had = here.find((c) => c.label.toLowerCase() === city.label.toLowerCase()) ?? (place === undefined || named ? undefined : here[0]);
  if (had && place === undefined) return [...all];
  if (!had && all.length >= MAX_CITIES) throw coded("invalid_input", `The World clock holds ${MAX_CITIES} cities. Take one off first.`);
  const out = all.filter((c) => c !== had);
  out.splice(place ?? out.length, 0, had ?? city);
  return out;
}

export const withoutCity = (all: readonly City[], zone: string, label?: string): City[] => all.filter((c) => !(c.zone === zone && (label === undefined || c.label === label)));

/** "4:12 PM" there now, for a Mini that does not draw the clock itself. */
function timeIn(zone: string, now: number): string {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(now);
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value), h = n("hour") % 24;
    return `${h % 12 || 12}:${String(n("minute")).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  } catch { return ""; }
}

export function worldClock(all: readonly City[], now = Date.now()) {
  const add = { id: ADD, label: "Add a city", field: "city", placeholder: "Add a city" };
  const base = { title: "World clock", updatedAt: now, add };
  const first = all[0];
  if (!first) return { ...base, kind: "empty" as const, empty: { text: "Add a city to see what time it is there." }, glance: { text: "No cities", icon: "globe" } };
  const at = timeIn(first.zone, now);
  return {
    ...base, kind: "list" as const, value: at, unit: first.label,
    items: all.map((c, i) => ({
      id: `${c.zone} ${c.label}`, title: c.label, badge: timeIn(c.zone, now), clock: c.zone,
      more: [
        ...(i ? [{ id: ADD, label: "Put first", icon: "up", input: { city: c.zone, label: c.label, first: true } }] : []),
        { id: REMOVE, label: "Take off", icon: "x", input: { zone: c.zone, label: c.label }, done: "Taken off the World clock", undo: { id: ADD, input: { city: c.zone, label: c.label, at: i } } },
      ],
    })),
    glance: { text: `${[...first.label].slice(0, 14).join("")} ${at}`, icon: "globe" },
  };
}
