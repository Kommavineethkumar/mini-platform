// Pages a team watches together: one watch for everybody who waits for the same page, looked at by one computer at a time, and, when
// somebody asked for it, one task on the Board for each change. The pure part: what the room may hold, what is believed of it, whose
// computer looks next, what a look changes, and the words. The worker's round is ../teamWatchRun.ts, the view's half ../teamWatches.ts,
// why it is so docs/design/team-page-watch.md.
//
// The room has four kinds of entries, each written by whom it is about:
//   w:<id>       the watch as people set it up. Anybody who may write here can change it, one at a time (`ifSeq`).
//   c:<id>       how it stands: the last look, what was there, the latest changes. Written by the computer that looked.
//   f:<person>   the watches this person wants to hear of. Their computers are the ones that may look.
//   k:<id>       the task its latest change became. Taken before the task is made, so one change is never two tasks.
//
// A page is always looked at without anybody's sign-in, so what is kept here is what anyone would see, and never a page of an account.
import type { CollabEntry } from "@mini/types";
import { laterKey, laterTitle } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, peopleWords, teamPageName, teamUrl, type Person } from "./teamPages";

export const TEAM_WATCH_ROOM = "team-watches";
export const TEAM_WATCHES_MAX = 50;
export const WORDS_MAX = 120;
/** What a look keeps of the page for the next one to compare with, and what a change says of it. */
export const SEEN_MAX = 20_000;
export const SAID_MAX = 300;
const CHANGES_KEPT = 5;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** How often, in minutes. A team's page is asked for by one computer, so the site sees one visitor however many wait. */
export const EVERY = [{ value: 60, label: "Every hour" }, { value: 360, label: "Every 6 hours" }, { value: 1440, label: "Every day" }] as const;
export const everyWords = (minutes: number): string => (EVERY.find((e) => e.value === minutes)?.label ?? `Every ${minutes} minutes`);

export interface TeamWatch {
  v: 1; url: string; title: string;
  /** Tell only when these words come to the page, or go from it. Without them any change counts. */
  words?: string;
  every: number;
  /** Each change becomes a task on the Board. Only a person sets this. */
  board?: true;
  /** When it was last saved, and by whom. */
  at: number; by: Person;
}
/** What was on the page, as the look that made it wrote it down (the page watcher's own form, as text). */
export interface Seen { text: string; /** Whose computer saw it. */ by: string }
export interface Change {
  /** Counts up for each change of a watch, so each has a name of its own. */
  n: number; at: number;
  was?: string; now: string;
  /** Another computer took over and the page is not as the last one saw it: a change, or a page that looks different there. */
  unsure?: true;
  /** It is to become a task. Said when it was found, so ticking the box later makes no task of an old change. */
  task?: true;
}
export type Trouble = "signIn" | "blocked" | "gone" | "failed";
export interface TeamWatchState {
  v: 1;
  /** What was looked for (`aimOf`): after the address or the words are changed, this says nothing any more. */
  aim: string;
  /** The last look that read the page. */
  at?: number;
  next: number; n: number;
  seen?: Seen; changes?: Change[];
  trouble?: { is: Trouble; since: number; tries: number };
  /** Being looked at until then. */
  busy?: number;
  by: Person;
}
export interface TeamFollows { v: 1; on: string[]; by: Person }
export interface TeamWatchTask { v: 1; n: number; state: "making" | "made" | "open" | "unsure"; task?: string; at: number; by: Person }
export type TeamWatchEntry = TeamWatch | TeamWatchState | TeamFollows | TeamWatchTask;

// ---------------------------------------------------------------- what may be written, and what is believed

const ID = /^[A-Za-z0-9_-]{4,64}$/;
const TASK_ID = /^tsk_[a-z0-9]{1,100}$/i;
const TROUBLES: ReadonlySet<unknown> = new Set<Trouble>(["signIn", "blocked", "gone", "failed"]);
const yes = (v: unknown) => v === undefined || v === true;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** Words to look for, as one plain line. */
export const cleanWords = (s: string): string => laterTitle(s, "").slice(0, WORDS_MAX).trim();
/** What a page said, short enough for a row and a task. */
export const saidOf = (s: string): string => { const line = laterTitle(s.slice(0, 4 * SAID_MAX), ""); return line.length > SAID_MAX ? `${line.slice(0, SAID_MAX - 1).trimEnd()}…` : line; };

const isWatch = (v: unknown): v is TeamWatch => isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url
  && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title && (v.words === undefined || (isText(v.words, WORDS_MAX) && v.words !== "" && cleanWords(v.words) === v.words))
  && EVERY.some((e) => e.value === v.every) && yes(v.board) && isTime(v.at) && isPerson(v.by);
