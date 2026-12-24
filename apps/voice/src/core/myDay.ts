// "Hear my day" (Labs): a short, plain rundown of today, one line for each thing, each with the way to open it. Pure: the answers of the
// other apps come in as they were given (platform/day.ts asks), are read as untrusted, and what an app did not say is not said here.
//
// The words are for the ear first: short sentences, times as the person's own clock says them, no counts nobody needs.
import { cleanText, type Readable, type Sentence } from "./readAloud";

export type DayApp = "schedule" | "teamboard" | "focus" | "checkin";
export const DAY_APPS: Record<DayApp, { id: string; name: string; icon: string }> = {
  schedule: { id: "dev.mini.schedule", name: "Schedule", icon: "cal" },
  teamboard: { id: "dev.mini.teamboard", name: "Board", icon: "check" },
  focus: { id: "dev.mini.focus", name: "Focus", icon: "clock" },
  checkin: { id: "dev.mini.checkin", name: "Check-ins", icon: "note" },
};
/** What one app said. `waits`: Mini asked the person first. `no`: a rule or the person refused it. `quiet`: it is here and did not answer. Left out: not here. */
export type Answer = { got: unknown } | { waits: true } | { no: true } | { quiet: true };
export type DayAnswers = Partial<Record<DayApp, Answer>>;

/** `fromDay`: Check-ins gathers the day itself; the moment is filled in when it is pressed. */
export interface DayOpen { app: string; view: string; params?: Record<string, unknown>; fromDay?: true }
export interface DayLine { text: string; /** Which app said it; none for the first line. */ app?: DayApp; open?: DayOpen; /** Schedule keeps the title of this event to the person: the page says so once. */ untitled?: true }

