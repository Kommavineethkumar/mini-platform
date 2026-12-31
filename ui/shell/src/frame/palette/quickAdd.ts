// The launcher's "Add" rows: what `state/quickAdd.ts` read in the typed sentence, as rows that make it on Return. Each row says
// in full what was understood, and only an app that is installed gets one. Pure: the palette runs the row through its own `verb`
// path (an action that shares or deletes asks first), and `quickAddMade.ts` says afterwards what was made.
import * as MINI from "@mini/types/appIds";
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { daysSaid, repeatSaid as saidOfRepeat } from "@mini/types/reminderDays";
import { readByTime, readingAt } from "../../state/byTime";
import type { PaletteItem } from "../../state/rank";
import { titleMatch } from "../../state/rank";
import type { Field, FormValues } from "../../state/schema";
import { dateValue, parsePick, timeValue } from "../../state/snoozePick";
import { FOCUS_LIMITS, addDays, dateOrder, parseQuickAdd, startOfDay, type QuickAdd, type QuickEvent, type QuickReminder } from "../../state/quickAdd";
import type { PaletteGroup } from "./bar";

export const QUICK_GROUP_KEY = "quick:add";
const PREFIX = "quick:";
const EVENT_CREATE = "schedule.event.create.v1", REMINDER_SET = "platform.reminder.set.v1", TASK_CREATE = "teamboard.task.create.v1", FOCUS_START = "focus.session.start.v1";
/** Schedule's shortest event, which its action asks for where a reminder is meant. */
const REMINDER_EVENT_MINUTES = 5;
const MINUTE = 60_000;

export type QuickPart = { label: string; value: string };
/** What the row's `data` holds, beside the `verb` rows' `action` and `input`. */
export interface QuickRow {
  action: ActionInfo;
  input: Record<string, unknown>;
  quick: QuickAdd;
  parts: QuickPart[];
  /** What the confirm step's button says, for an action that asks first. */
  label: string;
  /** Said once it is made. */
  made: string;
  /** Quiet lines under the parts. */
  lines: string[];
  /** Something is missing (a time): Return opens the form instead. */
  ask: boolean;
}
/** What a row's action is given when it runs. A timer starts now, not when its last letter was typed. */
export const quickInput = (r: Pick<QuickRow, "quick" | "input">, now: number): Record<string, unknown> =>
  (r.quick.kind === "reminder" && r.quick.minutes && r.input.at ? { ...r.input, at: new Date(now + r.quick.minutes * MINUTE).toISOString() } : r.input);
export const quickOf = (it: PaletteItem | undefined): QuickRow | null => (it?.id.startsWith(PREFIX) ? (it.data as QuickRow) : null);

/** What Return does, for the foot and the button. */
export const quickVerb = (r: QuickRow): string => (r.ask ? (r.quick.title ? "choose a time" : "fill it in") : r.quick.kind === "reminder" && !r.quick.minutes ? "set it" : r.quick.kind === "focus" || r.quick.kind === "reminder" ? "start it" : "add it");

// ---------------------------------------------------------------- days and times in words

const parts = (f: Intl.DateTimeFormat, t: number): string => f.formatToParts(t)
  // "Fri, Dec 25" beside other commas reads better as "Fri Dec 25".
  .map((p, i, all) => (p.type === "literal" && all[i - 1]?.type === "weekday" && p.value === ", " ? " " : p.value)).join("").replace(/\s/g, " ");
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const dayYearFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const timeSaid = (t: number): string => parts(timeFmt, t);

