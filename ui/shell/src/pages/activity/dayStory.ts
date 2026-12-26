// A day of the activity log in a few plain sentences, the hours it was made of, and one week beside the week before it (pure,
// unit tested). Everything is counted from what the host tallied (`ActivityTally`): times, apps and numbers, never a guess about
// what somebody meant. Each sentence carries the filter that shows the very events it is about.
import type { ActivityTally } from "@mini/types";
import type { ActorGroup, AppNames } from "../common/actors";
import { clock, plural } from "../common/format";
import { appWords } from "../../state/askWords";
import { listNames } from "./names";
import type { Filter } from "./logic";

export const GROUPS = ["you", "agent", "app", "system"] as const;
export const GROUP_NAME: Record<ActorGroup, string> = { you: "You", agent: "Agents", app: "Apps", system: "Mini" };
export const groupOf = (actor: ActivityTally["actor"]): ActorGroup => (actor === "user" ? "you" : actor === "agent" || actor === "external" ? "agent" : actor === "app" ? "app" : "system");
/** The events of a row that the list shows by itself: look-ups are folded there, so they are not counted here either. */
export const seen = (r: ActivityTally): number => r.count - r.lookUps;
const sum = (rows: readonly ActivityTally[], of: (r: ActivityTally) => number): number => rows.reduce((n, r) => n + of(r), 0);

// ---------------------------------------------------------------- the hours

export interface Hour { hour: number; total: number; by: Record<ActorGroup, number>; denied: number; failed: number }
/** The 24 hours of a day, each with who acted in it. */
export function hoursOf(rows: readonly ActivityTally[]): Hour[] {
  const out = Array.from({ length: 24 }, (_, hour): Hour => ({ hour, total: 0, by: { you: 0, agent: 0, app: 0, system: 0 }, denied: 0, failed: 0 }));
  for (const r of rows) {
    const h = out[r.hour ?? -1], n = seen(r);
    if (!h) continue;
    h.total += n; h.by[groupOf(r.actor)] += n; h.denied += r.denied; h.failed += r.failed;
  }
  return out;
}
/** Who acted, most first in the order of `GROUPS`: "You 5, Agents 3, 1 not allowed". */
export function hourWords(h: Pick<Hour, "by" | "denied" | "failed">): string {
  return [...GROUPS.filter((g) => h.by[g] > 0).map((g) => `${GROUP_NAME[g]} ${h.by[g]}`), ...(h.denied ? [`${h.denied} not allowed`] : []), ...(h.failed ? [`${h.failed} failed`] : [])].join(", ");
}

// ---------------------------------------------------------------- the story

/** What a sentence narrows the list to: the day stays, everything else is set by it. */
export type Narrow = Pick<Filter, "actor" | "app" | "result" | "hours">;
export interface Sentence { id: string; who: ActorGroup | "denied" | "failed"; text: string; narrow: Narrow }
const only = (n: Partial<Narrow>): Narrow => ({ actor: "all", app: "", result: "all", ...n });

/** The apps of these rows by how much was done in each, most first. */
function appsOf(rows: readonly ActivityTally[], count: (r: ActivityTally) => number, names: AppNames): string[] {
  const n = new Map<string, number>();
  for (const r of rows) if (r.appId && count(r) > 0) n.set(r.appId, (n.get(r.appId) ?? 0) + count(r));
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => names[id] ?? appWords(id));
}
const inApps = (apps: readonly string[]): string => (apps.length ? ` in ${listNames(apps)}` : "");
const things = (n: number): string => plural(n, "thing");
const were = (n: number): string => (n === 1 ? "was" : "were");
/** "at 9:04", or "from 9:04 to 10:52". */
function timeWords(first: number, last: number): string {
  const a = clock(first), b = clock(last);
  return a === b ? `at ${a}` : `from ${a} to ${b}`;
}
/** Stretches of the person's day told one by one; the shorter ones are told together. */
const SPANS_TOLD = 2;

/** What the person did, by the stretches of hours next to each other in which they did anything. */
function yours(rows: readonly ActivityTally[], names: AppNames): Sentence[] {
  // An answer to a request is told on its own.
  const did = (r: ActivityTally) => seen(r) - r.decided;
  const mine = rows.filter((r) => r.actor === "user" && did(r) > 0 && r.hour !== undefined);
  const hours = [...new Set(mine.map((r) => r.hour as number))].sort((a, b) => a - b);
  const spans: { from: number; to: number; n: number }[] = [];
  for (const h of hours) {
    const last = spans[spans.length - 1];
    if (last && last.to === h) last.to = h + 1; else spans.push({ from: h, to: h + 1, n: 0 });
  }
  const inside = (s: { from: number; to: number }) => mine.filter((r) => (r.hour as number) >= s.from && (r.hour as number) < s.to);
  for (const s of spans) s.n = sum(inside(s), did);
  const told = [...spans].sort((a, b) => b.n - a.n || a.from - b.from).slice(0, spans.length <= SPANS_TOLD + 1 ? spans.length : SPANS_TOLD).sort((a, b) => a.from - b.from);
  const out = told.map((s): Sentence => {
    const r = inside(s), apps = appsOf(r, did, names);
    const when = timeWords(Math.min(...r.map((x) => x.first)), Math.max(...r.map((x) => x.last)));
    const what = !apps.length ? `did ${things(s.n)} in Mini` : `${sum(r, (x) => x.changes) ? "worked in" : "used"} ${listNames(apps)}`;
    return { id: `you-${s.from}`, who: "you", text: `You ${what} ${when}.`, narrow: only({ actor: "you", hours: [s.from, s.to] }) };
  });
  const rest = spans.filter((s) => !told.includes(s));
  if (rest.length) out.push({ id: "you-rest", who: "you", text: `You were in Mini at ${rest.length} other times of the day too.`, narrow: only({ actor: "you" }) });
  return out;
}

