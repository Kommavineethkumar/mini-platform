// Pages a team watches together: one watch for everybody who waits for the same page, looked at by one computer at a time, and, when
// somebody asked for it, one task on the Board for each change. The pure part: what the room may hold, what is believed of it, whose
// computer looks next, what a look changes, and the words. The worker's round is ../teamWatchRun.ts, the view's half ../teamWatches.ts,
// why it is so docs/design/team-page-watch.md.
//
// The room has four kinds of entries, each written by whom it is about:
//   w:<id>       the watch as people set it up. Anybody who may write here can change it, one at a time (`ifSeq`).
//   c:<id>       how it stands: the last look, the latest changes, what is wrong. Written by the computer that looked.
//   f:<person>   the watches this person wants to hear of. Their computers are the ones that may look.
//   k:<id>       the task its latest change became. Taken before the task is made, so one change is never two tasks.
//
// The page's own lines, for the next look to compare with, are in a room for each watch (`seenRoom`): everybody reads this one every few
// minutes, and only the computer that looks needs those.
//
// What a look comes to is decided where a person's own watch is (../watch/core): this hands a team's watch to it as one. A page is always
// looked at signed in nowhere, so what is kept is what anyone would see, and never a page of an account.
import type { CollabEntry } from "@mini/types";
import { everyWords } from "../watch/core/cadence";
import { problemWords } from "../watch/core/trouble";
import { ruleOf, ruleWords } from "../watch/core/rule";
import type { Settled } from "../watch/core/step";
import { ASK_MAX, DAYS_MAX, type Memory, type Problem, type ProblemCode, type Watch } from "../watch/core/types";
import { laterKey, laterTitle } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, peopleWords, teamPageName, teamUrl, type Person } from "./teamPages";

export const TEAM_WATCH_ROOM = "team-watches";
export const TEAM_WATCHES_MAX = 50;
export const SAID_MAX = 300;
const CHANGES_KEPT = 5;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** How often, in minutes. The page is asked for by one computer, so the site sees one visitor however many wait. */
export const EVERY = [60, 360, 1440, 10080] as const;
export const everyLabel = (minutes: number): string => { const w = everyWords(minutes); return `${w[0]?.toUpperCase()}${w.slice(1)}`; };

export interface TeamWatch {
  v: 1; url: string; title: string;
  /** What to look for, as in a person's own watch ("when it says “In stock”"). Without it any change counts. */
  ask?: string;
  every: number;
  /** Each change becomes a task on the Board. Only a person sets this. */
  board?: true;
  /** When it was last saved, and by whom. */
  at: number; by: Person;
}
export interface Change {
  /** Counts up for each change of a watch, so each has a name of its own. */
  n: number; at: number;
  was?: string; now: string;
  /** Another computer took over and the page is not as the last one saw it: a change, or a page that looks different there. */
  unsure?: true;
  /** The page changes at every look. It is kept and nobody is told. */
  quiet?: true;
  /** It is to become a task. Said when it was found, so ticking the box later makes no task of an old change. */
  task?: true;
}
/** What the watcher remembers of a watch from look to look (../watch/core/types.ts). */
export type Run = Pick<Watch, "met" | "confirm" | "via" | "problem"> & {
  fails?: number;
  /** Changes in a row: a page that rewrites itself all day. From RESTLESS on, at most one a day is told of and made a task. */
  streak?: number; quietUntil?: number;
};
const RESTLESS = 3;
export interface TeamWatchState {
  v: 1;
  /** What was looked for (`aimOf`): after the address or the words are changed, this says nothing any more. */
  aim: string;
  /** The last look that read the page. */
  at?: number;
  next: number; n: number; changes?: Change[];
  /** The page's lines as that look left them, in a few letters, and whose computer it was. */
  mark?: string; seenBy?: Person;
  run?: Run;
  /** Being looked at until then. */
  busy?: number;
  by: Person;
}
/** The page's lines, for the next look. `all`: none were left out for room. */
export interface TeamSeen { v: 1; aim: string; via: "fetch" | "page"; /** Of the whole page (`markOf`). */ mark: string; text: string; all: boolean; /** Where the page was at home, without what an address may carry. */ home?: string; at: number; by: Person }
export interface TeamFollows { v: 1; on: string[]; by: Person }
export interface TeamWatchTask { v: 1; n: number; state: "making" | "made" | "open" | "unsure"; task?: string; at: number; by: Person }
export type TeamWatchEntry = TeamWatch | TeamWatchState | TeamFollows | TeamWatchTask;

