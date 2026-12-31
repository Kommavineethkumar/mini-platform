// Activity (A5) logic: heat grid layout, summary numbers, filters, export (pure, unit tested).
import type { ActivityEvent } from "@mini/types";
import { redactSecrets } from "../common/redact";
import { actorGroup, actorLabel, type ActorGroup, type AppNames } from "../common/actors";
import { isMiniAppId } from "@mini/types/appNames";
import { appWords } from "../../state/askWords";
import { intentOne } from "../../state/intents";
import { summaryShown } from "../../state/summaryShown";
import { REMINDER_FIRE } from "../../state/reminderTimersModel";
import { numbersMasked } from "../../state/stainNumber";
import { detailMasked, linesMasked } from "../../state/trustModel";
import { dayOf, dayStart, stepDay } from "./day";
import { plainCall } from "./plainCalls";
import { resultMatches, type ResultFilter } from "./views";

export interface Stats { days: { date: string; count: number }[]; totals?: Record<string, number>; /** The days are this computer's own (a host that can also tell of one day). */ local?: boolean }

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Monday = 0 ... Sunday = 6, for an ISO date (YYYY-MM-DD) read as a calendar day. */
export function weekdayIndex(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay(); // 0 = Sunday
  return (wd + 6) % 7;
}

/** Counts per day, padded in front so the first column starts on a Monday and each column is one week. */
export function heatDays(days: Stats["days"]): number[] {
  if (!days.length) return [];
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const pad = weekdayIndex(sorted[0].date);
  return [...Array<number>(pad).fill(0), ...sorted.map((d) => d.count)];
}