/** "Today", "Tomorrow, Fri 25 Dec", "Thu 14 Jan 2027": the date is always there, except for today. */
export function daySaid(t: number, now: number): string {
  const today = startOfDay(now), day = startOfDay(t);
  if (day === today) return "Today";
  const date = parts(new Date(t).getFullYear() === new Date(now).getFullYear() ? dayFmt : dayYearFmt, t);
  return day === addDays(today, 1) ? `Tomorrow, ${date}` : date;
}
/** "1:00 to 2:00 PM", "11:30 AM to 1:00 PM", "10:00 PM to 1:00 AM the next day". */
export function rangeSaid(start: number, end: number): string {
  const nextDay = startOfDay(end) > startOfDay(start) ? " the next day" : "";
  const half = (t: number): string | null => { const last = timeFmt.formatToParts(t).at(-1); return last?.type === "dayPeriod" ? last.value : null; };
  const from = timeSaid(start), h = half(start);
  return `${h !== null && h === half(end) && !nextDay ? from.slice(0, from.length - h.length).trimEnd() : from} to ${timeSaid(end)}${nextDay}`;
}
export function lengthSaid(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} hour${h === 1 ? "" : "s"}` : "", m ? `${m} minute${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}
const low = (s: string): string => s.replace(/^(Today|Tomorrow|Every)\b/, (w) => w.toLowerCase());
/** A day and a time inside a sentence: "today at 5:00 PM", "tomorrow, Fri 25 Dec, at 1:00 PM", "Thu 14 Jan at 9:00 AM". */
function whenSaid(t: number, now: number): string {
  const day = daySaid(t, now);
  return `${low(day)}${day.includes(",") ? "," : ""} at ${timeSaid(t)}`;
}
const clip = (s: string, max: number): string => (s.length > max ? `${headOf(s, max - 1).trimEnd()}…` : s);

const UNIT: Record<string, string> = { m: "minute", h: "hour", d: "day" };
function repeatSaid(r: QuickReminder, now: number): string {
  if (!r.repeat) return "";
  if ("daily" in r.repeat) { const [h, m] = r.repeat.daily.split(":").map(Number); const d = new Date(now); return `Every ${daysSaid(r.repeat.days)} at ${timeSaid(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime())}`; }
  if ("repeats" in r.repeat) return saidOfRepeat(r.repeat, r.at, timeSaid) ?? "";
  const [, n = "1", u = "m"] = /^(\d+)([mhd])$/.exec(r.repeat.every) ?? [];
  return Number(n) === 1 ? `Every ${UNIT[u]}` : `Every ${n} ${UNIT[u]}s`;
}

// ---------------------------------------------------------------- one row for each kind

/** What a timer with no name is called (state/quickAdd.ts). */
const TIMER_UP = /^\d+-(?:minute|hour) timer is up$/;

type Find = (id: string) => ActionInfo | undefined;
const takes = (a: ActionInfo, key: string): boolean => !!(a.input as { properties?: Record<string, unknown> } | undefined)?.properties?.[key];
const row = (id: string, title: string, icon: string, data: QuickRow, notes: readonly string[]): PaletteItem =>
  ({ id: PREFIX + id, kind: "verb", title, sub: [notes[0], notes[0] ? "" : `In ${data.action.appName || "Mini"}`].filter(Boolean).join(" "), icon, data });

function eventRow(q: QuickEvent, a: ActionInfo, now: number): PaletteItem {
  const minutes = Math.round((q.end - q.start) / MINUTE), day = daySaid(q.start, now);
  const when = q.needsTime ? `${day}, choose a time` : `${day}, ${rangeSaid(q.start, q.end)}`;
  return row("event", `Add to your calendar: ${clip(q.title, 48)} · ${when}`, "cal", {
    action: a, quick: q, ask: q.needsTime, label: "Add it", lines: q.notes,
    input: { title: q.title.slice(0, 120), date: dateValue(q.start), time: timeValue(q.start), minutes, ...(q.place ? { notes: `Where: ${q.place}` } : {}), ...(q.link ? { link: q.link } : {}) },
    parts: [{ label: "What", value: q.title }, { label: "When", value: when }, { label: "How long", value: lengthSaid(minutes) }, ...(q.place ? [{ label: "Where", value: q.place }] : []), ...(q.link ? [{ label: "Link", value: q.link }] : [])],
    made: `Added “${clip(q.title, 60)}” to your calendar for ${whenSaid(q.start, now)}.`,
  }, q.notes);
}