// ---------------------------------------------------------------- what may be written, and what is believed

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const TASK_ID = /^tsk_[a-z0-9]{1,100}$/i;
const PROBLEM = /^[a-z_]{3,20}$/;
const yes = (v: unknown) => v === undefined || v === true;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** What to look for, as one plain line. */
export const cleanAsk = (t: string): string => laterTitle(t, "").slice(0, ASK_MAX).trim();
/** A team's watch is read by whichever computer is on, so it never needs somebody's own AI service. */
export const askable = (ask: string): boolean => ruleOf(ask).kind !== "meaning";
export const askWords = (ask: string): string => (askable(ask) ? ruleWords(ruleOf(ask)) : "Put the exact words to look for in quotes, as in: when it says “In stock”.");
/** What a page said, short enough for a row and a task. */
export const saidOf = (s: string): string => { const line = laterTitle(s.slice(0, 4 * SAID_MAX), ""); return line.length > SAID_MAX ? `${line.slice(0, SAID_MAX - 1).trimEnd()}…` : line; };

const isWatch = (v: unknown): v is TeamWatch => isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url
  && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title && (v.ask === undefined || (isText(v.ask, ASK_MAX) && v.ask !== "" && cleanAsk(v.ask) === v.ask && askable(v.ask)))
  && (EVERY as readonly unknown[]).includes(v.every) && yes(v.board) && isTime(v.at) && isPerson(v.by);
const isChange = (v: unknown): v is Change => isObj(v) && count(v.n) && v.n > 0 && isTime(v.at) && (v.was === undefined || isText(v.was, SAID_MAX)) && isText(v.now, SAID_MAX) && yes(v.unsure) && yes(v.quiet) && yes(v.task);
const isRun = (v: unknown): v is Run => isObj(v) && (v.met === undefined || typeof v.met === "boolean") && (v.via === undefined || v.via === "fetch" || v.via === "page")
  && (v.fails === undefined || count(v.fails)) && (v.streak === undefined || count(v.streak)) && (v.quietUntil === undefined || isTime(v.quietUntil))
  && (v.confirm === undefined || (isObj(v.confirm) && (v.confirm.why === "less" || v.confirm.why === "gone") && isTime(v.confirm.at)))
  && (v.problem === undefined || (isObj(v.problem) && typeof v.problem.code === "string" && PROBLEM.test(v.problem.code) && count(v.problem.n) && isTime(v.problem.first) && isTime(v.problem.since) && isTime(v.problem.at) && yes(v.problem.told)));
const isState = (v: unknown): v is TeamWatchState => isObj(v) && v.v === 1 && isText(v.aim, 40) && (v.at === undefined || isTime(v.at)) && isTime(v.next) && count(v.n)
  && (v.changes === undefined || (Array.isArray(v.changes) && v.changes.length <= CHANGES_KEPT && v.changes.every(isChange)))
  && (v.mark === undefined || isText(v.mark, 40)) && (v.seenBy === undefined || isPerson(v.seenBy)) && (v.run === undefined || isRun(v.run)) && (v.busy === undefined || isTime(v.busy)) && isPerson(v.by);
const isFollows = (v: unknown): v is TeamFollows => isObj(v) && v.v === 1 && isPerson(v.by) && Array.isArray(v.on) && v.on.length <= TEAM_WATCHES_MAX * 2 && v.on.every((x) => typeof x === "string" && ID.test(x));
const isTask = (v: unknown): v is TeamWatchTask => isObj(v) && v.v === 1 && count(v.n) && ["making", "made", "open", "unsure"].includes(v.state as string)
  && (v.task === undefined || (typeof v.task === "string" && TASK_ID.test(v.task))) && isTime(v.at) && isPerson(v.by);

/** The room's `validate`. */
export function teamWatchProblem(id: string, value: unknown): string | null {
  const kind = id.slice(0, 2), of = id.slice(2);
  if (kind === "f:") return isFollows(value) && value.by.id === of ? null : "That is not a list of watches to hear of.";
  if (!ID.test(of)) return "That is not a watch.";
  if (kind === "w:") return isWatch(value) ? null : "That is not a page to watch.";
  if (kind === "c:") return isState(value) ? null : "That is not how a watch stands.";
  if (kind === "k:") return isTask(value) ? null : "That is not a task of a watch.";
  return "The team’s watches do not hold that.";
}

const hash = (text: string): string => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
};
/** What is looked for, in a few letters: the same for a watch whose name or pace changed, another one for another page or other words. */
export const aimOf = (w: Pick<TeamWatch, "url" | "ask">): string => hash(`${laterKey(w.url)}\n${(w.ask ?? "").toLowerCase()}`);

