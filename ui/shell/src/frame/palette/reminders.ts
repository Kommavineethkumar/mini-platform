// Reminders and running timers in the launcher: how what is typed finds them, what their rows say, and what can be done with one.
// Also the one row before anything is typed (state/nextUp.ts). Pure: useReminders.ts asks for the list, reminderRun.ts does it.
import type { CrossHit } from "../../state/crossSearch";
import { matches } from "../../state/crossSearch";
import { repeatSaid } from "@mini/types/reminderDays";
import { clockSaid, startOfDay } from "../../state/quickAdd";
import type { NextUp } from "../../state/nextUp";
import type { PaletteItem } from "../../state/rank";
import { againInput, timerName } from "../../state/reminderTimersModel";
import type { Went } from "../../state/reminderWent";
import { defaultPick, parsePick } from "../../state/snoozePick";
import { counting, readReminders, setInput, type Reminder } from "../../pages/reminders/logic";
import type { PaletteGroup } from "./bar";
import { dayName } from "./glance";
import { rangeSaid } from "./quickAdd";

export const REMINDERS_GROUP_KEY = "launcher:reminders", NEXT_GROUP_KEY = "launcher:next";
const PREFIX = "reminder:", IN_DAY = "glance:reminder:", NEXT = "next:";
const PAGE_ID = "page:reminders";
/** Found by their words: a few. Asked for by name: as many as any list here. */
const FOUND_ROWS = 4, LIST_ROWS = 10;
const MINUTE = 60_000;

// ---------------------------------------------------------------- finding them

/** What is typed asks for reminders. `list`: by their own name, so they lead; `words`: what they have to say. */
export interface RemindersAsk { list: "all" | "timers" | null; words: string }
const BY_NAME = /^(?:(?:my|all|show)\s+)*(?:(reminders?|alarms?)|(timers?))(?:\s+(\S.*))?$/i;
export function readRemindersAsk(typed: string): RemindersAsk | null {
  const line = typed.trim().replace(/\s+/g, " ");
  if (line.length < 2) return null;
  const m = BY_NAME.exec(line);
  return m ? { list: m[2] ? "timers" : "all", words: m[3] ?? "" } : { list: null, words: line };
}
const isTimer = (r: Reminder, now: number): boolean => counting(r, now) || r.timer !== undefined || (!r.repeat && /\btimer\b/i.test(r.text));
export function findReminders(all: readonly Reminder[], ask: RemindersAsk, now: number): Reminder[] {
  // One whose time has just passed is being shown: it is no longer one that is set.
  return all.filter((r) => (r.repeat || r.leftMs !== undefined || (r.at !== null && r.at > now)) && (ask.list !== "timers" || isTimer(r, now)) && (!ask.words || matches(ask.words, timerName(r.text)))).slice(0, ask.list ? LIST_ROWS : FOUND_ROWS);
}

// ---------------------------------------------------------------- words

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** "tomorrow at 9:00 AM"; "Friday at 5:00 PM". */
const momentSaid = (at: number, now: number): string => `${dayName(startOfDay(at), now, true)} at ${clockSaid(at)}`;
/** When it comes: "4 min left", "Tomorrow at 9:00 AM", "Every 2 hours, next today at 2:30 PM". */
export function reminderWhen(r: Reminder, now: number): string {
  if (r.leftMs !== undefined) return `Paused, ${Math.ceil(r.leftMs / MINUTE)} min left`;
  if (r.repeat && r.movedFrom !== undefined && r.at !== null) return `${repeatSaid(r, r.movedFrom, clockSaid) ?? r.repeat}, next ${momentSaid(r.at, now)}`;
  if (r.repeat) return repeatSaid(r, r.at, clockSaid) ?? [r.repeat, r.at !== null && r.at > now ? `next ${momentSaid(r.at, now)}` : ""].filter(Boolean).join(", ");
  if (r.at === null || r.at <= now) return "Any moment now";
  return counting(r, now) ? `${Math.ceil((r.at - now) / MINUTE)} min left` : capital(momentSaid(r.at, now));
}
const agoSaid = (at: number, now: number): string => { const m = Math.floor((now - at) / MINUTE); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `at ${clockSaid(at)}`; };