function reminderRow(q: QuickReminder, find: Find, now: number): PaletteItem | null {
  const set = find(REMINDER_SET), own = set && (q.repeat || takes(set, "at")) ? set : undefined;
  const when = q.repeat && q.needsTime && "daily" in q.repeat ? `Every ${daysSaid(q.repeat.days)}, choose a time` : q.repeat ? repeatSaid(q, now) : q.needsTime ? "Choose a time" : `${daySaid(q.at, now)}, ${timeSaid(q.at)}`;
  const base = { quick: q, ask: q.needsTime || !q.title, label: "Set it", parts: [{ label: "What", value: q.title }, { label: "When", value: when }] };
  if (own && q.minutes) {
    const long = lengthSaid(q.minutes);
    // Unnamed, its words are for the end ("5-minute timer is up"), so the row says only how long it is.
    const named = !TIMER_UP.test(q.title);
    return row("reminder", `Start a timer: ${named ? `${clip(q.title, 48)} · ` : ""}${long}`, "clock", {
      ...base, label: "Start it", action: own, input: { text: q.title, at: new Date(q.at).toISOString(), ...(takes(own, "timer") ? { timer: q.minutes } : {}) }, made: `Timer started: ${named ? `${clip(q.title, 60)}, ` : ""}${long}.`,
      parts: [...(named ? [{ label: "What", value: q.title }] : []), { label: "How long", value: long }, { label: "Until", value: when }],
      lines: [...q.notes, "Counts down in the top bar. Mini tells you when it is up, while it is open."],
    }, [q.notes[0] ?? "Counts down in the top bar"]);
  }
  if (own) {
    const input = !q.repeat ? { text: q.title, at: new Date(q.at).toISOString() }
      : "every" in q.repeat ? { text: q.title, every: q.repeat.every }
      : "repeats" in q.repeat ? { text: q.title, at: new Date(q.at).toISOString(), ...q.repeat, timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }
      : { text: q.title, daily: q.repeat.daily, ...(q.repeat.days ? { days: q.repeat.days } : {}), tzOffsetMinutes: -new Date(now).getTimezoneOffset() };
    return row("reminder", `Remind me: ${clip(q.title, 48) || "say what"} · ${when}`, "bell", {
      ...base, action: own, input, made: `Mini will remind you ${q.repeat ? low(when) : `${/^To/.test(when) ? "" : "on "}${whenSaid(q.at, now)}`}: “${clip(q.title, 60)}”.`,
      lines: [...q.notes, "Mini shows the reminder while it is open."],
    }, [q.notes[0] ?? (q.title ? "Mini shows it while it is open" : "Return asks what it is about")]);
  }
  // Not read yet (the app's own list comes a moment later): saying "calendar" now and "reminder" next would move under the press.
  if (set && set.input === undefined) return null;
  const event = q.repeat ? undefined : find(EVENT_CREATE);
  if (!event) return null;
  return row("reminder", `Add a reminder to your calendar: ${clip(q.title, 40) || "say what"} · ${when}`, "bell", {
    ...base, action: event, input: { title: q.title.slice(0, 120), date: dateValue(q.at), time: timeValue(q.at), minutes: REMINDER_EVENT_MINUTES },
    made: `Added “${clip(q.title, 60)}” to your calendar for ${whenSaid(q.at, now)}.`,
    lines: [...q.notes, `Adds a ${REMINDER_EVENT_MINUTES} minute event. ${event.appName || "Schedule"} tells you just before it starts, if its reminders are on.`],
  }, q.notes);
}

/** The row for one thing to make, or null when no installed app can make it. */
export function quickRow(q: QuickAdd, find: Find, now: number): PaletteItem | null {
  if (q.kind === "reminder") return reminderRow(q, find, now);
  const a = find(q.kind === "event" ? EVENT_CREATE : q.kind === "task" ? TASK_CREATE : FOCUS_START);
  if (!a) return null;
  if (q.kind === "event") return eventRow(q, a, now);
  if (q.kind === "task") {
    const due = q.due === null ? "" : daySaid(q.due, now);
    const who = q.who;
    return row(who ? `task:${who.id}` : "task", `${who ? `Task for ${who.name}` : "Add to the board"}: ${clip(q.title, 48)}${due ? ` · Due ${low(due)}` : ""}`, "kanban", {
      action: a, quick: q, ask: false, label: "Add the task", lines: q.notes,
      input: { title: q.title.slice(0, 200), ...(who ? { assignee: `user:${who.id}` } : {}), ...(q.due === null ? {} : { due: dateValue(q.due) }) },
      parts: [{ label: "What", value: q.title }, ...(who ? [{ label: "For", value: who.name }] : []), { label: "Due", value: due || "No day" }],
      made: `Added “${clip(q.title, 60)}” to the board${who ? ` for ${who.name}` : ""}${due ? `, due ${low(due)}` : ""}.`,
    }, q.notes);
  }
  const long = lengthSaid(q.minutes);
  return row("focus", `Start a focus block: ${q.title ? `${clip(q.title, 48)} · ` : ""}${long}`, "clock", {
    action: a, quick: q, ask: false, label: "Start it", lines: [...q.notes, "Starts now."],
    input: { ...(q.title ? { title: q.title } : {}), minutes: q.minutes },
    parts: [...(q.title ? [{ label: "What", value: q.title }] : []), { label: "How long", value: long }],
    made: `Focus block started: ${q.title ? `${clip(q.title, 60)}, ` : ""}${long}.`,
  }, q.notes);
}

