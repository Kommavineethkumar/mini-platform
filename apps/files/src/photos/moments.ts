// Go through photos (Labs): photos by the day they were taken, and shots of one moment put together. Two shots are one moment when they
// were taken seconds apart and show much the same; the tiny drawings of "Clear out copies" say how alike they look. Pure.
import type { Print } from "../copies/alike";
import type { Taking } from "./facts";
import type { Photo } from "./photo";

export interface Shot extends Taking { photo: Photo }
/** One thing to look at: a photo, or several shots of the same moment. */
export interface Unit { id: string; shots: Shot[] }
export interface DayGroup { key: string; label: string; units: Unit[]; photos: number }

export const inTime = (a: Shot, b: Shot): number => a.at - b.at || a.photo.name.localeCompare(b.photo.name, "en", { numeric: true });

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const plain = (words: string) => words.replace(",", "");
export const dayLabel = (at: number, year: number): string => { const own = new Date(at).getUTCFullYear(); return own === year ? plain(DAY.format(at)) : `${plain(DAY.format(at))} ${own}`; };
/** For a narrow view: "2 May". */
export const shortDay = (at: number): string => SHORT.format(at);
export const hourLabel = (at: number): string => HOUR.format(at);
/** "Saturday 2 May, 10:15", without an hour nobody knows. */
export const momentLabel = (shot: Shot, day: string): string => shot.guess === "hour" ? day : `${day}, ${hourLabel(shot.at)}`;
/** With seconds, to tell shots of one moment apart. */
export const secondLabel = (at: number): string => `${HOUR.format(at)}:${String(new Date(at).getUTCSeconds()).padStart(2, "0")}`;
const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);

export function groupDays(units: readonly Unit[], year: number): DayGroup[] {
  const days: DayGroup[] = [];
  for (const unit of units) {
    const at = unit.shots[0]?.at ?? 0, key = dayKey(at), last = days.at(-1);
    if (last?.key === key) { last.units.push(unit); last.photos += unit.shots.length; }
    else days.push({ key, label: dayLabel(at, year), units: [unit], photos: unit.shots.length });
  }
  return days;
}

export const MOMENT = {
  /** Shots this close together are one moment unless they plainly show different things. */
  quick: 3_000, quickLight: 0.5, quickColour: 30,
  /** And this close when they look nearly alike. */
  near: 60_000, nearLight: 0.93, nearColour: 12,
};
/** Whether `b`, the next in time, could be the same moment as `a`, so a drawing of both is worth having. */
export const couldBeOne = (a: Shot, b: Shot): boolean => a.photo.kind === "photo" && b.photo.kind === "photo" && Math.abs(b.at - a.at) <= MOMENT.near;

/** How alike two tiny drawings are: the light, which follows shapes and moves little when a hand does, and the colours. */
export function look(a: Print, b: Print): { light: number; colour: number } {
  let ma = 0, mb = 0, colour = 0, dot = 0, aa = 0, bb = 0;
  const n = a.light.length;
  for (let i = 0; i < n; i++) { ma += (a.light[i] ?? 0) / n; mb += (b.light[i] ?? 0) / n; }
  for (let i = 0; i < n; i++) { const x = (a.light[i] ?? 0) - ma, y = (b.light[i] ?? 0) - mb; dot += x * y; aa += x * x; bb += y * y; }
  for (let i = 0; i < a.colour.length; i++) colour += Math.abs((a.colour[i] ?? 0) - (b.colour[i] ?? 0)) / a.colour.length;
  // Two flat pictures (a white wall, a black night) have no shapes to follow: only their colours speak.
  const flat = aa / n < 4 || bb / n < 4;
  return { light: flat ? 0 : dot / Math.sqrt(aa * bb), colour };
}
export function oneMoment(a: Shot, b: Shot, prints: ReadonlyMap<string, Print>): boolean {
  if (!couldBeOne(a, b)) return false;
  const pa = prints.get(a.photo.path), pb = prints.get(b.photo.path);
  if (!pa || !pb || (pa.w > pa.h) !== (pb.w > pb.h)) return false;
  const { light, colour } = look(pa, pb), quick = !a.guess && !b.guess && Math.abs(b.at - a.at) <= MOMENT.quick;
  return quick ? light >= MOMENT.quickLight && colour <= MOMENT.quickColour : light >= MOMENT.nearLight && colour <= MOMENT.nearColour;
}

/** The shots, which stand in time order, as things to look at. Those of `apart` (paths) were taken out of their stack by the person. */
export function unitsOf(shots: readonly Shot[], prints: ReadonlyMap<string, Print>, apart: ReadonlySet<string>): Unit[] {
  const units: Unit[] = [];
  for (const shot of shots) {
    const open = units.at(-1), last = open?.shots.at(-1), first = open?.shots[0];
    const joins = open && last && first && !apart.has(shot.photo.path) && !apart.has(last.photo.path) && oneMoment(last, shot, prints)
      // A row of shots that drifts away from its first is a walk down the street, not one moment.
      && (open.shots.length < 2 || shot.at - last.at <= MOMENT.quick || oneMoment({ ...first, at: last.at }, shot, prints));
    if (joins) open.shots.push(shot); else units.push({ id: shot.photo.path, shots: [shot] });
  }
  return units;
}