// ---------------------------------------------------------------- the rows

export interface TeamWatchRow extends TeamWatch {
  /** Without its "w:". */
  id: string; seq: number; mine: boolean; pending: boolean;
  /** I hear of it. */
  told: boolean;
  /** Everyone else who does. */
  others: Person[];
  /** How it stands, when that is about this page and these words. */
  state?: TeamWatchState; stateSeq: number;
  task?: TeamWatchTask; taskSeq: number;
}

/** By name. An entry counts only as what the Portal says its writer wrote as themselves. */
export function teamWatchRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamWatchRow[] {
  const at = new Map(entries.map((e) => [e.id, e]));
  const own = <T extends { by: Person }>(e: CollabEntry<unknown> | undefined, is: (v: unknown) => v is T): T | undefined => (e && is(e.value) && e.value.by.id === e.by ? e.value : undefined);
  const follows = entries.flatMap((e) => { const f = e.id === `f:${e.by}` ? own(e, isFollows) : undefined; return f ? [f] : []; });
  return entries.flatMap((e): TeamWatchRow[] => {
    const id = e.id.slice(2), w = e.id.startsWith("w:") && ID.test(id) ? own(e, isWatch) : undefined;
    if (!w) return [];
    const c = at.get(`c:${id}`), k = at.get(`k:${id}`), state = own(c, isState), task = own(k, isTask), who = follows.filter((f) => f.on.includes(id)).map((f) => f.by);
    return [{
      ...w, id, seq: e.seq, mine: e.by === me, pending: !!e.pending, told: who.some((p) => p.id === me), others: who.filter((p) => p.id !== me),
      stateSeq: c?.seq ?? 0, taskSeq: k?.seq ?? 0, ...(state && state.aim === aimOf(w) ? { state } : {}), ...(task ? { task } : {}),
    }];
  }).sort((a, b) => teamPageName(a).localeCompare(teamPageName(b)) || (a.id < b.id ? -1 : 1));
}
/** A watch the team has for this page already. */
export const findTeamWatch = (rows: readonly TeamWatchRow[], url: string): TeamWatchRow | undefined => { const clean = rows.length ? teamUrl(url) : null; return clean ? rows.find((r) => laterKey(r.url) === laterKey(clean)) : undefined; };
/** My list with `id` in or out, and watches that are gone let go. */
export const followed = (old: TeamFollows | undefined, me: Person, id: string, on: boolean, live: ReadonlySet<string>): TeamFollows => {
  const rest = (old?.on ?? []).filter((x) => x !== id && live.has(x));
  return { v: 1, on: on ? [...rest, id] : rest, by: me };
};

// ---------------------------------------------------------------- whose computer looks, and when

/** How long one look may take before another computer may try. */
export const BUSY_MS = 3 * MIN;
/** The computer that looked last goes on looking: it compares like with like. Others wait this long past the time first. */
const graceOf = (every: number) => Math.min(HOUR, Math.max(15 * MIN, (every * MIN) / 4));

/** Whether this computer looks at the page now. */
export function dueHere(r: TeamWatchRow, me: string, now: number): boolean {
  if (!r.told || r.pending) return false;
  const s = r.state;
  if (!s) return true;
  // A time further off than any look sets is another computer's clock being wrong.
  if (s.busy !== undefined && s.busy > now && s.busy <= now + 2 * BUSY_MS) return false;
  return s.next > now + 2 * Math.max(DAY, r.every * MIN) || now >= (s.by.id === me ? s.next : s.next + graceOf(r.every));
}

const fresh = (r: TeamWatchRow, me: Person, now: number): TeamWatchState => r.state ?? { v: 1, aim: aimOf(r), next: now, n: 0, by: me };
/** The entry that takes the page for one look. */
export const taken = (r: TeamWatchRow, me: Person, now: number): TeamWatchState => ({ ...fresh(r, me, now), busy: now + BUSY_MS, by: me });

/** The team's watch as a person's own, for the watcher to judge: one that goes on after a match, and never asks a model. */
export const asWatch = (r: TeamWatchRow, now: number): Watch => ({
  id: r.id, url: r.url, title: teamPageName(r), ask: r.ask ?? "", rule: ruleOf(r.ask ?? ""), every: r.every, once: false, tell: "notice", allowModel: false, owner: { kind: "person" },
  status: "on", createdAt: r.at, updatedAt: r.at, until: now + DAYS_MAX * DAY, nextAt: now, matches: r.state?.n ?? 0, ...r.state?.run, fails: r.state?.run?.fails ?? 0,
});