const isChange = (v: unknown): v is Change => isObj(v) && count(v.n) && v.n > 0 && isTime(v.at) && (v.was === undefined || isText(v.was, SAID_MAX)) && isText(v.now, SAID_MAX) && yes(v.unsure) && yes(v.task);
const isState = (v: unknown): v is TeamWatchState => isObj(v) && v.v === 1 && isText(v.aim, 40) && (v.at === undefined || isTime(v.at)) && isTime(v.next) && count(v.n)
  && (v.seen === undefined || (isObj(v.seen) && isText(v.seen.text, SEEN_MAX) && isText(v.seen.by, 128)))
  && (v.changes === undefined || (Array.isArray(v.changes) && v.changes.length <= CHANGES_KEPT && v.changes.every(isChange)))
  && (v.trouble === undefined || (isObj(v.trouble) && TROUBLES.has(v.trouble.is) && isTime(v.trouble.since) && count(v.trouble.tries)))
  && (v.busy === undefined || isTime(v.busy)) && isPerson(v.by);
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

/** What is looked for, in a few letters: the same for a watch whose name or pace changed, another one for another page or other words. */
export function aimOf(w: Pick<TeamWatch, "url" | "words">): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of `${laterKey(w.url)}\n${(w.words ?? "").toLowerCase()}`) {
    const c = ch.codePointAt(0) ?? 0;
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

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
  return s.next > now + 2 * DAY || now >= (s.by.id === me ? s.next : s.next + graceOf(r.every));
}

export type Looked = { is: "read"; /** For the next look to compare with. */ text: string; changed: boolean; was?: string; now: string } | { is: Trouble };

const fresh = (r: TeamWatchRow, me: Person, now: number): TeamWatchState => r.state ?? { v: 1, aim: aimOf(r), next: now, n: 0, by: me };
/** The entry that takes the page for one look. What the last computer saw stays with its name, so a change of computer can be told. */
export const taken = (r: TeamWatchRow, me: Person, now: number): TeamWatchState => ({ ...fresh(r, me, now), busy: now + BUSY_MS, by: me });

/** How the watch stands after a look. */
export function afterLook(r: TeamWatchRow, me: Person, looked: Looked, now: number): TeamWatchState {
  const { busy: _busy, trouble, ...s } = fresh(r, me, now), pace = r.every * MIN;
  if (looked.is !== "read") {
    // Tried again at the usual pace, then less and less often, once a day at the least.
    const tries = (trouble?.is === looked.is ? trouble.tries : 0) + 1;
    return { ...s, by: me, next: now + Math.max(pace, Math.min(DAY, pace * 2 ** Math.min(tries - 1, 6))), trouble: { is: looked.is, since: trouble?.is === looked.is ? trouble.since : now, tries } };
  }
  const next: TeamWatchState = { ...s, by: me, at: now, next: now + pace, seen: { text: looked.text.slice(0, SEEN_MAX), by: me.id } };
  // The first look only says how the page is.
  if (!looked.changed || !s.seen) return next;
  // Words are there or not, on any computer. Without words, a page can look different in another place, so that is said and is no task.
  const unsure = !r.words && s.seen.by !== me.id;
  const change: Change = { n: s.n + 1, at: now, ...(looked.was ? { was: saidOf(looked.was) } : {}), now: saidOf(looked.now), ...(unsure ? { unsure: true } : r.board ? { task: true } : {}) };
  return { ...next, n: change.n, changes: [change, ...(s.changes ?? [])].slice(0, CHANGES_KEPT) };
}

/** The latest change this person has not heard of. `heard` is the last one they were told, on this computer; undefined says nothing of the past. */
export const newsOf = (r: TeamWatchRow, heard: number | undefined): Change | undefined => { const c = r.state?.changes?.[0]; return r.told && c && heard !== undefined && c.n > heard ? c : undefined; };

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
export function watchTask(r: Pick<TeamWatch, "title" | "url" | "words">, c: Change): { title: string; notes: string } {
  const name = teamPageName(r), title = `Page changed: ${name}`;
  return {
    title: title.length > 200 ? `${title.slice(0, 199).trimEnd()}…` : title,
    notes: [r.url, c.was ? `Before: ${c.was}` : "", c.now ? `Now: ${c.now}` : "", `${seenLine(c)} Added by a page your team watches in the Browser.`].filter(Boolean).join("\n\n"),
  };
}

// ---------------------------------------------------------------- the words

export const troubleWords = (t: Trouble): string => TROUBLE_WORDS[t];
const TROUBLE_WORDS: Record<Trouble, string> = {
  signIn: "The page asks for a sign-in, so it can’t be checked for the team",
  blocked: "The site turns Mini away, so the page can’t be checked",
  gone: "The page is no longer there",
  failed: "The page didn’t load",
};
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

/** How it stands, in a line: what is wrong first, else when it was looked at last and on whose computer. */
export function standingWords(r: TeamWatchRow, me: string | undefined, now: number): string {
  const s = r.state;
  if (!r.told && !r.others.length) return "Not being checked: nobody asked to be told";
  if (s?.trouble) return TROUBLE_WORDS[s.trouble.is];
  if (!s?.at) return "Not checked yet";
  const when = agoWords(s.at, now);
  if (overdue(r, now)) return `Last checked ${when}. It is checked while Mini is open on the computer of someone who is told`;
  return `Checked ${when} on ${s.by.id === me ? "your" : `${s.by.name || "a teammate"}’s`} computer`;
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