/** What each cell of `heatDays` says when pointed at: "Thu, 24 Dec 2026: 25 actions". The cells that only fill the first week say nothing. */
export function heatTitles(days: Stats["days"]): string[] {
  if (!days.length) return [];
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  // A calendar day, not a moment: written in UTC, so no time zone moves it to the day before.
  const day = new Intl.DateTimeFormat([], { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const words = (d: Stats["days"][number]) => `${day.format(new Date(`${d.date}T00:00:00Z`))}: ${d.count === 0 ? "no actions" : d.count === 1 ? "1 action" : `${d.count.toLocaleString()} actions`}`;
  return [...Array<string>(weekdayIndex(sorted[0].date)).fill(""), ...sorted.map(words)];
}

/** "Tuesday" when Tuesdays carry the most actions (weekdays only, as in A5). */
export function busiestWeekday(days: Stats["days"]): string | undefined {
  const sums = Array<number>(7).fill(0);
  for (const d of days) sums[weekdayIndex(d.date)] += d.count;
  const max = Math.max(...sums.slice(0, 5));
  return max > 0 ? WEEKDAYS[sums.indexOf(max)] : undefined;
}

export interface Summary { actions: number; allowed: number; denied: number; runs: number }

/** Totals from the host when it reports them, otherwise derived from the loaded events. */
export function summarize(stats: Stats | undefined, events: readonly ActivityEvent[]): Summary {
  const t = stats?.totals ?? {};
  const decided = events.filter((e) => e.kind === "request.decided" || e.detail?.decision !== undefined);
  const deniedEv = decided.filter((e) => e.result === "denied" || e.detail?.decision === "deny").length;
  const actions = t.actions ?? t.total ?? (stats ? stats.days.reduce((a, d) => a + d.count, 0) : events.length);
  const allowed = t.allowed ?? t.grantsAllowed ?? decided.length - deniedEv;
  const denied = t.denied ?? t.grantsDenied ?? deniedEv;
  const runs = t.runs ?? new Set(events.map((e) => e.task).filter(Boolean)).size;
  return { actions, allowed, denied, runs };
}

/**
 * A read made in the person's own name that went through: what the search bar asks each app while they type, a list a page
 * loads. It changed nothing and nobody pressed it, and one search leaves a dozen, so the list folds these away until asked.
 * A read that failed or was refused stays, and so does every read an agent or an app made.
 */
export function isLookUp(e: ActivityEvent): boolean {
  return e.kind === "action.invoke" && e.actor.kind === "user" && e.result === "ok" && (e.detail as { sideEffect?: unknown } | undefined)?.sideEffect === "none";
}

/** Something that happened without the person: done by an agent, an app or Mini, after `from`. Housekeeping is not news either. */
export const isNews = (e: ActivityEvent, from: number): boolean => e.at > from && e.actor.kind !== "user" && !isLookUp(e) && e.kind !== "retention.sweep";

/** How far apart two of the same may be and still be one line: longer than that, they are two occasions. */
export const SAME_WITHIN_MS = 10 * 60_000;
/** How many times a line stands for, when the first of them was, and the workspaces they were in, which a row does not say. */
export interface Repeat { times: number; since: number; workspaces: readonly string[] }
/**
 * The same thing done again and again, with nothing in between, as one line: the newest, with how often. Only what went through folds;
 * what failed, was refused or was decided is a line of its own. `line`: the words a row shows, so nothing that reads differently folds.
 */
export function foldRepeats(events: readonly ActivityEvent[], line: (e: ActivityEvent) => string): { rows: ActivityEvent[]; repeats: ReadonlyMap<string, Repeat> } {
  const rows: ActivityEvent[] = [], repeats = new Map<string, Repeat>();
  let last = "", before: ActivityEvent | undefined;
  for (const e of events) {
    const key = e.result === "ok" && e.kind !== "request.decided" && e.detail?.decision === undefined ? [e.kind, e.action, e.appId, e.task, JSON.stringify(e.actor), line(e)].join("\0") : "";
    const head = rows[rows.length - 1];
    if (key && head && before && key === last && before.at - e.at <= SAME_WITHIN_MS) {
      const so = repeats.get(head.id), where = e.context?.workspace, places = so?.workspaces ?? (head.context?.workspace ? [head.context.workspace] : []);
      repeats.set(head.id, { times: (so?.times ?? 1) + 1, since: e.at, workspaces: where && !places.includes(where) ? [...places, where] : places });
    }
    else rows.push(e);
    last = key; before = e;
  }
  return { rows, repeats };
}

/** The apps with the most events in the range, busiest first, with each one's share of the busiest (0 to 1). */
export function mostActive(events: readonly ActivityEvent[], range: RangeKey, max = 4, now = Date.now()): { appId: string; count: number; share: number }[] {
  const since = sinceFor(range, now);
  const counts = new Map<string, number>();
  for (const e of events) if (e.appId && e.at >= since) counts.set(e.appId, (counts.get(e.appId) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
  return top.map(([appId, count]) => ({ appId, count, share: count / (top[0]?.[1] ?? 1) }));
}

// ---------------------------------------------------------------- filters

/**
 * Who a row is from (AGT-56): a coarse group, Mini's own agent alone (`mini-agent`), or one external agent by id (`ext:<id>`).
 * `agent` still means every agent, built-in and external, for links made before the split.
 */
export type ActorFilter = "all" | ActorGroup | "mini-agent" | `ext:${string}`;

/** The external agents in the log and the connected list, by id, each named once (the newest name wins), sorted by name. */
export function externalAgents(events: readonly ActivityEvent[], connected: readonly { id: string; name: string }[] = []): { id: string; name: string }[] {
  const byId = new Map<string, { name: string; at: number }>();
  for (const a of connected) byId.set(a.id, { name: a.name, at: Number.POSITIVE_INFINITY });
  for (const e of events) {
    if (e.actor.kind !== "external") continue;
    const had = byId.get(e.actor.agentId);
    if (!had || (had.at !== Number.POSITIVE_INFINITY && e.at > had.at)) byId.set(e.actor.agentId, { name: e.actor.name || "External agent", at: e.at });
  }
  return [...byId].map(([id, v]) => ({ id, name: v.name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The Who choices: Anyone, You, Mini's agent, each external agent by name, Apps, Mini. Two agents with one name show their id. */
export function whoOptions(agents: readonly { id: string; name: string }[]): { value: ActorFilter; label: string }[] {
  const dup = (n: string) => agents.filter((a) => a.name === n).length > 1;
  return [
    { value: "all", label: "Anyone" },
    { value: "you", label: "You" },
    { value: "mini-agent", label: "Mini's agent" },
    ...agents.map((a) => ({ value: `ext:${a.id}` as ActorFilter, label: dup(a.name) ? `${a.name} (${a.id})` : a.name })),
    { value: "app", label: "Apps" },
    { value: "system", label: "Mini" },
  ];
}


/** A route's `who` param, when it is one this filter knows. */
export function readWho(v: unknown): ActorFilter | undefined {
  if (typeof v !== "string") return undefined;
  if (v === "all" || v === "you" || v === "agent" || v === "app" || v === "system" || v === "mini-agent") return v;
  return v.startsWith("ext:") && v.length > 4 ? (v as ActorFilter) : undefined;
}

export function actorMatches(actor: ActivityEvent["actor"], f: ActorFilter): boolean {
  if (f === "all") return true;
  if (f === "mini-agent") return actor.kind === "agent";
  if (f.startsWith("ext:")) return actor.kind === "external" && actor.agentId === f.slice(4);
  return actorGroup(actor) === f;
}
/** `day:2026-12-24` is that one day, midnight to midnight on this computer's clock. */
export type RangeKey = "today" | "7d" | "30d" | "90d" | `day:${string}`;

export function sinceFor(range: RangeKey, now = Date.now()): number {
  const day = dayOf(range);
  if (day) return dayStart(day);
  if (range === "today") { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
  return now - (range === "7d" ? 7 : range === "30d" ? 30 : 90) * 86_400_000;
}

/** `hours`: with one day picked, only from the first hour until the second (`[9, 11]`: 9:00 until 11:00). */
export interface Filter { actor: ActorFilter; app: string; q: string; range: RangeKey; /** One of the quick filters (views.ts). */ result?: ResultFilter; hours?: readonly [number, number]; /** Apps whose events are left out. */ without?: readonly string[]; /** Only what happened without the person after this time (`isNews`, seen.ts). */ after?: number }

/** From when until when (left out) a filter looks; `until` is not set where the present is the end. */
export function boundsOf(f: Pick<Filter, "range" | "hours" | "after">, now = Date.now()): { since: number; until?: number } {
  const day = dayOf(f.range);
  if (!day) return { since: Math.max(sinceFor(f.range, now), f.after === undefined ? 0 : f.after + 1) };
  return f.hours ? { since: dayStart(day, f.hours[0]), until: dayStart(day, f.hours[1]) } : { since: dayStart(day), until: dayStart(stepDay(day, 1)) };
}

/**
 * Round two hundred and ninety-two: the words the search reads for an event, worked out once per event and kept beside it (an event
 * in the log is never changed, and a read of the log gives new objects for what it read). Each key typed in the search read every
 * loaded event's detail through `redactSecrets`, `detailMasked` and two `JSON.stringify`s again: about 20 ms a key for 1,000 events.
 * Kept in a `WeakMap`, so an event no longer loaded takes its words with it; nothing is read until a search asks.
 */
const searchWords = new WeakMap<ActivityEvent, string>();
function wordsOf(e: ActivityEvent): string {
  let hay = searchWords.get(e);
  if (hay === undefined) {
    // The log as written first, so a person typing a number's full digits still finds its row (shown masked); then the line and
    // the Detail as shown, so words copied from the screen ("•••• 4242") find it too (round two hundred and sixty-six). The
    // plain line too: "Read a file" or "Reminder: Tea" is not in the log as written.
    hay = [e.summary, e.action, e.kind, e.appId, e.task, JSON.stringify(redactSecrets(e.detail ?? {})), eventSummaryShown(e), eventLine(e, {}), eventDetailShown(e)].join(" ").toLowerCase();
    searchWords.set(e, hay);
  }
  return hay;
}

/** Whether a search for these words, as they stand, finds the event. */
export const finds = (e: ActivityEvent, words: string): boolean => wordsOf(e).includes(words.trim().toLowerCase());
/** These words as they stand, one after the other: how "More like this" asks, and a person who puts a line in quotation marks. */
export const exactly = (words: string): string => (/\s/.test(words.trim()) ? `"${words.trim()}"` : words.trim());
/** How a search asks an event's words: for each word, in any order and place, or for what stands between quotation marks as it stands. Null: for nothing. */
export function searchOf(q: string): ((hay: string) => boolean) | null {
  const typed = q.trim().toLowerCase(), quoted = /^["“”](.+?)["“”]?$/.exec(typed)?.[1]?.trim(), words = typed.split(/\s+/);
  if (!typed) return null;
  if (quoted || words.length === 1) return (hay) => hay.includes(quoted ?? typed);
  // Beside another word, a number or a short word is a word of its own: "reminder 14" is not every reminder with a 14 in its id.
  const asks = words.map((w) => (/^(?:\d+|[\p{L}\p{N}]{1,2})$/u.test(w) ? new RegExp(`(?<![\\p{L}\\p{N}_])${w}(?![\\p{L}\\p{N}_])`, "u") : w));
  return (hay) => hay.includes(typed) || asks.every((a) => (typeof a === "string" ? hay.includes(a) : a.test(hay)));
}

export function applyFilter(events: readonly ActivityEvent[], f: Filter, now = Date.now()): ActivityEvent[] {
  const { since, until } = boundsOf(f, now);
  const search = searchOf(f.q);
  return events.filter((e) => {
    if (e.at < since || (until !== undefined && e.at >= until)) return false;
    if (f.after !== undefined && !isNews(e, f.after)) return false;
    if (!actorMatches(e.actor, f.actor)) return false;
    if (f.app && e.appId !== f.app) return false;
    if (f.without?.length && f.without.some((app) => e.appId === app || (e.actor.kind === "app" && e.actor.appId === app))) return false;
    if (f.result && !resultMatches(e, f.result)) return false;
    if (search && !search(wordsOf(e))) return false;
    return true;
  });
}

// ---------------------------------------------------------------- what the page holds

/** True when `a` comes before `b` in the log's own order: newest first, and by id, highest first, at the same time. */
export function isNewer(a: Pick<ActivityEvent, "at" | "id">, b: Pick<ActivityEvent, "at" | "id">): boolean {
  return a.at > b.at || (a.at === b.at && a.id > b.id);
}
const newestFirst = (a: ActivityEvent, b: ActivityEvent) => (isNewer(a, b) ? -1 : isNewer(b, a) ? 1 : 0);

/**
 * Round two hundred and ninety-five: the events the page holds with a read of the log merged in, by id, newest first, each once.
 * An event the read brought takes the place of the one held under its id (so an event the host changed in place shows its new
 * words, and its cells are drawn again), and every held event the read did not bring stays, with the very object it had, so its
 * cells are not drawn again. Before, a new event re-read the log's newest 60 and dropped the event pushed out of them from the
 * list. `held` itself comes back when the read changes nothing. Pure.
 */
export function mergeEvents(held: readonly ActivityEvent[], read: readonly ActivityEvent[]): readonly ActivityEvent[] {
  if (!read.length) return held;
  const fresh = new Map<string, ActivityEvent>();
  for (const e of read) fresh.set(e.id, e);
  let changed = false;
  const out: ActivityEvent[] = [];
  for (const e of held) {
    const f = fresh.get(e.id);
    if (f === undefined) { out.push(e); continue; }
    if (f !== e) changed = true;
    out.push(f);
    fresh.delete(e.id);
  }
  if (fresh.size) { changed = true; out.push(...fresh.values()); }
  return changed ? out.sort(newestFirst) : held;
}

/**
 * Round two hundred and ninety-five: when a read of the log's newest `limit` came back full and every event in it is newer than
 * every event held, more events may have arrived than one read brings (the person scrolled down, then more than 60 landed), so
 * the list would skip the ones between. This is the oldest event of that read, from which the page reads on until it meets what
 * it holds; nothing when the read meets what is held already.
 */
export function headGapFrom(held: readonly ActivityEvent[], read: readonly ActivityEvent[], limit: number): ActivityEvent | undefined {
  const newestHeld = held[0];
  if (!newestHeld || read.length < limit) return undefined;
  let oldest = read[0];
  for (const e of read) if (oldest && isNewer(oldest, e)) oldest = e;
  return oldest && isNewer(oldest, newestHeld) ? oldest : undefined;
}

/**
 * Round two hundred and ninety-five: a read of the log from `from` on (older than it) has met what the page holds, so the gap
 * behind `from` is filled: the read was short, or it reached back to a held event older than `from`.
 */
export function gapFilled(held: readonly ActivityEvent[], from: ActivityEvent, read: readonly ActivityEvent[], limit: number): boolean {
  const last = read[read.length - 1];
  if (!last || read.length < limit) return true;
  return held.some((e) => isNewer(from, e) && !isNewer(last, e));
}

/** Round two hundred and ninety-five: the most reads one gap is filled with (60 events each), so a fill always ends. */
export const GAP_READS_MAX = 50;

// ---------------------------------------------------------------- display

export function resultView(e: ActivityEvent): { text: string; kind: "ok" | "danger" | "progress" | "neutral" | "warn" } {
  const d = e.detail?.decision as string | undefined;
  if (d === "allow_once") return { text: "Allowed once", kind: "ok" };
  if (d === "allow_task") return { text: "Allowed for the task", kind: "ok" };
  if (d === "allow_task_site") return { text: "Allowed on the site for the task", kind: "ok" };
  if (d === "answer") return { text: "Answered", kind: "ok" };
  if (d === "allow_always") return { text: typeof e.detail?.endsAt === "number" ? "Allowed for a while" : "Always allowed", kind: "ok" };
  if (d === "deny") return { text: "Not allowed", kind: "danger" };
  switch (e.result) {
    case "ok": return { text: "Done", kind: "ok" };
    case "denied": return { text: "Not allowed", kind: "danger" };
    // The log says what happened then: a request was asked. Whether it still waits is the Requests page's to say.
    case "pending": return e.kind === "request.created" ? { text: "Asked", kind: "neutral" } : { text: "Waiting", kind: "progress" };
    default: return { text: "Failed", kind: "danger" };
  }
}

/**
 * Round two hundred and twenty-seven: an event's line as the list, its title and the sheet's heading show it. A request's
 * (`request.created`, `request.decided`, …) names the request by its summary, so a card or routing number in it is masked
 * (../../state/summaryShown.ts). Round two hundred and thirty-three: every other event's line is masked the same way (an
 * action's or a capability's summary can name a card too). The search, Export JSON and the sheet's Detail are as the log
 * holds them: what is exported is the person's own log.
 */
export function eventSummaryShown(e: Pick<ActivityEvent, "kind" | "summary">): string {
  return summaryShown(typeof e.summary === "string" ? e.summary : "");
}

/** The name the host starts a line with (mini-contract `Actor::label`): the app's or run's id, "You", or the agent's own name. */
function lineActor(actor: ActivityEvent["actor"]): string {
  switch (actor.kind) {
    case "user": return "You";
    case "app": return actor.appId;
    case "agent": return `Agent (${actor.runId})`;
    case "external": return actor.name;
    case "system": return "Mini";
  }
}

/**
 * What happened, without who did it: the list's What column and the sheet's heading stand beside a Who, so a line the host wrote
 * as "You: Create a note" or "dev.mini.notes used files.read" reads "Create a note" and "Used files.read" there. Any other line
 * is shown as it is. The search and the export keep the whole line.
 */
export function eventWhatShown(e: Pick<ActivityEvent, "kind" | "summary" | "actor">): string {
  const line = typeof e.summary === "string" ? e.summary : "";
  const who = lineActor(e.actor);
  if (who && line.startsWith(`${who}: `) && line.length > who.length + 2) return summaryShown(line.slice(who.length + 2));
  if (who && line.startsWith(`${who} used `)) return summaryShown(`U${line.slice(who.length + 2)}`);
  return eventSummaryShown(e);
}

/**
 * Round two hundred and sixty-six: the sheet's Detail as it shows it, the log's detail with secrets hidden (`redactSecrets`)
 * and each card or routing number in a value masked (../../state/trustModel.ts `detailMasked`, as the Requests page's and the
 * review dialog's Detail are): `"card": "•••• 4242"`. Only for what is shown: the search reads the log as written too, and
 * Export JSON keeps it as written, since what is exported is the person's own log.
 */
export function eventDetailShown(e: Pick<ActivityEvent, "detail">): string {
  return JSON.stringify(detailMasked(redactSecrets(e.detail ?? {})), null, 2);
}

/**
 * Round two hundred and sixty-six: a failed row's "Why it did not work" card as the sheet shows it (Labs: Pre-mended). Its
 * lead sentence and Details can be the host's or the app's own words from the log, so each card or routing number in them is
 * masked as the Detail's are; what is safe and what to do are Mini's own words and stay. Pure: the record is not changed.
 */
export function whyShown<T extends { happened: string; details?: string }>(w: T): T {
  return { ...w, happened: numbersMasked(w.happened), ...(w.details === undefined ? {} : { details: linesMasked(w.details) }) };
}

/**
 * Round two hundred and sixty-six: a `mini call` line as Show calls shows it, in the list and on the sheet. The line is
 * written from the action's own input schema as placeholders, never from what the call was given, so it holds a card or
 * routing number only where an app's own ids or choices do; such a number is masked all the same, as every Activity line is.
 * Copy still copies the line as written, since it is a command to run and holds nothing the call was given.
 */
export const callLineShown = (line: string): string => numbersMasked(line);

/**
 * An event's line in plain words: the app is named by its name, not its id, and is left out where the Who column says it already
 * ("dev.mini.browser: Read Dashboard widgets" by Browser reads "Read Dashboard widgets"); where an app was installed is said by
 * the workspace's name. Only for what is shown: the search and Export JSON keep the log's own line.
 */
export function eventLine(e: Pick<ActivityEvent, "kind" | "summary" | "actor"> & { action?: string | null; appId?: string | null; result?: string }, apps: AppNames, workspaceName: (id: string) => string | undefined = () => undefined): string {
  if (e.kind === "retention.sweep") return "Cleared old records";
  // "Scheduled run of Tea (Every 6 minutes) finished": the host keeps a reminder as a schedule, and how long it waits is not how often it comes.
  const reminded = e.kind === "schedule.run" && e.action === REMINDER_FIRE ? /^(?:Scheduled run|Run now|Run) of (.+) \([^()]*\) finished$/.exec(e.summary)?.[1] : undefined;
  if (reminded) return / timer is up$/.test(reminded) ? reminded : `Reminder: ${reminded}`;
  // "Platform tools scheduled Tea (Every 6 minutes)", the same wait: only a time of the day says how it repeats.
  const kept = e.kind === "schedule.set" && e.action === REMINDER_FIRE ? / scheduled (.+?)(?: \(Every (?:\d+ )?(?:minute|hour|day)s?\))?$/.exec(e.summary)?.[1] : undefined;
  if (kept) return / timer is up$/.test(kept) ? `Timer set: ${kept.replace(/ is up$/, "")}` : `Reminder set: ${summaryShown(kept)}`;
  // "Check-ins sent create.task to Board (Add to the team board)": the Who column names the sender, and the intent's name is for apps.
  const sent = e.kind === "intent.delivered" ? / sent ([a-z0-9][a-z0-9._-]*) to (.+?)(?: \([^()]*\))?$/i.exec(e.summary) : null;
  if (sent?.[1] && sent[2]) return `Sent ${intentOne(sent[1])} to ${summaryShown(sent[2])}`;
  // "Tester used storage.kv.getMany": said in words, and as an attempt when it did not work.
  const call = e.kind === "capability.call" && / used [a-z.]+\.[A-Za-z]+$/.test(e.summary) ? plainCall(e.action, e.appId ? apps[e.appId] ?? appWords(e.appId) : undefined, e.result !== "error" && e.result !== "denied") : undefined;
  if (call) return call;
  // "Notes worker logged 2 lines": the lines themselves are in the sheet's Technical details.
  const logged = e.kind === "worker.log" ? /^(.+) worker logged (\d+ lines?)$/.exec(e.summary) : null;
  if (logged) return `${summaryShown(logged[1] ?? "")} wrote ${logged[2]} to its log`;
  let s = eventWhatShown(e);
  s = s.replace(/ \((user|workspace:([^\s)]+))\)$/, (_m, scope: string, ws: string | undefined) => (scope === "user" ? "" : ` for ${(ws && workspaceName(ws)) || "one workspace"}`));
  return s.replace(/\b(?:[a-z][a-z0-9-]*\.){2,}[a-z][a-z0-9-]*\b/g, (id) => apps[id] ?? (isMiniAppId(id) || (e.actor.kind === "app" && e.actor.appId === id) ? appWords(id) : id));
}

/** Plain name for an event kind such as `capability.call`. */
export function kindLabel(kind: string): string {
  const m: Record<string, string> = {
    "action.invoke": "Action", "capability.call": "Capability", "request.decided": "Decision", "request.created": "Request",
    "app.installed": "App installed", "app.uninstalled": "App removed", "app.updated": "App updated", "grant.revoked": "Permission taken back", "grant.allowed": "Permission allowed", "rule.changed": "Rule changed",
    "account.connected": "Account connected", "retention.sweep": "Clean-up",
  };
  return m[kind] ?? kind.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const fileDay = (now: number): string => {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
};

/** JSON file name and body for the Export menu. */
export function exportPayload(events: ActivityEvent[], apps: AppNames, now = Date.now()): { name: string; body: string } {
  const body = JSON.stringify(events.map((e) => ({ ...e, detail: redactSecrets(e.detail), actorLabel: actorLabel(e.actor, apps) })), null, 2);
  return { name: `mini-activity-${fileDay(now)}.json`, body };
}

/** Rule suggestion for "Make a rule..." from an event. */
export function ruleFromEvent(e: ActivityEvent): { actionPattern: string; actorKind: "user" | "agent" | "external" | "any"; where: string } {
  const pattern = e.action ?? (e.detail?.capability ? `cap:${e.detail.capability}${e.detail.op ? `.${e.detail.op}` : ""}` : "*");
  const kind = e.actor.kind === "agent" ? "agent" : e.actor.kind === "external" ? "external" : e.actor.kind === "user" ? "user" : "any";
  const where = typeof e.detail?.site === "string" ? e.detail.site : typeof e.detail?.host === "string" ? e.detail.host : "*";
  return { actionPattern: pattern, actorKind: kind, where };
}

/** Only a safety net for a dropped socket: the live `activity.appended` tick is what normally refreshes the page. */
export const FALLBACK_POLL_MS = 60_000;