/** How the watch stands after what the watcher made of a look. */
export function afterLook(r: TeamWatchRow, me: Person, s: Settled, now: number): TeamWatchState {
  const { busy: _busy, ...was } = fresh(r, me, now), w = s.watch;
  // Not where an address leads now: what it carries can be about whoever asked.
  const { to: _to, ...problem } = w.problem ?? { code: undefined };
  const any = w.rule.kind === "change", match = s.events.find((e) => e.kind === "match"), result = s.check.result, held = was.run;
  const streak = result === "failed" || result === "again" ? held?.streak : any && match ? (held?.streak ?? 0) + 1 : undefined;
  const loud = !!match && ((streak ?? 0) < RESTLESS || now >= (held?.quietUntil ?? 0)), quietUntil = loud && (streak ?? 0) >= RESTLESS ? now + DAY : held?.quietUntil;
  const run: Run = {
    ...(w.met === undefined ? {} : { met: w.met }), ...(w.via ? { via: w.via } : {}), ...(w.confirm ? { confirm: w.confirm } : {}), ...(streak ? { streak } : {}),
    ...(quietUntil ? { quietUntil } : {}), ...(problem.code ? { problem: problem as Problem } : {}), ...(w.fails ? { fails: w.fails } : {}),
  };
  const next: TeamWatchState = { ...was, by: me, next: w.nextAt ?? now + r.every * MIN, run, ...(s.check.result === "failed" ? {} : { at: now }), ...(s.memory ? { mark: markOf(s.memory.lines), seenBy: me } : {}) };
  if (!match) return next;
  // Words are there or not, on any computer. "Any change" can be a page that looks different in another place: that is said, and is no task.
  const unsure = any && was.seenBy !== undefined && was.seenBy.id !== me.id, before = any ? match.gone?.[0] : undefined;
  const change: Change = {
    n: was.n + 1, at: now, ...(before ? { was: saidOf(before) } : {}), now: saidOf(match.quote ?? match.added?.[0] ?? ""),
    ...(unsure ? { unsure: true } : {}), ...(loud ? {} : { quiet: true }), ...(r.board && loud && !unsure ? { task: true } : {}),
  };
  return { ...next, n: change.n, changes: [change, ...(was.changes ?? [])].slice(0, CHANGES_KEPT) };
}

// ---------------------------------------------------------------- the page's lines, kept for the next look

/** One entry of a room holds 64 KB, in UTF-8. */
const SEEN_BYTES = 56_000;
export const SEEN_ID = "seen";
/** A room for each watch. */
export const seenRoom = (id: string): string => `team-watch.${id.toLowerCase()}`;
const bytesOf = (t: string): number => { let n = 0; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : 3; } return n; };
export const markOf = (lines: readonly string[]): string => hash(lines.join("\n"));

