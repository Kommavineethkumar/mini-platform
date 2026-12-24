// What Trips hands over when someone wants to split what a trip costs: which trip, who goes, and perhaps one cost to start from.
// It only fills in a form that the person saves. Anything here may have been made up by whoever opened the view. Pure.
import { isDay } from "./days";
import { GROUP_NAME_MAX, isTripId, NAME_MAX, oneLine, PEOPLE_MAX, WHAT_MAX } from "./group";

/** A cost to start from. `paidBy` and those in `splitBetween` are names, or "me". `amount` is as it was written (fromText.ts). */
export interface CostStart { what: string; amount?: string; currency?: string; date?: string; paidBy?: string; splitBetween?: string[] }
export interface ForTrip { id: string; name: string; /** The others who go. */ people: string[]; cost?: CostStart }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, most: number): string => (typeof v === "string" ? oneLine(v).slice(0, most).trim() : "");

export function tripAsked(params: unknown): ForTrip | null {
  const t = isObj(params) ? params.forTrip : null;
  if (!isObj(t) || !isTripId(t.id)) return null;
  const c = isObj(t.cost) ? t.cost : null, what = line(c?.what, WHAT_MAX), paidBy = line(c?.paidBy, NAME_MAX);
  const between = (Array.isArray(c?.splitBetween) ? c.splitBetween : []).slice(0, PEOPLE_MAX).map((n) => line(n, NAME_MAX)).filter(Boolean);
  // The names are typed with commas between them, so one inside a name would make two people of it.
  const people = (Array.isArray(t.people) ? t.people : []).slice(0, PEOPLE_MAX - 1).map((n) => line(typeof n === "string" ? n.replace(/[,;&]/g, " ") : n, NAME_MAX)).filter(Boolean);
  return { id: t.id, name: line(t.name, GROUP_NAME_MAX), people, ...(c ? { cost: { what, ...(isDay(c.date) ? { date: c.date } : {}), ...(paidBy ? { paidBy } : {}), ...(between.length ? { splitBetween: between } : {}) } } : {}) };
}
