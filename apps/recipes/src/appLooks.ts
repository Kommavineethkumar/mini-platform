// What Recipes finds out by itself for a routine that waits for a day or a sum in another app: a bill is about to be due, a trip
// is near or over, a birthday is coming, this month's spending passed its budget (docs/design/recipes-app-events.md). No app
// tells of these, because nothing happens in them at that moment: one look an hour reads the app's own list, only while a
// routine that is on waits for it. Which app is asked, what counts, and once for each thing. Pure; the worker does the rest
// (lookHost.ts).
import { APP_LOOKED, RECORD } from "./events";

/** One thing that happened. `key` names it for good, so it starts a routine once: a trip whose days moved is another. */
export interface Seen { key: string; payload: Record<string, string | number> }
interface Look {
  action: string;
  input: Record<string, unknown>;
  find(answer: unknown, day: string): Seen[];
  /** Not before this hour of the person's day. Absent: at any time. */
  from?: number;
  /** It is over when it is seen: what was so before the routine was made is no news to it. */
  over?: true;
}

/** Nothing about a day runs in the middle of the night. */
const MORNING = 8;
/** Mini may have been closed for some days: a trip that ended meanwhile still counts, an old one does not. */
const LATE_DAYS = 7;
const AHEAD_DAYS = 7;
const NAME_MAX = 200;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const rows = (answer: unknown, field: string): Record<string, unknown>[] => { const list = isObj(answer) ? answer[field] : undefined; return Array.isArray(list) ? list.filter(isObj) : []; };
const text = (v: unknown): string => (typeof v === "string" ? v.slice(0, NAME_MAX) : "");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayIn = (v: unknown): string => (typeof v === "string" && DAY.test(v) ? v : "");

/** The person's own calendar day, `n` days on. */
export function dayAt(now: number, n = 0): string {
  const d = new Date(now), at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}
export function addDays(day: string, n: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** A trip of a team that the person is not going on is not theirs. */
const mine = (t: Record<string, unknown>): boolean => !(isObj(t.shared) && t.shared.iGo === false);
const trips = (answer: unknown) => rows(answer, "trips").flatMap((t) => {
  const id = text(t.id), name = text(t.name), start = dayIn(t.from), end = dayIn(t.to) || start;
  return id && name && start && mine(t) ? [{ id, start, end, payload: { tripId: id, title: name, start, end } }] : [];
});
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const LOOKS: Readonly<Record<string, Look>> = {
  "bills.bill.due": {
    action: "bills.upcoming.v1", input: { days: 1 }, from: MORNING,
    find: (answer, day) => rows(answer, "payments").flatMap((p) => {
      const id = text(p.id), title = text(p.name), date = dayIn(p.date);
      return id && title && date && date >= day && date <= addDays(day, 1) ? [{ key: `${id}:${date}`, payload: { billId: id, title, date } }] : [];
    }),
  },
  "keepintouch.birthday.soon": {
    action: "keepintouch.coming.v1", input: { days: AHEAD_DAYS }, from: MORNING,
    find: (answer) => rows(answer, "coming").flatMap((c) => {
      const id = text(c.id), name = text(c.name), date = dayIn(c.date);
      return c.kind === "birthday" && id && name && date ? [{ key: `${id}:${date}`, payload: { personId: id, name, title: text(c.title) || name, date } }] : [];
    }),
  },
  "spending.limit.passed": {
    action: "spending.month.v1", input: { limit: 1 }, over: true,
    find: (answer) => {
      const month = isObj(answer) && typeof answer.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(answer.month) ? answer.month : "";
      if (!isObj(answer) || !month || typeof answer.limit !== "number" || typeof answer.total !== "number" || !(answer.total > answer.limit)) return [];
      // A limit raised since is another line to pass. How much was spent stays in Spending: a step that needs it asks there.
      return [{ key: `${month}:${answer.limit}`, payload: { month, title: `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` } }];
    },
  },
  "trips.trip.soon": {
    action: "trips.list.v1", input: {}, from: MORNING,
    find: (answer, day) => trips(answer).filter((t) => t.start > day && t.start <= addDays(day, AHEAD_DAYS)).map((t) => ({ key: `${t.id}:${t.start}`, payload: t.payload })),
  },
  "trips.trip.ended": {
    action: "trips.list.v1", input: {}, from: MORNING, over: true,
    find: (answer, day) => trips(answer).filter((t) => t.end < day && t.end >= addDays(day, -LATE_DAYS)).map((t) => ({ key: `${t.id}:${t.end}`, payload: t.payload })),
  },
};

/** What to ask for this event, or undefined for one that its app tells of itself. */
export const lookFor = (event: string | undefined): Look | undefined => (event && APP_LOOKED.has(event) ? LOOKS[event] : undefined);
/** Does Recipes look for what this routine waits for: here, or in an app the person made (recordLook.ts)? */
export const isLookedFor = (r: { triggerOnEvent?: string } | null | undefined): boolean => r?.triggerOnEvent === RECORD || lookFor(r?.triggerOnEvent) !== undefined;
/** Is it the time of day for it? */
export const isTime = (look: Pick<Look, "from">, now: number): boolean => new Date(now).getHours() >= (look.from ?? 0);

// ---------------------------------------------------------------- once for each

/** `event-told:<routineId>`: the things that started it, or were there before it, and when each was last seen. */
export interface Told { event: string; seen: Record<string, number> }
const KEEP_MS = 60 * 24 * 60 * 60_000;
const KEEP_MAX = 1000;

/** What is new to this routine, and what to keep. `kept` of another event is of a routine that waited for something else. */
export function newTo(event: string, look: Pick<Look, "over">, found: readonly Seen[], kept: Told | null, now: number): { fresh: Seen[]; told: Told; changed: boolean } {
  const known = kept?.event === event && isObj(kept.seen) ? kept.seen : undefined;
  const first = known === undefined;
  const fresh = found.filter((f) => !Object.hasOwn(known ?? {}, f.key) && !(first && look.over));
  const seen = Object.fromEntries([...Object.entries(known ?? {}).filter(([k, at]) => now - at < KEEP_MS && !found.some((f) => f.key === k)), ...found.map((f) => [f.key, now] as const)].slice(-KEEP_MAX));
  return { fresh, told: { event, seen }, changed: first || fresh.length > 0 };
}