/** What is kept of a page: its first lines, as many as fit. */
export function keptLines(m: Memory, aim: string, by: Person): TeamSeen {
  // A quote or a backslash takes two bytes in JSON, and so does the end of a line.
  let left = SEEN_BYTES, i = 0;
  const home = m.url && teamUrl(m.url);
  for (; i < m.lines.length; i++) { const l = m.lines[i] ?? "", n = bytesOf(l) + (l.match(/["\\]/g)?.length ?? 0) + 2; if (n > left) break; left -= n; }
  return { v: 1, aim, via: m.via, mark: markOf(m.lines), text: m.lines.slice(0, i).join("\n"), all: i === m.lines.length, ...(home ? { home } : {}), at: m.at, by };
}
export const isSeen = (v: unknown): v is TeamSeen => isObj(v) && v.v === 1 && isText(v.aim, 40) && (v.via === "fetch" || v.via === "page") && isText(v.mark, 40) && isText(v.text, SEEN_BYTES) && typeof v.all === "boolean" && (v.home === undefined || (typeof v.home === "string" && teamUrl(v.home) === v.home)) && isTime(v.at) && isPerson(v.by);
/** The two pages to compare. Where a long page was cut, the new one is cut at the same line, so its end does not read as new. */
export function sideBySide(seen: TeamSeen, now: readonly string[]): { memory: Memory; lines: string[] } {
  const lines = seen.text ? seen.text.split("\n") : [], memory: Memory = { lines, at: seen.at, via: seen.via, ...(seen.home ? { url: seen.home } : {}) };
  if (seen.all) return { memory, lines: [...now] };
  const last = lines.at(-1), at = last === undefined ? -1 : now.lastIndexOf(last);
  return { memory, lines: now.slice(0, at >= 0 ? at + 1 : lines.length) };
}

/** The latest change this person has not heard of. `heard` is the last one they were told, on this computer; undefined says nothing of the past. */
export const newsOf = (r: TeamWatchRow, heard: number | undefined): Change | undefined => { const c = r.state?.changes?.[0]; return r.told && c && !c.quiet && heard !== undefined && c.n > heard ? c : undefined; };

// ---------------------------------------------------------------- one change, one task

/** Somebody took the change and never said what became of it: their Mini closed in the middle. */
export const MAKING_MS = 5 * MIN;
/** An old change is no task any more: the Board could not be reached for a day. */
const OWED_MS = DAY;

/** The latest change that is still to become a task. A second look at the Board comes first when `again` says somebody began. */
export function taskOwed(r: TeamWatchRow, now: number): { change: Change; again: boolean } | undefined {
  const c = r.state?.changes?.[0];
  if (!r.told || !r.board || !c?.task || now - c.at > OWED_MS) return undefined;
  if (!r.task || r.task.n < c.n) return { change: c, again: false };
  return r.task.n === c.n && r.task.state === "making" && now - r.task.at > MAKING_MS ? { change: c, again: true } : undefined;
}

const stamp = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
/** The line that tells one change's task from every other. It says when, so it is also worth reading. */
export const seenLine = (c: Pick<Change, "at">): string => `Seen ${stamp(c.at)} UTC.`;
export function watchTask(r: Pick<TeamWatch, "title" | "url">, c: Change): { title: string; notes: string } {
  const name = teamPageName(r), title = `Page changed: ${name}`;
  return {
    title: title.length > 200 ? `${title.slice(0, 199).trimEnd()}…` : title,
    notes: [r.url, c.was ? `Before: ${c.was}` : "", c.now ? `Now: ${c.now}` : "", `${seenLine(c)} Added by a page your team watches in the Browser.`].filter(Boolean).join("\n\n"),
  };
}

// ---------------------------------------------------------------- the words

export function agoWords(at: number, now: number): string {
  const d = Math.max(0, now - at);
  if (d < MIN) return "just now";
  if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  const days = Math.floor(d / DAY);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
/** Nobody's computer has looked for long enough to say so. */
export const overdue = (r: TeamWatchRow, now: number): boolean => !!r.state && now > r.state.next + 2 * graceOf(r.every) + r.every * MIN;

/** What is wrong, in a sentence. A teammate with a newer Mini may know a reason that this one has no words for. */
export function troubleWords(code: string): string { try { return problemWords(code as ProblemCode); } catch { return "The page couldn’t be checked."; } }

/** How it stands, in a line: what is wrong first, else when it was looked at last and on whose computer. */
export function standingWords(r: TeamWatchRow, me: string | undefined, now: number): string {
  const s = r.state;
  if (!r.told && !r.others.length) return "Not being checked: nobody asked to be told";
  if (s?.run?.problem) return troubleWords(s.run.problem.code);
  if (!s?.at) return "Not checked yet";
  const when = agoWords(s.at, now);
  if (overdue(r, now)) return `Last checked ${when}. It is checked while Mini is open on the computer of someone who is told`;
  return `Checked ${when}, on ${s.seenBy?.id === me ? "your" : `${s.seenBy?.name || "a teammate"}’s`} computer`;
}
/** Who is told, the person first: "You and Ben are told". */
export function toldWords(r: Pick<TeamWatchRow, "told" | "others">): string {
  const names = [...(r.told ? ["You"] : []), ...r.others.map((p) => p.name || "Someone")];
  return names.length ? `${peopleWords(names)} ${names.length === 1 && !r.told ? "is" : "are"} told` : "";
}
export const changeWords = (c: Change, now: number): string => `${c.unsure ? "May have changed" : "Changed"} ${agoWords(c.at, now)}`;
/** What a notice says of a change. The page's own words come last and are cut. */
export function newsWords(r: Pick<TeamWatch, "title" | "url">, c: Change): string {
  const name = teamPageName(r), short = name.length > 60 ? `${name.slice(0, 59)}…` : name, now = c.now.length > 100 ? `${c.now.slice(0, 99)}…` : c.now;
  return c.unsure ? `“${short}” may have changed, or it looks different on another teammate’s computer.` : `“${short}” changed${now ? `: ${now}` : "."}`;
}
