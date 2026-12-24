// "What fits today" on the Agent's empty screen: at most two things worth asking for, from what the person really has: a meeting
// with people later today, a new receipt in their files, a trip in the next two weeks, a birthday in the next ten days
// (docs/design/agent-ideas.md). Worked out on this device from four read-only look-ups; no model is asked and nothing is sent.
//
// Names and titles may be a stranger's words (an invite, a shared trip, a file that came by mail), so they are only ever shown.
// What a press asks says the day, never the title. Pure.

/** The look-ups, each the app's own read-only action. One is asked only when its app is here. */
export const NOW_LOOKS = { trip: "trips.next.v1", birthday: "keepintouch.coming.v1", meeting: "schedule.events.list.v1", receipt: "files.search.v1" } as const;
export type NowLook = keyof typeof NOW_LOOKS;

export interface IdeaNow {
  /** What it is about. Put away once, it stays away; the same thing next year is another key. */
  key: string;
  icon: string;
  title: string;
  /** "In 6 days", "Today at 3:00 PM". */
  when: string;
  prompt: string;
}

/** At most this many: the row under the message box is a hint, not a list. */
export const NOW_MAX = 2;
const TRIP_DAYS = 14;
const BIRTHDAY_DAYS = 10;
const RECEIPT_DAYS = 14;
const DAY = 86_400_000;

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (o: unknown, key: string): Row[] => (isRow(o) && Array.isArray(o[key]) ? (o[key] as unknown[]).filter(isRow) : []);
/** One line of a name, with nothing in it that could turn the words around it. */
const said = (v: unknown, max: number): string => {
  const all = typeof v === "string" ? [...v.replace(/[\s\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u2069]+/gu, " ").trim()] : [];
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : all.join("");
};
const at = (day: string): Date | undefined => { const d = /^\d{4}-\d\d-\d\d$/.test(day) ? new Date(`${day}T12:00:00`) : undefined; return d && !Number.isNaN(d.getTime()) ? d : undefined; };
const pad = (n: number) => String(n).padStart(2, "0");
export const localDayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const away = (day: string, now: number): number | undefined => { const d = at(day), t = at(localDayOf(now)); return d && t ? Math.round((d.getTime() - t.getTime()) / DAY) : undefined; };
const inDays = (n: number): string => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);
const longDay = (day: string): string => at(day)?.toLocaleDateString(undefined, { day: "numeric", month: "long" }) ?? day;

/** What each look-up is asked. */
export function nowAsks(now: number): Record<NowLook, Row> {
  const today = localDayOf(now);
  return {
    trip: {}, birthday: { days: BIRTHDAY_DAYS }, meeting: { from: today, to: today, limit: 40 },
    // By name alone: no file is opened.
    receipt: { query: "receipt", namesOnly: true, since: now - RECEIPT_DAYS * DAY },
  };
}

interface Found extends IdeaNow { days: number }

function trip(out: unknown, now: number): Found[] {
  const t = isRow(out) && isRow(out.trip) ? out.trip : undefined, from = said(t?.from, 10), name = said(t?.name, 40), days = away(from, now);
  // On the way already is too late to get ready.
  if (!t || !name || days === undefined || days < 1 || days > TRIP_DAYS) return [];
  return [{ key: `trip:${said(t.id, 80) || from}`, icon: "map", title: `Get ready for ${name}`, when: inDays(days), days, prompt: `Get my trip that starts on ${longDay(from)} ready: tell me what is still to book, pack or do before I leave.` }];
}

function birthday(out: unknown, now: number): Found[] {
  return rows(out, "coming").filter((r) => r.kind === "birthday").flatMap((r): Found[] => {
    const day = said(r.date, 10), title = said(r.title, 50), days = away(day, now);
    if (!title || days === undefined || days < 0 || days > BIRTHDAY_DAYS) return [];
    return [{ key: `birthday:${said(r.id, 80)}:${day.slice(0, 4)}`, icon: "users", title: `Be ready for ${title}`, when: inDays(days), days, prompt: `Whose birthday is on ${longDay(day)}? Suggest a gift from what I know about them, and offer to remind me.` }];
  }).slice(0, 1);
}