/** The day in sentences: the person, the agents, what went wrong, then what ran by itself. Empty when nothing but look-ups happened. */
export function storyOf(rows: readonly ActivityTally[], names: AppNames): Sentence[] {
  const out = yours(rows, names);
  const agents = rows.filter((r) => groupOf(r.actor) === "agent"), kinds = new Set(agents.map((r) => r.actor));
  // Mini's own agent alone is "The Agent", as everywhere; with a connected one beside it, or alone, the words say which.
  const own = kinds.has("agent"), many = kinds.has("external");
  const name = own && many ? "Agents" : own ? "The Agent" : "Connected agents", actor = own && !many ? "mini-agent" as const : "agent" as const;
  const changes = sum(agents, (r) => r.changes), went = sum(agents, (r) => seen(r) - r.denied - r.failed);
  if (changes) out.push({ id: "agent", who: "agent", text: `${name} made ${plural(changes, "change")}${inApps(appsOf(agents, (r) => r.changes, names))}.`, narrow: only({ actor, result: "changes" }) });
  else if (went > 0) out.push({ id: "agent", who: "agent", text: `${name} did ${things(went)}${inApps(appsOf(agents, (r) => seen(r) - r.denied - r.failed, names))}.`, narrow: only({ actor }) });
  const apps = rows.filter((r) => r.actor === "app"), mini = rows.filter((r) => r.actor === "system");
  // A no the person gave is told with their answers, not as something they tried.
  const no = (g: readonly ActivityTally[], id: string, tried: string, n: Partial<Narrow>) => {
    const d = sum(g, (r) => r.denied - r.refused);
    if (d > 0) out.push({ id, who: "denied", text: `${things(d)} ${tried} ${were(d)} not allowed.`, narrow: only({ result: "denied", ...n }) });
  };
  no(agents, "agent-denied", own && !many ? "the Agent tried" : own ? "agents tried" : "connected agents tried", { actor });
  no(apps, "app-denied", "apps tried", { actor: "app" });
  no(rows.filter((r) => r.actor === "user"), "you-denied", "you tried", { actor: "you" });
  const failed = sum(rows, (r) => r.failed);
  if (failed) out.push({ id: "failed", who: "failed", text: `${things(failed)} did not work${inApps(appsOf(rows, (r) => r.failed, names))}.`, narrow: only({ result: "failed" }) });
  const answers = rows.filter((r) => r.actor === "user"), decided = sum(answers, (r) => r.decided), refused = sum(answers, (r) => r.refused);
  if (decided) out.push({ id: "decided", who: "you", text: `You answered ${plural(decided, "request")}${refused === decided ? (decided === 1 ? " with a no" : ", each with a no") : refused ? `, ${refused} of them with a no` : ""}.`, narrow: only({ actor: "you", result: "answered" }) });
  const ran = (r: ActivityTally) => seen(r) - r.denied - r.failed;
  const appsDid = sum(apps, ran), miniDid = sum(mini, ran);
  if (appsDid) out.push({ id: "app", who: "app", text: `Apps did ${things(appsDid)} by themselves${inApps(appsOf(apps, ran, names))}.`, narrow: only({ actor: "app" }) });
  if (miniDid) out.push({ id: "system", who: "system", text: `Mini did ${things(miniDid)} by itself.`, narrow: only({ actor: "system" }) });
  return out;
}

/** Whether the list shows just what this narrows it to. */
export const isNarrowed = (f: Filter, n: Narrow): boolean => f.actor === n.actor && f.app === n.app && (f.result ?? "all") === (n.result ?? "all") && `${f.hours ?? ""}` === `${n.hours ?? ""}`;

// ---------------------------------------------------------------- one week beside the week before

const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;
/** The last seven days, which the list's "Last 7 days" shows too, and the seven before them. */
export const weekWindows = (now: number): { now: readonly [number, number]; before: readonly [number, number] } => ({ now: [now - WEEK_MS, now], before: [now - 2 * WEEK_MS, now - WEEK_MS] });
/** The log goes back far enough to hold the whole week before. */
export const comparable = (oldest: number | null | undefined, now: number): boolean => typeof oldest === "number" && oldest <= now - 2 * WEEK_MS + DAY_MS / 2;

export interface TrendLine { key: string; now: number; before: number }
/** Each actor group or app with its two counts, the busiest first over both weeks; what neither week has is left out. */
export function trendLines(now: readonly ActivityTally[], before: readonly ActivityTally[], by: (r: ActivityTally) => string | undefined): TrendLine[] {
  const m = new Map<string, TrendLine>();
  const add = (rows: readonly ActivityTally[], side: "now" | "before") => {
    for (const r of rows) {
      const key = by(r), n = seen(r);
      if (!key || !n) continue;
      const l = m.get(key) ?? { key, now: 0, before: 0 };
      l[side] += n;
      m.set(key, l);
    }
  };
  add(now, "now"); add(before, "before");
  return [...m.values()].sort((a, b) => Math.max(b.now, b.before) - Math.max(a.now, a.before) || b.now - a.now || a.key.localeCompare(b.key));
}
/** "6 more", "12 fewer" or "the same". */
export const moreWords = (now: number, before: number): string => (now === before ? "the same" : now > before ? `${(now - before).toLocaleString()} more` : `${(before - now).toLocaleString()} fewer`);
