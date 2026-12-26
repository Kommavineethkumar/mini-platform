// Reminders of an event's own, and the usual ones: what a person chose, kept on this device under one key of `storage.kv` and never on
// the event, which others may see. Pure (no DOM, no sdk, no `Intl`), so the worker, the form and the tests share it.
//
// A time to be reminded at is a number: whole minutes before the event starts, 0 when it starts. For an event of whole days it counts
// from the midnight it begins with: -540 is 9:00 on the day, 360 is 18:00 the day before. Days are taken off the calendar and minutes
// off the clock, so "1 day before" keeps the hour when clocks change. Nothing here names a time of day or a date that was chosen
// once: it is worked out from the event as it stands, so a reminder follows an event that moves, and each time of a series has its own.
import { localStamp } from "./agentEvents";
import { dayWords } from "./eventsText";
import { DAY_MINUTES, MINUTE, addDays, clock, expandEvents, startOfDay, type Occurrence, type Person, type Stored } from "./model";
import { LEAD_MIN, PRIVATE_TITLE, clean, namesOf, reminderCard, type Due, type ReminderCard } from "./reminders";
import { isWholeDays } from "./wholeDays";

export const MINDS_KEY = "schedule.reminders.own.v1";
export const AGAIN_KEY = "schedule.reminders.again.v1";
/** When the check last ran to its end: a time that came up while Mini was closed is told late, one that was past when it was chosen is not. */
export const LAST_KEY = "schedule.reminders.last.v1";
export const AGAIN_ACTION = "schedule.reminder.again.v1";

/** Most reminders of one event, and the earliest one: four weeks. */
export const TIMES_MAX = 5;
export const EARLIEST = 28 * DAY_MINUTES;
/** Most events with a choice of their own. The ones chosen longest ago go first. */
export const OWN_MAX = 2000;

/** What is chosen for one event: the times, or none at all. `whole`: they are times of whole days. */
export interface Own { times: number[]; whole?: true }
/** Chosen for every event that has nothing of its own. Left out: 5 minutes before, and nothing for whole days, as it always was. */
export interface Usual { timed: number[]; whole: number[] }
/** `hour12`: how this person's clock is written, for the worker, which has no locale. */
export interface Minds { usual?: Usual; own: ReadonlyMap<string, Own>; hour12: boolean }
export const NO_MINDS: Minds = { own: new Map(), hour12: false };
export const FIRST_USUAL: Usual = { timed: [LEAD_MIN], whole: [] };
export const usualOf = (m: Minds): Usual => m.usual ?? FIRST_USUAL;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
/** Only real times, each once, the earliest reminder first. */
export function cleanTimes(v: unknown, whole: boolean): number[] {
  if (!Array.isArray(v)) return [];
  const ok = v.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n <= EARLIEST && n >= (whole ? 1 - DAY_MINUTES : 0));
  return [...new Set(ok)].sort((a, b) => b - a).slice(0, TIMES_MAX);
}
function readOwn(v: unknown): Own | null {
  const r = rec(v);
  if (!r || !Array.isArray(r.t)) return null;
  const whole = r.w === true, times = cleanTimes(r.t, whole);
  // Something was there and none of it can be read: that is not the same as wanting none.
  return times.length === 0 && r.t.length > 0 ? null : { times, ...(whole ? { whole: true as const } : {}) };
}
/** What storage holds, made safe. */
export function readMinds(v: unknown): Minds {
  const r = rec(v);
  if (!r) return NO_MINDS;
  const own = new Map<string, Own>(), u = rec(r.usual);
  for (const x of Array.isArray(r.own) ? r.own : []) {
    const o = Array.isArray(x) && typeof x[0] === "string" && x[0] ? readOwn(x[1]) : null;
    if (o) own.set(x[0] as string, o);
  }
  return { own, hour12: r.hour12 === true, ...(u ? { usual: { timed: cleanTimes(u.timed, false), whole: cleanTimes(u.whole, true) } } : {}) };
}
export const storeMinds = (m: Minds): unknown => ({
  hour12: m.hour12, ...(m.usual ? { usual: m.usual } : {}), own: [...m.own].map(([id, o]) => [id, { t: o.times, ...(o.whole ? { w: true } : {}) }]),
});
/** With something chosen for these events; `undefined` takes them back to the usual. */
export function withOwn(m: Minds, chosen: readonly (readonly [string, Own | undefined])[]): Minds {
  const own = new Map(m.own);
  for (const [id, o] of chosen) { own.delete(id); if (o) own.set(id, o); }
  for (const id of own.keys()) { if (own.size <= OWN_MAX) break; own.delete(id); }
  return { ...m, own };
}