/** The next meeting today with somebody else in it. One only the person can see comes as a private block, and is not named or offered. */
function meeting(out: unknown, now: number): Found[] {
  for (const e of rows(out, "events")) {
    const start = typeof e.start === "string" ? new Date(e.start).getTime() : Number.NaN;
    if (!(start > now) || localDayOf(start) !== localDayOf(now) || e.busy === true || e.private === true || e.yours === false || !Array.isArray(e.people) || !e.people.length) continue;
    const title = said(e.title, 40), time = new Date(start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return [{ key: `meeting:${said(e.id, 80)}:${localDayOf(start)}`, icon: "cal", title: title ? `Get ready for ${title}` : "Get ready for your next meeting", when: `Today at ${time}`, days: 0, prompt: `Prepare me for my meeting today at ${time}` }];
  }
  return [];
}

const RECEIPT_FILE = /\.(pdf|jpe?g|png|heic|heif|webp)$/i;
function receipt(out: unknown, now: number): Found[] {
  const newest = rows(out, "results").filter((r) => r.kind === "file" && typeof r.path === "string" && RECEIPT_FILE.test(r.path) && typeof r.mtime === "number" && r.mtime > now - RECEIPT_DAYS * DAY)
    .sort((a, b) => Number(b.mtime) - Number(a.mtime))[0];
  const file = said(String(newest?.path ?? "").split("/").at(-1), 40);
  if (!newest || !file) return [];
  const days = away(localDayOf(Number(newest.mtime)), now) ?? 0;
  return [{ key: `receipt:${said(newest.path, 300)}:${newest.mtime}`, icon: "image", title: "Sort a receipt from your files", when: file, days: days > -2 ? 1 : 3, prompt: "Find the newest receipt in my files and sort it into the right apps. Show me the card to check before anything is saved." }];
}

/** What fits today, the nearest first, without what the person put away. `apps` tells what a receipt can go to. */
export function ideasNow(got: Partial<Record<NowLook, unknown>>, { now, hidden = [], sorts = true }: { now: number; hidden?: readonly string[]; /** An app that keeps receipts is here. */ sorts?: boolean }): IdeaNow[] {
  const all = [...meeting(got.meeting, now), ...(sorts ? receipt(got.receipt, now) : []), ...trip(got.trip, now), ...birthday(got.birthday, now)];
  return all.filter((i) => !hidden.includes(i.key)).sort((a, b) => a.days - b.days).slice(0, NOW_MAX).map(({ days: _d, ...i }) => i);
}

// ---------------------------------------------------------------- what the Agent keeps about ideas

/** Kept in the Agent's own store: what was put away, and how often an idea was used, by id. No words of the person's. */
export interface IdeasKept { hidden: string[]; used: Record<string, number> }
const HIDDEN_MAX = 200;
export function asIdeasKept(v: unknown): IdeasKept {
  const o = isRow(v) ? v : {};
  return {
    hidden: Array.isArray(o.hidden) ? o.hidden.filter((x): x is string => typeof x === "string").slice(-HIDDEN_MAX) : [],
    used: isRow(o.used) ? Object.fromEntries(Object.entries(o.used).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > 0).slice(0, 100)) : {},
  };
}
export const hideIdea = (v: unknown, key: string): IdeasKept => { const k = asIdeasKept(v); return { ...k, hidden: [...k.hidden.filter((x) => x !== key), key].slice(-HIDDEN_MAX) }; };
export const showIdea = (v: unknown, key: string): IdeasKept => { const k = asIdeasKept(v); return { ...k, hidden: k.hidden.filter((x) => x !== key) }; };
export const usedIdea = (v: unknown, id: string): IdeasKept => { const k = asIdeasKept(v); return { ...k, used: { ...k.used, [id]: (k.used[id] ?? 0) + 1 } }; };