const icon = (r: Reminder, now: number): string => (r.repeat ? "refresh" : isTimer(r, now) ? "clock" : "bell");
export type ReminderRow = { reminder: Reminder };
export const reminderRow = (r: Reminder, now: number): PaletteItem => ({ id: `${PREFIX}${r.id}`, kind: "view", title: timerName(r.text), sub: reminderWhen(r, now), icon: icon(r, now), data: { reminder: r } satisfies ReminderRow });
/** The reminder a row is, here or in the answer about a day (glance.ts). */
export const reminderOf = (it: PaletteItem | undefined): Reminder | null => (it && (it.id.startsWith(PREFIX) || it.id.startsWith(IN_DAY)) ? (it.data as ReminderRow).reminder : null);

export const canJoinNow = (h: CrossHit, now: number): boolean => { const c = h.facts?.call; return !!c && now >= c.from && now < c.until; };
/** The row before anything is typed. It says how long, so it is made again as time goes; its id stays. */
export function nextRow(n: NextUp, now: number): PaletteItem {
  if (n.is === "went") return { id: `${NEXT}went`, kind: "view", title: timerName(n.went.text), sub: `Reminder, ${agoSaid(n.went.at, now)}`, icon: "bell", data: { went: n.went } };
  const min = Math.ceil((n.at - now) / MINUTE), sub = [n.at > now ? rangeSaid(n.at, n.end) : `Until ${clockSaid(n.end)}`, n.who && `With ${n.who}`].filter(Boolean).join(" · ");
  return { id: `${NEXT}event`, kind: "event", title: n.at > now ? `${n.title} starts in ${min} min` : `${n.title} is on now`, sub, icon: "cal", data: n.hit };
}
export const wentOf = (it: PaletteItem | undefined): Went | null => (it?.id === `${NEXT}went` ? (it.data as { went: Went }).went : null);
export const nextEventOf = (it: PaletteItem | undefined): CrossHit | null => (it?.id === `${NEXT}event` ? (it.data as CrossHit) : null);

// ---------------------------------------------------------------- what can be done

/** Set the same: the same words and time. One that repeats comes at a new moment each time by itself, so only how it repeats counts. */
export function setAlike(a: Reminder, b: Reminder): boolean {
  const how = (r: Reminder): string => {
    const d = new Date(r.at ?? 0), clock = r.repeats ? [r.repeats, r.day, d.getHours(), d.getMinutes(), r.repeats === "year" && d.getMonth()] : null;
    return JSON.stringify([r.text, r.repeat ? [r.every, r.daily, r.days, clock] : r.at]);
  };
  return how(a) === how(b);
}

/** `was`: what it was, for Undo. No `reminder`: one that has come, which the app has already taken off its list. */
export type ReminderJob =
  | { do: "off"; reminder: Reminder }
  | { do: "set"; reminder?: Reminder; went?: Went; input: Record<string, unknown> }
  | { do: "done"; went: Went };
export interface ReminderVerb { id: string; title: string; icon: string; short: string; keywords?: string[]; does: ReminderJob | { do: "open"; change?: boolean } | { do: "change" } | { do: "copy"; text: string } }

const GONE = ["done", "finish", "complete", "cancel", "remove", "delete", "stop", "take off"], LATER = ["snooze", "later", "again"];
const unnamed = (text: string): boolean => / timer is up$/.test(text);
/** An unnamed timer is called after its length, so it takes the new one. */
const lasting = (text: string, minutes: number): string => againInput(text, 0, undefined, minutes * MINUTE).text;
function laters(text: string, id: string | undefined, now: number, of: Pick<Extract<ReminderJob, { do: "set" }>, "reminder" | "went">): ReminderVerb[] {
  const about = of.reminder?.about ?? of.went?.about;
  const set = (key: string, title: string, at: number, words = text): ReminderVerb => ({ id: key, title, icon: "clock", short: "remind again", keywords: LATER, does: { do: "set", ...of, input: { ...(id ? { id } : {}), text: words, at: new Date(at).toISOString(), ...(about ? { about } : {}) } } });
  const p = defaultPick(now), morning = parsePick(p.date, p.time);
  return [
    set("in-10", "Remind me in 10 minutes", now + 10 * MINUTE, lasting(text, 10)), set("in-60", "Remind me in an hour", now + 60 * MINUTE, lasting(text, 60)),
    ...(morning !== null && !unnamed(text) ? [set("morning", `Remind me tomorrow at ${clockSaid(morning)}`, morning)] : []),
  ];
}
const copy = (text: string): ReminderVerb => ({ id: "copy", title: "Copy the text", icon: "copy", short: "copy", does: { do: "copy", text: timerName(text) } });

