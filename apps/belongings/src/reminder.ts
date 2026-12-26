// "Remind me in the morning": what is said, and when nothing is. At most one notice a day, in one sentence that names no thing and no
// person, since it may show while others look. The worker sends it (belongings.remind.v1); it and useMorning.ts keep its place in Mini's schedule.
import { nextOffsetMinutes } from "@mini/sdk/dates";
import { addDays, daysBetween, isDay, weekday } from "./days";
import type { Morning as TeamMorning } from "./equipment";
import type { ThingRow } from "./rows";

export const REMIND_AT = "09:00";
export const REMIND_ACTION = "belongings.remind.v1";
const RETURN_AHEAD = 3;
const WARRANTY_AHEAD = 7;

export interface Morning { on: boolean; at: string }
export const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const morningOf = (s: Record<string, unknown> | undefined): Morning => ({ on: s?.remind === true, at: isTime(s?.remindAt) ? s.remindAt : REMIND_AT });

type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
interface Entry { id: string; enabled?: boolean; tzOffsetMinutes?: number; spec?: { at?: string } }
const ENTRY = "morning";
/** Sets or removes the one entry in Mini's schedule, and leaves one that is right as it is. The host's times are a fixed distance from UTC, so a clock change means setting it again. */
export async function keepMorning(cap: Cap, { on, at }: Morning): Promise<void> {
  const now = (await cap<{ schedules: Entry[] }>("schedule", "list", {})).schedules.find((s) => s.id === ENTRY), tzOffsetMinutes = nextOffsetMinutes(at);
  if (!on) { if (now) await cap("schedule", "remove", { id: ENTRY }); return; }
  if (now?.enabled !== false && now?.spec?.at === at && now.tzOffsetMinutes === tzOffsetMinutes) return;
  await cap("schedule", "set", { id: ENTRY, action: REMIND_ACTION, daily: at, enabled: true, label: "Morning reminder", tzOffsetMinutes });
}

/** What was said last: the day, and each warranty that was mentioned with the day it ends, so each is mentioned once. */
export interface Reminded { v: 1; on: string; warranties: Record<string, string> }
export function readReminded(v: unknown): Reminded {
  const r = v as Partial<Reminded> | null | undefined, w: unknown = r?.warranties;
  return { v: 1, on: isDay(r?.on) ? r.on : "", warranties: Object.fromEntries(Object.entries(typeof w === "object" && w ? w : {}).filter(([, day]) => isDay(day))) };
}

const some = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`);
/** "today", "tomorrow", "Friday". */
const dayWord = (day: string, today: string): string => { const n = daysBetween(today, day); return n === 0 ? "today" : n === 1 ? "tomorrow" : weekday(day); };

function returnsText(days: readonly string[], today: string): string {
  const [first = today] = days, things = some(days.length, "something", "things");
  if (days.some((d) => d !== first)) return `${things} can be returned, the first only until ${dayWord(first, today)}`;
  return first === today ? `today is the last day to return ${things}` : `${things} can be returned until ${dayWord(first, today)}`;
}
function warrantiesText(days: readonly string[], today: string): string {
  const [first = today] = days, n = days.length, away = daysBetween(today, first);
  const when = days.some((d) => d !== first) ? "within a week" : away < 2 ? dayWord(first, today) : away === WARRANTY_AHEAD ? "in a week" : `on ${weekday(first)}`;
  return `${some(n, "a warranty", "warranties")} ${n === 1 ? "ends" : "end"} ${when}`;
}

/** The team's part, for the workspace and its projects together. */
function teamTexts(teams: readonly TeamMorning[]): string[] {
  const sum = (of: keyof TeamMorning) => teams.reduce((n, t) => n + t[of], 0), back = sum("back"), mine = sum("mine"), wanted = sum("wanted"), broken = sum("broken"), look = sum("look"), care = sum("care");
  return [
    back ? `${some(back, "something you borrowed is", "things you borrowed are")} due back today` : "",
    mine ? `${some(mine, "something you booked is", "things you booked are")} yours from today` : "",
    wanted ? `${some(wanted, "something you have is", "things you have are")} booked by someone else from tomorrow` : "",
    broken ? `${some(broken, "something you look after for the team does", "things you look after for the team do")} not work` : "",
    care ? `${some(care, "something you look after for the team needs", "things you look after for the team need")} regular care today` : "",
    look ? `your team asks where ${some(look, "something is", "things are")}` : "",
  ];
}

/** Today's notice and what to remember of it, or null when there is nothing to say or it was said already. */
export function reminder(rows: readonly ThingRow[], was: Reminded, today: string, teams: readonly TeamMorning[] = []): { text: string; told: Reminded } | null {
  if (was.on === today) return null;
  const have = rows.filter((r) => !r.gone), within = (day: string | undefined, days: number): day is string => !!day && day >= today && day <= addDays(today, days);
  const returns = have.flatMap((r) => (within(r.returnUntil, RETURN_AHEAD) ? [r.returnUntil] : [])).sort();
  const ending = have.flatMap((r) => (within(r.warrantyUntil, WARRANTY_AHEAD) ? [{ id: r.id, day: r.warrantyUntil }] : []));
  const news = ending.filter((e) => was.warranties[e.id] !== e.day).map((e) => e.day).sort();
  const back = have.filter((r) => r.lent?.back === today).length;
  const parts = [returns.length ? returnsText(returns, today) : "", news.length ? warrantiesText(news, today) : "", back ? `${some(back, "something you lent is", "things you lent are")} due back today` : "", ...teamTexts(teams)].filter(Boolean);
  if (!parts.length) return null;
  const text = parts.length === 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return { text: text.charAt(0).toUpperCase() + text.slice(1), told: { v: 1, on: today, warranties: Object.fromEntries(ending.map((e) => [e.id, e.day])) } };
}
