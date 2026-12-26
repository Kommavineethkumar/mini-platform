// The Reminders widget (CONTRACT § 3.7), pure: what waits for an answer, then what comes next with how long until then, finished or put off
// in place, and a box that takes a line with its time. The words are the person's own, so every row is private; a glance says only how many
// there are, or how long until the next.
import { daysSaid } from "@mini/types/reminderDays";
import { USUAL, type Came, type LaterTimes } from "./reminderKeep";
import type { Reminder } from "./reminders";

export type Row = Pick<Reminder, "id" | "text" | "when" | "nextAt" | "every" | "daily" | "days" | "repeats" | "timer" | "leftMs">;
export const MAX_ROWS = 6;
const MIN = 60_000, DAY = 1440 * MIN;
const OPEN = { app: "core", view: "reminders" } as const;
export const clip = (s: string, n: number) => { const c = [...s.replace(/\s+/g, " ").trim()]; return c.length > n ? `${c.slice(0, n - 1).join("").trimEnd()}…` : c.join(""); };
/** A timer with no name is kept as "5-minute timer is up", the words for its end. */
export const nameOf = (text: string) => clip(text.replace(/ timer is up$/, " timer"), 80) || "Reminder";

/** "45 sec", "12 min", "2 h 5 min", "3 days": as Mini keeps it from its own clock (`WidgetItem.endsAt`), for one that does not. */
export function untilSaid(ms: number): string {
  if (ms <= 0) return "Now";
  if (ms < MIN) return `${Math.ceil(ms / 1000)} sec`;
  const n = Math.ceil(ms / MIN), d = Math.round(ms / DAY);
  if (ms >= DAY) return d === 1 ? "1 day" : `${d} days`;
  return [n >= 60 ? `${Math.floor(n / 60)} h` : "", n % 60 ? `${n % 60} min` : ""].filter(Boolean).join(" ");
}

const EVERY: Record<string, string> = { m: "minute", h: "hour", d: "day" };
/** The host says "Daily at 09:00"; the time stands beside the row already. */
function repeatsOf(r: Row): string {
  const n = Number.parseInt(r.every ?? "", 10), unit = EVERY[r.every?.slice(-1) ?? ""];
  if (n && unit) return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  return r.repeats ? `Every ${r.repeats}` : r.daily ? `Every ${daysSaid(r.days)}` : /^daily\b/i.test(r.when) ? "Every day" : clip(r.when, 60);
}
const oneTime = (r: Row): boolean => r.when === "Once";
/** Not one that repeats from before Mini kept how: that one can only be taken off, on the Reminders page. */
const known = (r: Row): boolean => oneTime(r) || !!(r.every || r.daily || r.repeats);

const DONE = "platform.reminder.done.v1", MOVE = "platform.reminder.move.v1", TIMER = "platform.timer.change.v1";
const tick = (id: string) => ({ id: DONE, label: "Done", icon: "check", input: { id }, done: "Done" });
/** "09:00", as the person writes it in the settings and as a daily reminder says it. */
const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const later = (id: string, evening: boolean, times: LaterTimes) => [
  { id: MOVE, label: "In an hour", icon: "clock", input: { id, to: "hour" }, done: "Moved" },
  ...(evening ? [{ id: MOVE, label: "This evening", hint: clock(times.evening), icon: "moon", input: { id, to: "evening" }, done: "Moved" }] : []),
  { id: MOVE, label: "Tomorrow morning", hint: clock(times.morning), icon: "sun", input: { id, to: "morning" }, done: "Moved" },
];
export const timerMore = (r: Pick<Row, "id" | "leftMs">) => [
  { id: TIMER, label: "Add a minute", icon: "plus", input: { id: r.id, do: "add", minutes: 1 }, done: "One minute added" },
  r.leftMs === undefined ? { id: TIMER, label: "Pause", icon: "pause", input: { id: r.id, do: "pause" }, done: "Paused" } : { id: TIMER, label: "Resume", icon: "play", input: { id: r.id, do: "resume" }, done: "Running again" },
];
export const byTime = (a: Row, b: Row): number => (a.nextAt ?? Number.MAX_SAFE_INTEGER) - (b.nextAt ?? Number.MAX_SAFE_INTEGER) || a.text.localeCompare(b.text);

/** `evening`: this evening is still ahead where the person is. `times`: when it and tomorrow morning are, to them. */
export function remindersWidget(all: readonly Row[], came: readonly Came[] = [], now = Date.now(), evening = true, times: LaterTimes = USUAL) {
  const add = { id: "platform.reminder.add.v1", label: "Add a reminder", field: "text", when: "when", placeholder: "Call mum at 6", done: "Reminder set" };
  // One that repeats and waits for an answer is one row, with the answer first.
  const waits = [...came].sort((a, b) => b.at - a.at), next = all.filter((r) => !waits.some((c) => c.id === r.id)).sort(byTime);
  const n = waits.length + next.length, base = { title: "Reminders", updatedAt: now, private: true as const, add, footer: { text: "Open Reminders", open: OPEN } };
  if (!n) return { ...base, kind: "empty" as const, empty: { text: "Nothing to remember. Type it here, with a time." }, glance: { text: "None", icon: "bell" } };
  const soon = next.find((r) => r.nextAt !== null)?.nextAt ?? null, near = !waits.length && soon !== null && soon > now && soon - now < DAY ? soon : null;
  const items = [
    ...waits.map((c) => {
      const r = all.find((x) => x.id === c.id && !oneTime(x));
      return {
        id: c.id, title: nameOf(c.text), subtitle: r ? repeatsOf(r) : c.timer ? "Time is up" : "Waits for you", time: c.at, icon: "bell", tint: "accent" as const, private: true as const, open: OPEN,
        action: tick(c.id), more: c.timer ? [{ id: TIMER, label: "Start again", icon: "refresh", input: { id: c.id, do: "again" }, done: "Started again" }] : later(c.id, evening, times),
      };
    }),
    ...next.map((r) => {
      const once = oneTime(r), paused = r.leftMs !== undefined;
      return {
        id: r.id, title: nameOf(r.text), ...(paused ? { subtitle: "Paused", badge: `${untilSaid(r.leftMs ?? 0)} left` } : once || !r.when ? {} : { subtitle: repeatsOf(r) }), icon: r.timer ? "clock" : once ? "bell" : "refresh",
        ...(r.nextAt === null ? {} : { time: r.nextAt, endsAt: Math.round(r.nextAt), badge: untilSaid(r.nextAt - now) }), private: true as const, open: OPEN,
        ...(known(r) ? { action: tick(r.id) } : {}),
        more: !known(r) ? [] : r.timer ? timerMore(r) : [...later(r.id, evening, times), ...(once ? [] : [{ id: MOVE, label: "Skip this one", icon: "right", input: { id: r.id, to: "next" }, done: "Skipped" }])],
      };
    }),
  ].slice(0, MAX_ROWS);
  return {
    ...base, kind: "list" as const, value: n, subtitle: n === 1 ? "reminder" : "reminders", items, ...(near === null ? {} : { endsAt: Math.round(near) }),
    glance: { text: waits.length ? `${waits.length} waiting` : near === null ? `${n} ${n === 1 ? "reminder" : "reminders"}` : `Next in ${untilSaid(near - now)}`, icon: "bell" },
  };
}