/** One date of a series can have a choice of its own beside that of the series. */
export const dateKey = (id: string, day: string): string => `${id}@${day}`;
export const ownOf = (m: Minds, id: string, day?: string): Own | undefined => (day ? m.own.get(dateKey(id, day)) : undefined) ?? m.own.get(id);

/** 9:00, the hour a day-long event is told at when nothing says another. */
export const MORNING = 9 * 60;
/**
 * The same wish for an event that was given hours, or lost them: "2 days before" stays that, at 9:00 for whole days. "10 minutes before"
 * means nothing for a whole day, and "on the day at 9:00" nothing for a meeting: when nothing is left it is the usual again.
 */
export function ownFor(o: Own | undefined, whole: boolean): Own | undefined {
  if (!o || o.times.length === 0 || !!o.whole === whole) return o;
  const times = whole ? o.times.filter((n) => n >= DAY_MINUTES).map((n) => Math.floor(n / DAY_MINUTES) * DAY_MINUTES - MORNING)
    : o.times.filter((n) => n > 0).map((n) => Math.ceil(n / DAY_MINUTES) * DAY_MINUTES);
  return times.length ? { times: cleanTimes(times, whole), ...(whole ? { whole: true as const } : {}) } : undefined;
}
/** The times that count for an event. */
export function timesFor(m: Minds, whole: boolean, o: Own | undefined): number[] {
  const own = ownFor(o, whole);
  return own ? own.times : whole ? usualOf(m).whole : usualOf(m).timed;
}

/** The moment of a reminder for an event that starts at `start`. */
export function momentOf(start: number, before: number): number {
  const days = Math.floor(before / DAY_MINUTES), d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() - (before - days * DAY_MINUTES) * MINUTE;
}
/** For whole days the clock is what was chosen: how many days before, and the minute of that day. */
export const dayAndMinute = (before: number): { days: number; minute: number } => {
  const days = Math.max(0, Math.ceil(before / DAY_MINUTES));
  return { days, minute: days * DAY_MINUTES - before };
};
export const wholeBefore = (days: number, minute: number): number => days * DAY_MINUTES - minute;
/** The moment of a reminder, for either kind of event. */
export const remindsAt = (start: number, before: number, whole: boolean): number => {
  if (!whole) return momentOf(start, before);
  const { days, minute } = dayAndMinute(before), d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, 0, minute).getTime();
};

// ------------------------------------------------------------------ as text, for the form's draft

/** What the form holds: "none", "10,1440", "w:360,-540", or nothing for the usual. */
export const ownText = (o: Own | undefined): string | undefined => (!o ? undefined : o.times.length === 0 ? "none" : `${o.whole ? "w:" : ""}${o.times.join(",")}`);
export function ownFromText(text: string | undefined): Own | undefined {
  if (!text) return undefined;
  if (text === "none") return { times: [] };
  const whole = text.startsWith("w:"), times = cleanTimes((whole ? text.slice(2) : text).split(",").map(Number), whole);
  return times.length ? { times, ...(whole ? { whole: true as const } : {}) } : undefined;
}