/** "Remind me tomorrow at 5pm" says when and not what. The row keeps the time and Return asks for the words. */
function unnamedReminder(typed: string, now: number, order: ReturnType<typeof dateOrder>): QuickReminder | null {
  if (!/^\s*(?:please\s+)?(?:remind\s+me|set\s+(?:me\s+)?(?:a\s+|another\s+)?reminder)\s+\S/i.test(typed)) return null;
  const q = parseQuickAdd(`${typed.trim().replace(/(?:\s+(?:to|about|that))?[\s.,]*$/i, "")} to x`, { now, order });
  return q?.kind === "reminder" && q.title === "X" && (!q.needsTime || q.notes.length) ? { ...q, title: "" } : null;
}

let order: ReturnType<typeof dateOrder> | null = null;
/**
 * What the typed words ask to make, as at most two rows. A sentence with a time that does not say which it is ("call Sam at 5pm")
 * is an event first, with the reminder under it.
 */
export function quickAddItems(typed: string, actions: readonly ActionInfo[], now: number): PaletteItem[] {
  const find: Find = (id) => actions.find((a) => a.id === id);
  if (!find(EVENT_CREATE) && !find(REMINDER_SET) && !find(TASK_CREATE) && !find(FOCUS_START)) return [];
  // "tasks due friday" asks for the ones that are; "send invoice by friday" makes one.
  if (/^\s*(?:\S+\s+){0,2}tasks\b/i.test(typed) && readByTime(typed, readingAt(now))) return [];
  order ??= dateOrder();
  const q = parseQuickAdd(typed, { now, order }) ?? unnamedReminder(typed, now, order);
  if (!q) return [];
  const rows = [quickRow(q, find, now)];
  const set = find(REMINDER_SET);
  if (q.kind === "event" && !q.said && !q.needsTime && set && takes(set, "at")) {
    rows.push(quickRow({ kind: "reminder", title: q.place ? `${q.title} (${q.place})` : q.title, at: q.start, needsTime: false, repeat: null, notes: q.notes }, find, now));
  }
  return rows.filter((r): r is PaletteItem => r !== null);
}

const LEADING: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/**
 * The rows lead the list, after an answer and after anything the words name by its title: a command, an app or a note called
 * what was typed stays first. `keep`: how many groups lead whatever they hold (an alias). The plain "Add a board task" row goes
 * when there is one that knows the day.
 */
export function placeQuickAdd(groups: PaletteGroup[], items: PaletteItem[], typed: string, keep = 0): PaletteGroup[] {
  if (!items.length) return groups;
  const rest = items.some((i) => i.id.startsWith(`${PREFIX}task`)) ? groups.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== "verb:task" && i.id !== `typed:launch:${MINI.teamboard}/add`) })).filter((g) => g.items.length) : groups;
  let at = Math.min(keep, rest.length);
  rest.forEach((g, i) => {
    if (i < keep) return;
    if (LEADING.has(g.kind)) { if (at === i) at = i + 1; }
    else if (g.kind !== "typed" && g.kind !== "verb" && g.kind !== "agent" && g.kind !== "web" && g.items.some((x) => titleMatch(typed, x.title) >= 2)) at = i + 1;
  });
  return [...rest.slice(0, at), { kind: "verb", key: QUICK_GROUP_KEY, title: "Add", items }, ...rest.slice(at)];
}

// ---------------------------------------------------------------- the same thing, changed first

const field = (key: string, label: string, more: Partial<Field> = {}): Field => ({ key, label, type: "string", required: true, ...more });
const DAY = { format: "mini-day" }, TIME = { format: "mini-time" };