/** The first is what Return does. One that repeats is not put off: the next time comes by itself. */
export function reminderVerbs(r: Reminder, now: number): ReminderVerb[] {
  const timer = unnamed(r.text);
  return [
    { id: "open", title: "Open in Reminders", icon: "bell", short: "open", does: { do: "open" } },
    ...(r.repeat ? [] : laters(r.text, r.id, now, { reminder: r })),
    ...(setInput(r) ? [{ id: "change", title: "Change it…", icon: "edit", short: "change", keywords: ["edit", "time", "move", "when"], does: { do: "change" } } satisfies ReminderVerb] : []),
    copy(r.text),
    { id: "off", title: timer ? "Cancel the timer" : r.repeat ? "Take it off" : "Done, take it off", icon: timer ? "x" : r.repeat ? "trash" : "check", short: "take off", keywords: GONE, does: { do: "off", reminder: r } },
  ];
}
export const wentVerbs = (w: Went, now: number): ReminderVerb[] => [
  { id: "done", title: "Mark as done", icon: "check", short: "mark as done", keywords: GONE, does: { do: "done", went: w } }, ...laters(w.text, undefined, now, { went: w }), copy(w.text),
];

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A job as the floating launcher sent it, or null when it is not one. */
export function readReminderJob(raw: unknown): ReminderJob | null {
  const j = obj(raw), input = obj(j?.input), r = obj(j?.reminder);
  // Read by the page's own reader, so nothing else gets in.
  const reminder = r ? readReminders({ reminders: [{ ...r, when: r.repeat ?? "Once", nextAt: r.at }] })[0] : undefined;
  if (j?.do === "off") return reminder ? { do: "off", reminder } : null;
  if (j?.do !== "set" || !reminder || !input || input.id !== reminder.id || typeof input.text !== "string") return null;
  return { do: "set", reminder, input };
}

// ---------------------------------------------------------------- where they stand

const FIRST: ReadonlySet<string> = new Set(["calc", "quicklink"]), LAST: ReadonlySet<string> = new Set(["agent", "web", "verb", "typed"]);
/** Asked for by name they lead, under the row that opens the page, as Return did before. Found by a word they follow the first group. `keep`: groups that stay in front. */
export function placeReminders(groups: PaletteGroup[], ask: RemindersAsk | null, items: readonly PaletteItem[], keep = 0): PaletteGroup[] {
  if (!ask || !items.length) return groups;
  const page = ask.list && !ask.words ? groups.flatMap((g) => g.items).find((i) => i.id === PAGE_ID) : undefined;
  const rest = page ? groups.map((g) => ({ ...g, items: g.items.filter((i) => i !== page) })).filter((g) => g.items.length) : groups;
  let at = Math.min(keep, rest.length);
  while (FIRST.has(rest[at]?.kind ?? "")) at++;
  const first = rest[at];
  if (!ask.list && first && !LAST.has(first.kind)) at++;
  return [...rest.slice(0, at), { kind: "view", key: REMINDERS_GROUP_KEY, title: "Reminders", items: [...(page ? [page] : []), ...items] }, ...rest.slice(at)];
}
/** `after`: the row that was selected when this one came late. It keeps its place, so this one stands under its group; null: it was there from the start and leads. */
export function placeNext(groups: PaletteGroup[], item: PaletteItem | null, after: string | null, leads: ReadonlySet<string>): PaletteGroup[] {
  if (!item) return groups;
  let at = 0;
  while (leads.has(groups[at]?.key ?? "")) at++;
  if (after !== null) at = Math.max(at, groups.findIndex((g) => g.items.some((i) => i.id === after)) + 1);
  return [...groups.slice(0, at), { kind: item.kind, key: NEXT_GROUP_KEY, title: "Next", items: [item] }, ...groups.slice(at)];
}