// ------------------------------------------------------------------ words

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const lengthSaid = (n: number): string => {
  if (n % (7 * DAY_MINUTES) === 0) return count(n / (7 * DAY_MINUTES), "week");
  const [days, hours, minutes] = [Math.floor(n / DAY_MINUTES), Math.floor((n % DAY_MINUTES) / 60), n % 60];
  return [days ? count(days, "day") : "", hours ? count(hours, "hour") : "", minutes ? count(minutes, "minute") : ""].filter(Boolean).join(" ");
};
/** "10 minutes before", "when it starts", "the day before at 6 PM", "on the day at 9 AM". */
export function timeSaid(before: number, whole: boolean, hour12: boolean): string {
  if (!whole) return before === 0 ? "when it starts" : `${lengthSaid(before)} before`;
  const { days, minute } = dayAndMinute(before), when = clock(new Date(2001, 0, 1, 0, minute).getTime(), hour12);
  return `${days === 0 ? "on the day" : days === 1 ? "the day before" : `${days % 7 === 0 ? count(days / 7, "week") : `${days} days`} before`} at ${when}`;
}
export const timesSaid = (times: readonly number[], whole: boolean, hour12: boolean): string => {
  const said = times.map((n) => timeSaid(n, whole, hour12));
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`;
};
export const upper = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ what is due

/** A reminder this close to the start is told late rather than not at all, also when the event was only just made or moved. */
const NEAR = 15;
/** One that is told when the event starts may be this late. */
const STARTED_MS = 5 * MINUTE;
/** From here on the card counts down to the start and stays until then; further ahead it says the day and the hour, for a while. */
const COUNTS_MS = 60 * MINUTE;
export const FAR_SHOWN_MS = 30 * MINUTE;

/** `far`: the start is not near enough to count down to. `again`: the person put it off to now. */
export interface OwnDue extends Due { far: boolean; again?: true; /** Everything to remember as told once it is. */ told: string[] }

/** The occurrence as the reminders have always remembered it: told a few minutes before, so the card goes on while it is on. */
export const baseKey = (o: Occurrence): string => `${o.id}|${o.value.start}`;
const isMine = (o: Occurrence, me: readonly string[]): boolean => o.private || me.includes(o.value.host.id) || o.value.attendees.some((p: Person) => me.includes(p.id));

/** The latest reminder that was told already for an occurrence, as minutes before; Infinity when none was. An earlier one is not told after it. */
function toldAt(o: Occurrence, sent: Record<string, number>): number {
  const base = baseKey(o), own = Object.keys(sent).flatMap((k) => (k.startsWith(`${base}|`) ? [Number(k.slice(base.length + 1))] : []));
  return own.length ? Math.min(...own) : base in sent ? LEAD_MIN : Infinity;
}

/** Whether the person chose anything, so that it no longer goes the way it did before there was something to choose. */
export const choseAny = (m: Minds): boolean => m.usual !== undefined || m.own.size > 0;

/**
 * What is due now, by what the person chose: soonest first, what counts down before what is days away. `last` is when the check ran
 * before this one: a time since then is told however long ago, for an event that is still ahead; one from before it was past already
 * when it was chosen, or when the event was made or moved, and comes only when the start is near.
 */
export function dueOwn(events: readonly Stored[], now: number, me: readonly string[], sent: Record<string, number>, m: Minds, last: number, agains: readonly Again[] = []): OwnDue[] {
  const dates = new Map<string, number>();
  for (const [key, o] of m.own) { const cut = key.lastIndexOf("@"); if (cut > 0) { const id = key.slice(0, cut); dates.set(id, Math.max(dates.get(id) ?? 0, ...o.times)); } }
  const usual = Math.max(0, ...usualOf(m).timed, ...usualOf(m).whole);
  const out: OwnDue[] = [];
  for (const s of events) {
    const chosen = m.own.get(s.id), ahead = Math.max(usual, dates.get(s.id) ?? 0, ...(chosen?.times ?? []).map((n) => n + DAY_MINUTES));
    for (const o of expandEvents([s], { start: now, end: addDays(now + ahead * MINUTE + MINUTE, 1) })) {
      const own = ownOf(m, s.id, o.repeating ? o.day : undefined);
      // Whoever asks to be reminded of an event is, whether or not they are on it. The usual is for one's own.
      if (!own && !isMine(o, me)) continue;
      const { start, end } = o.value, whole = isWholeDays(o.value), told = toldAt(o, sent);
      const passed = timesFor(m, whole, own).filter((n) => {
        const t = remindsAt(start, n, whole), until = whole ? addDays(start, 1) : n === 0 ? Math.min(end, start + STARTED_MS) : start;
        return n < told && t <= now && now < until && (t > last || (!whole && n <= NEAR));
      });
      const again = agains.find((a) => a.id === o.id && a.start === start && a.at <= now && now < end);
      if (passed.length === 0 && !again) continue;
      const far = whole || start - now > COUNTS_MS;
      out.push({
        key: baseKey(o), start, o, far, ...(passed.length === 0 ? { again: true as const } : {}),
        told: [...passed.map((n) => `${baseKey(o)}|${n}`), ...(far ? [] : [baseKey(o)])],
      });
    }
  }
  return out.sort((a, b) => Number(a.far) - Number(b.far) || a.start - b.start || (a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : 0));
}

/** What was told, without events that began over two hours ago. The soonest stay when there are too many: those could still be told twice. */
export function pruneTold(sent: Record<string, number>, now: number): Record<string, number> {
  return Object.fromEntries(Object.entries(sent).filter(([, start]) => start > now - 24 * 60 * MINUTE).sort((a, b) => a[1] - b[1]).slice(0, 2000));
}

/** "Today at 3 PM", "Tomorrow, all day", "Fri 2 Jan at 15:00". */
export function aheadSaid(o: Occurrence, now: number, hour12: boolean): string {
  const day = startOfDay(o.value.start), today = startOfDay(now);
  const said = day <= today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : dayWords(localStamp(o.value.start));
  return isWholeDays(o.value) ? `${said}, all day` : `${said} at ${clock(o.value.start, hour12)}`;
}

/** The card for what is due. The privacy of the reminder holds: a private event is never named. */
export function ownCard(due: readonly OwnDue[], now: number, me: readonly string[], hour12: boolean): ReminderCard & { shownUntil: number } {
  const first = due[0], plain = reminderCard([...due], now, me);
  if (!first) return { ...plain, shownUntil: now };
  const more = due.length > 1 ? ` · +${due.length - 1} more` : "", names = first.o.private ? "" : namesOf(first.o, me);
  if (first.far) {
    const until = Math.max(now + 2 * MINUTE, Math.min(now + FAR_SHOWN_MS, isWholeDays(first.o.value) ? first.o.value.end : first.start));
    return { title: first.o.private ? PRIVATE_TITLE : clean(first.o.value.title, 80) || "An event", subtitle: `${aheadSaid(first.o, now, hour12)}${names ? ` · With ${names}` : ""}${more}`.slice(0, 120), staleAt: until + MINUTE, shownUntil: until };
  }
  if (first.start > now) return { ...plain, shownUntil: first.start };
  const until = now + 2 * MINUTE;
  return { ...plain, subtitle: `${now - first.start < 2 * MINUTE ? "Starting now" : "It has started"}${names ? ` · With ${names}` : ""}${more}`.slice(0, 120), endsAt: first.o.value.end, staleAt: until + MINUTE, shownUntil: until };
}
/** The one line where a card is refused, for what the countdown's own line cannot say. */
export const ownLine = (due: readonly OwnDue[], now: number, me: readonly string[], hour12: boolean): string => { const c = ownCard(due, now, me, hour12); return `${c.title}: ${c.subtitle}`.slice(0, 150); };

// ------------------------------------------------------------------ putting it off

export type AgainWhen = "5m" | "1h" | "start";
/** A reminder that was put off: it comes at `at`, while the event still starts at `start`. */
export interface Again { id: string; start: number; at: number }
export function readAgains(v: unknown): Again[] {
  return (Array.isArray(v) ? v : []).flatMap((x): Again[] => {
    const r = rec(x);
    return r && typeof r.id === "string" && typeof r.start === "number" && typeof r.at === "number" ? [{ id: r.id, start: r.start, at: r.at }] : [];
  }).slice(-50);
}
export interface AgainAsk { when?: unknown; events?: unknown }
/** When it comes again. Never after the start of an event that has not begun: then it comes at the start. */
export const againAt = (when: AgainWhen, start: number, now: number): number => {
  const t = when === "start" ? Math.max(start, now) : now + (when === "5m" ? 5 : 60) * MINUTE;
  return start > now ? Math.min(t, start) : t;
};
/** The list with what this press asks for; null when it asks for nothing that can be read. */
export function putOff(was: readonly Again[], ask: AgainAsk | undefined, now: number): Again[] | null {
  const when = ask?.when;
  if (when !== "5m" && when !== "1h" && when !== "start") return null;
  const asked = (Array.isArray(ask?.events) ? ask.events : []).flatMap((x): Again[] => {
    const r = rec(x);
    return r && typeof r.id === "string" && r.id.length <= 300 && typeof r.start === "number" && Number.isFinite(r.start) ? [{ id: r.id, start: r.start, at: againAt(when, r.start, now) }] : [];
  }).slice(0, 10);
  return asked.length ? [...was.filter((a) => !asked.some((b) => b.id === a.id)), ...asked].slice(-50) : null;
}
/** Those still to come, once what is due was told. */
export const stillOff = (list: readonly Again[], now: number): Again[] => list.filter((a) => a.at > now);

/** The card's buttons for it, as many as there is room for. */
export function againButtons(due: readonly OwnDue[], now: number, room: number): { id: string; label: string; action: string; input: unknown; done: string }[] {
  const first = due[0];
  if (!first || room < 1) return [];
  // A few: the host takes 4 KB for a whole card.
  const events = due.slice(0, 5).map((d) => ({ id: d.o.id, start: d.start })), left = first.start - now;
  const button = (when: AgainWhen, id: string, label: string, done: string) => ({ id, label, action: AGAIN_ACTION, input: { when, events }, done });
  const soon = button("5m", "again.5m", "Again in 5 minutes", "Mini reminds you again in 5 minutes"), start = button("start", "again.start", "When it starts", "Mini reminds you when it starts");
  const list = first.far ? [button("1h", "again.1h", "Again in 1 hour", "Mini reminds you again in 1 hour"), ...(isWholeDays(first.o.value) ? [] : [start])]
    : left > 6 * MINUTE ? [soon, start] : left > MINUTE ? [start] : first.o.value.end - now > 6 * MINUTE ? [soon] : [];
  return list.slice(0, room);
}