const EVENTS = 8, TASKS = 5, TITLE = 120, DAY_LONG = 20 * 3600_000;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const idOf = (v: unknown): string => (typeof v === "string" && /^[\w.:~@-]{1,200}$/.test(v) ? v : "");
const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Somebody else's words as part of a sentence: one line, and no end mark of its own before ours. */
const name = (v: unknown): string => {
  const t = cleanText(v, TITLE * 4).replace(/\s+/g, " ").trim().replace(/[.!?…]+$/, "");
  return t.length > TITLE ? `${t.slice(0, TITLE - 1).replace(/\s+\S*$/, "")}…` : t;
};
function local(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

function events(out: unknown, now: number): { lines: DayLine[]; count: number } {
  const all = rec(out)?.events, app = "schedule" as const, home: DayOpen = { app: DAY_APPS.schedule.id, view: "main" };
  if (!Array.isArray(all)) return { lines: [], count: 0 };
  const today = dayKey(now);
  const mine = all.flatMap((x) => {
    const e = rec(x), start = local(e?.start), end = local(e?.end);
    // What is over is not said, and nor is what Schedule knows is somebody else's.
    if (!e || e.yours === false || start === null || end === null || end <= now || dayKey(start) > today) return [];
    const id = idOf(e.id), day = typeof e.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.day) ? e.day : today;
    // Schedule gives other apps no title of an event only the person can see.
    const title = e.busy === true ? "" : name(e.title);
    const people = Array.isArray(e.people) ? e.people.map(name).filter(Boolean).slice(0, 3) : [];
    return [{ start, end, title, people, open: id ? { ...home, params: { eventId: id, day } } : home }];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  const lines = mine.slice(0, EVENTS).map((e): DayLine => {
    const what = e.title ? `“${e.title}”${e.people.length ? `, with ${list(e.people)}` : ""}` : "an event only you can see";
    const text = e.end - e.start >= DAY_LONG ? `All day: ${what}.` : e.start <= now ? `On now, until ${clock(e.end)}: ${what}.` : `At ${clock(e.start)}: ${what}, until ${clock(e.end)}.`;
    return { text, app, open: e.open, ...(e.title ? {} : { untitled: true as const }) };
  });
  if (mine.length > EVENTS) lines.push({ text: `And ${many(mine.length - EVENTS, "more event")} after that.`, app, open: home });
  return { lines, count: mine.length };
}

function tasks(out: unknown, now: number): { lines: DayLine[]; due: number; late: number } {
  const r = rec(out), board = rec(r?.board), cols = Array.isArray(board?.columns) ? board.columns.map(rec) : [], app = "teamboard" as const;
  const none = { lines: [], due: 0, late: 0 };
  if (!r || !board || !Array.isArray(r.tasks) || !cols.length) return none;
  const done = cols.find((c) => typeof c?.id === "string" && c.id === board.doneColumn)?.id ?? cols.at(-1)?.id, today = dayKey(now);
  const open = r.tasks.flatMap((x) => {
    const t = rec(x), title = name(t?.title), due = typeof t?.due === "string" ? (/^\d{4}-\d{2}-\d{2}/.exec(t.due)?.[0] ?? "") : "";
    if (!t || !title || !due || due > today || t.columnId === done || (typeof t.assignee === "string" && /^(bot|agent):/.test(t.assignee))) return [];
    return [{ title, due, id: idOf(t.id) }];
  }).sort((a, b) => (a.due === today ? 0 : 1) - (b.due === today ? 0 : 1) || a.due.localeCompare(b.due));
  const late = open.filter((t) => t.due < today).length;
  const home: DayOpen = { app: DAY_APPS.teamboard.id, view: "main" };
  const lines = open.slice(0, TASKS).map((t): DayLine => {
    const [y = 0, m = 1, d = 1] = t.due.split("-").map(Number);
    const when = t.due === today ? "Due today" : `Was due ${new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "long", day: "numeric" })}`;
    return { text: `${when}: “${t.title}”.`, app, open: t.id ? { ...home, params: { task: t.id } } : home };
  });
  if (open.length > TASKS) lines.push({ text: `And ${many(open.length - TASKS, "more task")} on your board.`, app, open: home });
  return { lines, due: open.length - late, late };
}

function focus(out: unknown): DayLine[] {
  const r = rec(out), s = rec(r?.session), left = typeof r?.remainingSeconds === "number" ? Math.ceil(r.remainingSeconds / 60) : 0;
  if (!r || left <= 0 || (r.status !== "active" && r.status !== "paused")) return [];
  const title = name(s?.title), about = title ? `“${title}”` : "your focus block";
  return [{ text: r.status === "paused" ? `Paused: ${about}, with ${many(left, "minute")} left.` : `You are in ${title ? `a focus block, ${about}` : "a focus block"}, with ${many(left, "minute")} left.`, app: "focus", open: { app: DAY_APPS.focus.id, view: "main" } }];
}

/** Check-ins says in its widget whether today has one. Somebody who never wrote one is not told that they have not. */
function checkin(out: unknown): DayLine[] {
  return rec(rec(out)?.glance)?.text === "No check-in yet today" ? [{ text: "You have not written today’s check-in yet.", app: "checkin", open: { app: DAY_APPS.checkin.id, view: "main", fromDay: true } }] : [];
}

/** The rundown. With none of the four apps here it is empty, and the page says so. */
export function dayLines(a: DayAnswers, now: number): DayLine[] {
  const got = (k: DayApp) => { const x = a[k]; return x && "got" in x ? x.got : undefined; };
  if (!Object.keys(a).length) return [];
  const ev = events(got("schedule"), now), ta = tasks(got("teamboard"), now);
  const rest = [...ev.lines, ...ta.lines, ...focus(got("focus")), ...checkin(got("checkin"))];
  const date = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const sums = [ev.count ? many(ev.count, "event") : "", ta.due ? `${many(ta.due, "task")} due` : "", ta.late ? `${ta.late} past ${ta.late === 1 ? "its" : "their"} date` : ""].filter(Boolean);
  // An app that is here and gave nothing is named, so that silence is not taken for an empty day.
  const missing = (Object.keys(DAY_APPS) as DayApp[]).flatMap((k): DayLine[] => {
    const x = a[k], home: DayOpen = { app: DAY_APPS[k].id, view: "main" };
    return !x || "got" in x ? [] : "waits" in x ? [{ text: `${DAY_APPS[k].name} waits for your yes in Requests.`, app: k, open: { app: "core", view: "requests" } }] : [{ text: `${DAY_APPS[k].name} ${"no" in x ? "was not allowed to answer" : "did not answer"}.`, app: k, open: home }];
  });
  const first = `It is ${date}. ${sums.length ? `Still to come: ${list(sums)}.` : rest.length ? "Here is what is left." : missing.length ? "" : "Nothing more is planned for today."}`.trim();
  return [{ text: first }, ...rest, ...missing];
}

/** The lines as something to read: one sentence each, so the place in the text is the line on screen. */
export function dayDoc(lines: readonly DayLine[]): Readable {
  const sentences: Sentence[] = lines.map((l) => ({ text: l.text, say: l.text.replace(/[“”]/g, "") }));
  return { sentences, blocks: sentences.map((s, i) => ({ kind: "item", from: i, sentences: [s] })), cut: false, code: false };
}