/** The parts as a form in plain words, filled in with what was understood. */
export function quickForm(q: QuickAdd): { fields: Field[]; values: FormValues } {
  const what = field("what", "What");
  const at = (t: number, needs: boolean) => ({ day: dateValue(t), time: needs ? "" : timeValue(t) });
  switch (q.kind) {
    case "event": return {
      fields: [what, field("day", "Day", DAY), field("time", "Starts at", TIME), field("minutes", "Minutes", { type: "integer", min: 5, max: 1440 }), field("place", "Where", { required: false })],
      values: { what: q.title, ...at(q.start, q.needsTime), minutes: String(Math.round((q.end - q.start) / MINUTE)), place: q.place },
    };
    case "reminder": {
      if (q.minutes) return { fields: [what, field("minutes", "Minutes", { type: "integer", min: 1, max: 1440 })], values: { what: q.title, minutes: String(q.minutes) } };
      if (q.repeat && "every" in q.repeat) return { fields: [what, field("every", "How often", { description: "A number and m, h or d: 30m, 2h or 1d." })], values: { what: q.title, every: q.repeat.every } };
      if (q.repeat && "daily" in q.repeat) return { fields: [what, field("time", `Every ${daysSaid(q.repeat.days)} at`, TIME)], values: { what: q.title, time: q.needsTime ? "" : q.repeat.daily } };
      return { fields: [what, field("day", q.repeat ? `Every ${q.repeat.repeats} from` : "Day", DAY), field("time", "Time", TIME)], values: { what: q.title, ...at(q.at, q.needsTime) } };
    }
    case "task": return { fields: [what, field("due", "Due", { ...DAY, required: false })], values: { what: q.title, due: q.due === null ? "" : dateValue(q.due) } };
    case "focus": return { fields: [field("what", "What", { required: false }), field("minutes", "Minutes", { type: "integer", min: FOCUS_LIMITS.min, max: FOCUS_LIMITS.max })], values: { what: q.title, minutes: String(q.minutes) } };
  }
}

/** What the form holds, as the thing to make; or one sentence for why it cannot be made. */
export function quickFromForm(q: QuickAdd, v: Record<string, unknown>, now: number): QuickAdd | string {
  const title = String(v.what ?? "").trim(), notes: string[] = [];
  if (!title && q.kind !== "focus") return "Say what it is.";
  const moment = (): number | string => {
    const t = parsePick(String(v.day ?? ""), String(v.time ?? ""));
    return t === null ? "Choose a day and a time." : t <= now - MINUTE ? "That time has already passed. Pick a later one." : t > addDays(now, 365) ? "Pick a day within a year." : t;
  };
  switch (q.kind) {
    case "event": { const t = moment(); return typeof t === "string" ? t : { ...q, title, notes, start: t, end: t + Number(v.minutes) * MINUTE, needsTime: false, place: String(v.place ?? "").trim() }; }
    case "reminder": {
      if (q.minutes) { const minutes = Number(v.minutes); return { ...q, title, notes, minutes, at: now + minutes * MINUTE }; }
      if (q.repeat && "every" in q.repeat) { const every = String(v.every).trim().toLowerCase(); return /^[1-9]\d{0,3}[mhd]$/.test(every) ? { ...q, title, notes, repeat: { every } } : "Say how often as a number and m, h or d, such as 30m or 2h."; }
      if (q.repeat && "daily" in q.repeat) return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v.time)) ? { ...q, title, notes, needsTime: false, repeat: { ...q.repeat, daily: String(v.time) } } : "Choose a time.";
      const t = moment();
      if (typeof t === "string") return t;
      // Another day picked is another day of the month; left alone, the 31st stays the last day.
      const repeat = q.repeat && new Date(t).getDate() !== new Date(q.at).getDate() ? { ...q.repeat, day: new Date(t).getDate() } : q.repeat;
      return { ...q, title, notes, at: t, needsTime: false, repeat };
    }
    case "task": { const due = v.due ? parsePick(String(v.due), "00:00") : null; return v.due && due === null ? "Choose a day, or leave it empty." : { ...q, title, notes, due }; }
    case "focus": return { ...q, title, notes, minutes: Number(v.minutes) };
  }
}
