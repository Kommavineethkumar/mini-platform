// Comments on a line (Labs, `labsComments`): what is shared, what a value from a teammate must look like to be read, and what
// the panel makes of it. No view and no SDK here. docs/design/editor-line-comments.md.
//
//   t.<id>          a comment: which file, which lines (anchor.ts), its words, who wrote it and when
//   r.<id>.<reply>  a reply to it: one entry each, so two people answering at once never write over each other
//   s.<id>          whether it is resolved, by whom and when
//   k.<id>          the task on the Board that was made from it (task.ts), or that someone is making one right now
//   a.<id>.<one>    that a person put the comment's suggestion (suggest.ts) into their copy: one for each person
//
// Each entry is only ever written by the person it names, so an entry whose last writer (stamped by the portal) is somebody
// else is not shown: nobody can put words in a teammate's mouth.
import { type Anchor, MAX_NEAR, MAX_QUOTE, NEAR_LINES } from "./anchor";
import { MAX_MENTIONS, type Named, splitMentions } from "./mentions";
import { mayHaveComments, pathKey } from "./policy";
import { isSuggestion } from "./suggest";
import { textHash } from "../undo";

export const ROOM = "comments";
/** Who this person is in a workspace or project, by its key: for the agent action, which cannot ask (agentRead.ts). */
export const ME_KEY = "mini.editor.comments.me.v1:";
export const MAX_TEXT = 4_000;
/** A thread that has been resolved this long may be cleared away. */
export const OLD_MS = 30 * 86_400_000;

export interface Author { id: string; name: string }
export interface ThreadValue extends Anchor { t: "thread"; v: 1; path: string; text: string; by: Author; at: number; edited?: number; /** Its writer took the words back while there were replies. */ gone?: true; /** Other lines in place of the quoted ones (suggest.ts); empty to take them out. */ suggest?: string; /** The people its words name with @ (mentions.ts). */ people?: Named[] }
export interface ReplyValue { t: "reply"; on: string; text: string; by: Author; at: number; edited?: number; people?: Named[] }
export interface StateValue { t: "state"; on: string; resolved: boolean; by: Author; at: number }
/** Someone has the suggestion in their copy. `of` says which one (`textHash`): its writer may change it later. */
export interface AppliedValue { t: "applied"; on: string; of: string; by: Author; at: number }
/** Its place is taken before the task is made, so there is never a second one; `task` is the Board's id for it once it is. */
export interface TaskValue { t: "task"; on: string; state: "making" | "made"; task?: string; title: string; by: Author; at: number }
export type Value = ThreadValue | ReplyValue | StateValue | AppliedValue | TaskValue;
export interface Entry { id: string; value: unknown; by: string; at: number; pending?: true }

const ID = /^[a-z0-9]{8,24}$/;
const HASH = /^h[0-9a-f]{16}$/;
export const threadKey = (id: string): string => `t.${id}`;
export const replyKey = (id: string, reply: string): string => `r.${id}.${reply}`;
export const stateKey = (id: string): string => `s.${id}`;
export const taskKey = (id: string): string => `k.${id}`;
/** A comment as a shared item: what a link to it carries. Never its file or its words. */
export const linkKey = (id: string): string => `comment:${id}`;
export const linkedComment = (key: string): string | null => { const id = key.startsWith("comment:") ? key.slice(8) : ""; return ID.test(id) ? id : null; };
export const appliedKey = (id: string, one: string): string => `a.${id}.${one}`;

export function newId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return Array.from(random(8), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- reading what somebody else may have written

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x < 8.64e15;
const isLine = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x < 1e8;
const isAuthor = (x: unknown): x is Author => isRec(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 256 && typeof x.name === "string" && x.name.length <= 400;
const isWords = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_TEXT && x.trim().length > 0;
const isNear = (x: unknown): x is string[] => Array.isArray(x) && x.length <= NEAR_LINES && x.every((l) => typeof l === "string" && l.length > 0 && l.length <= MAX_NEAR);

const isNames = (x: unknown): boolean => x === undefined || (Array.isArray(x) && x.length <= MAX_MENTIONS && x.every((p) => isAuthor(p) && p.name.trim() !== ""));
const isTask = (v: Record<string, unknown>): boolean => typeof v.title === "string" && v.title.length <= 400 && (v.state === "making" ? v.task === undefined : v.state === "made" && typeof v.task === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v.task));

/** Why this value cannot be read as the entry `id`, or null. Also the room's own check, for what goes out as for what comes in. */
export function problemWith(id: string, value: unknown): string | null {
  if (!isRec(value)) return "not a comment";
  const [kind, on, reply, ...more] = id.split(".");
  if (!on || !ID.test(on) || more.length || (kind === "r" || kind === "a") !== (reply !== undefined) || (reply !== undefined && !ID.test(reply))) return "not a comment's name";
  if (!isAuthor(value.by) || !isTime(value.at)) return "no author or time";
  if (value.edited !== undefined && !isTime(value.edited)) return "an edit without a time";
  if (kind === "s") return value.t === "state" && value.on === on && typeof value.resolved === "boolean" ? null : "not a state";
  if (kind === "a") return value.t === "applied" && value.on === on && typeof value.of === "string" && HASH.test(value.of) ? null : "not a note of a change";
  if (kind === "k") return value.t === "task" && value.on === on && isTask(value) ? null : "not a task";
  if ((kind === "r" || kind === "t") && !isNames(value.people)) return "not people";
  if (kind === "r") return value.t === "reply" && value.on === on && isWords(value.text) ? null : "not a reply";
  if (kind !== "t" || value.t !== "thread" || value.v !== 1) return "not a comment";
  if (value.gone === true ? value.text !== "" : value.gone !== undefined || !isWords(value.text)) return "no words";
  if (!mayHaveComments(value.path)) return "not a file that has comments";
  if (!isLine(value.line) || !isLine(value.to) || value.to < value.line) return "no lines";
  if (typeof value.quote !== "string" || !value.quote.trim() || value.quote.length > MAX_QUOTE || (value.cut !== undefined && value.cut !== true)) return "no quoted lines";
  if (value.suggest !== undefined && !isSuggestion(value.suggest, { quote: value.quote, ...(value.cut ? { cut: true as const } : {}) })) return "not a suggestion";
  return isNear(value.above) && isNear(value.below) && typeof value.alone === "boolean" ? null : "no lines around it";
}

// Written as escapes: letters that turn the reading direction round, or show nothing, could make a line or a name read as another.
const HIDDEN = /(?![\t\n])[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
/** Words as they are drawn: nothing in them can turn the text around them or hide. */
export const drawn = (text: string): string => text.replace(HIDDEN, "");
export const nameOf = (a: { name: string }): string => { const n = drawn(a.name).replace(/\s+/g, " ").trim(); return n ? (n.length > 60 ? `${n.slice(0, 59)}…` : n) : "A teammate"; };

// ---------------------------------------------------------------- threads

export interface Note {
  /** The entry it is kept in. */
  key: string;
  text: string;
  by: Author;
  at: number;
  edited: boolean;
  mine: boolean;
  /** Written here and not sent yet. */
  pending: boolean;
  /** The people its words name, and whether that is the person here. */
  to: readonly Named[];
  toMe: boolean;
}
/** `at` is the portal's clock. */
export interface TaskOf { state: "making" | "made"; task: string | null; title: string; by: Author; at: number }
export interface Applied { key: string; by: Author; at: number; mine: boolean; old: boolean }
export interface Thread {
  id: string;
  path: string;
  anchor: Anchor;
  /** Its first words; null once their writer has deleted them. */
  first: Note | null;
  by: Author;
  replies: Note[];
  /** Other lines its writer suggests in place of the quoted ones; null when they do not. */
  suggest: string | null;
  /** Who has that in their copy, the first first, each once. `old`: it was changed after they applied it. */
  applied: Applied[];
  resolved: { by: Author; at: number } | null;
  /** The task made from it, or being made. */
  task: TaskOf | null;
  /** It names the person here, who has not answered since; never once it is resolved. */
  forMe: boolean;
  /** When it began, and when its newest words were written. */
  at: number;
  last: number;
}

/** When something was written: the portal's clock while the entry is as it was written, so a wrong clock never makes news of old words. */
const timeOf = (value: { at: number; edited?: number }, e: Entry): number => (e.pending || !isTime(e.at) ? value.at : value.edited === undefined ? e.at : Math.min(value.at, e.at));
/** Whether the entry was last written by the person it names. */
const own = (e: Entry, value: Value): boolean => !e.by || e.by === value.by.id;

/** The threads in `entries`, oldest first; `me` is the person here. What cannot be read, or is not by whom it says, is left out. */
export function threadsOf(entries: readonly Entry[], me: string): Thread[] {
  const threads = new Map<string, Thread>(), replies: [string, Note][] = [], states: [StateValue, number][] = [], tasks: [string, TaskOf][] = [], applied: [AppliedValue, Entry][] = [];
  const note = (e: Entry, v: ThreadValue | ReplyValue): Note => ({ key: e.id, text: v.text, by: v.by, at: timeOf(v, e), edited: v.edited !== undefined, mine: v.by.id === me, pending: !!e.pending, to: v.people ?? [], toMe: v.by.id !== me && (v.people ?? []).some((p) => p.id === me) && splitMentions(v.text, v.people ?? []).some((x) => "person" in x && x.person.id === me) });
  for (const e of entries) {
    if (problemWith(e.id, e.value) !== null) continue;
    const v = e.value as Value;
    if (!own(e, v)) continue;
    if (v.t === "thread") {
      const n = note(e, v), { line, to, quote, cut, above, below, alone } = v;
      threads.set(e.id.slice(2), { id: e.id.slice(2), path: v.path, anchor: { line, to, quote, ...(cut ? { cut } : {}), above, below, alone }, first: v.gone ? null : n, by: v.by, replies: [], suggest: v.gone ? null : v.suggest ?? null, applied: [], resolved: null, task: null, forMe: false, at: n.at, last: v.gone ? 0 : n.at });
    } else if (v.t === "reply") replies.push([v.on, note(e, v)]);
    else if (v.t === "applied") applied.push([v, e]);
    else if (v.t === "task") tasks.push([v.on, { state: v.state, task: v.task ?? null, title: v.title, by: v.by, at: timeOf(v, e) }]);
    else states.push([v, timeOf(v, e)]);
  }
  for (const [on, n] of replies) { const t = threads.get(on); if (t) { t.replies.push(n); t.last = Math.max(t.last, n.at); } }
  for (const [s, at] of states) { const t = threads.get(s.on); if (t && s.resolved) t.resolved = { by: s.by, at }; }
  for (const [on, task] of tasks) { const t = threads.get(on); if (t) t.task = task; }
  for (const t of threads.values()) {
    if (t.suggest === null) continue;
    const of = textHash(t.suggest), each = new Map<string, Applied>();
    for (const [v, e] of applied) {
      if (v.on !== t.id) continue;
      const one: Applied = { key: e.id, by: v.by, at: timeOf(v, e), mine: v.by.id === me, old: v.of !== of }, had = each.get(v.by.id);
      if (!had || (had.old && !one.old) || (had.old === one.old && one.at > had.at)) each.set(v.by.id, one);
    }
    t.applied = [...each.values()].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  }
  const out = [...threads.values()].filter((t) => t.first || t.replies.length);
  for (const t of out) {
    t.replies.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
    if (!t.resolved) for (const n of notesOf(t)) t.forMe = n.toMe || (t.forMe && !n.mine);
  }
  return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export const notesOf = (t: Thread): Note[] => (t.first ? [t.first, ...t.replies] : t.replies);

/** The threads of each file, by its name as `pathKey` spells it. */
export function byFile(threads: readonly Thread[]): Map<string, Thread[]> {
  const out = new Map<string, Thread[]>();
  for (const t of threads) { const k = pathKey(t.path), had = out.get(k); if (had) had.push(t); else out.set(k, [t]); }
  return out;
}

// ---------------------------------------------------------------- what is new

/** What this person has looked at, on this device: up to when, for each thread; `since` stands for those never opened. */
export interface Seen { v: 1; since: number; threads: Record<string, number> }
export function readSeen(raw: unknown, now: number): Seen {
  const threads: Record<string, number> = {};
  if (!isRec(raw) || raw.v !== 1 || !isTime(raw.since)) return { v: 1, since: now, threads };
  if (isRec(raw.threads)) for (const [id, at] of Object.entries(raw.threads)) if (ID.test(id) && isTime(at)) threads[id] = at;
  return { v: 1, since: raw.since, threads };
}
export const seenUpTo = (seen: Seen, id: string): number => seen.threads[id] ?? seen.since;
/** The teammates' words in `t` written after `upTo`. */
export const newNotes = (t: Thread, upTo: number): Note[] => notesOf(t).filter((n) => !n.mine && n.at > upTo);
/** The same with `t` looked at to its end; threads that are no longer there are forgotten. */
export function lookedAt(seen: Seen, t: Thread, all: readonly Thread[]): Seen {
  const here = new Set(all.map((x) => x.id)), threads = Object.fromEntries(Object.entries(seen.threads).filter(([id]) => here.has(id)));
  threads[t.id] = Math.max(t.last, seenUpTo(seen, t.id));
  return { ...seen, threads };
}

// ---------------------------------------------------------------- room for more

export interface Usage { /** From 0 to 1. */ part: number; /** Close enough to full that something should be cleared. */ near: boolean; full: boolean }
export function usageOf(entries: readonly Entry[], limits: { entries: number; bytes: number }): Usage {
  let bytes = 0;
  // Every letter counted at its largest would warn far too early; three bytes covers most writing.
  for (const e of entries) { const s = JSON.stringify(e.value) ?? ""; let wide = 0; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) wide++; bytes += s.length + wide * 2 + e.id.length; }
  const part = Math.max(entries.length / limits.entries, bytes / limits.bytes);
  // A comment, a reply and a state can still be written at 1,995 of 2,000.
  return { part, near: part >= 0.9, full: entries.length > limits.entries - 5 || bytes > limits.bytes - 64 * 1024 };
}

/** What may be cleared: threads resolved for over a month with nothing said since, and what is left of threads that are gone. */
export function clearable(entries: readonly Entry[], threads: readonly Thread[], now: number): { threads: number; keys: string[] } {
  const old = new Set(threads.filter((t) => t.resolved && Math.max(t.resolved.at, t.last) < now - OLD_MS).map((t) => t.id));
  const known = new Set(entries.filter((e) => e.id.startsWith("t.")).map((e) => e.id.slice(2)));
  const keys = entries.filter((e) => { const on = e.id.split(".")[1] ?? ""; return old.has(on) || (!known.has(on) && isTime(e.at) && e.at < now - OLD_MS); }).map((e) => e.id);
  return { threads: old.size, keys };
}

// ---------------------------------------------------------------- words

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const linesWords = (line: number, to: number): string => (to > line ? `Lines ${line}–${to}` : `Line ${line}`);
/** "3 comments, 1 new". */
export const countWords = (n: number, fresh: number): string => `${count(n, "comment")}${fresh ? `, ${fresh} new` : ""}`;

/** "Applied by Sam and you", and those who applied it before it was changed. */
export function appliedWords(applied: readonly Applied[]): string[] {
  const of = (old: boolean): string => {
    const all = applied.filter((a) => a.old === old), names = [...all.filter((a) => !a.mine).map((a) => nameOf(a.by)), ...(all.some((a) => a.mine) ? ["you"] : [])];
    return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} others` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
  };
  const now = of(false), before = of(true);
  return [...(now ? [`Applied by ${now}`] : []), ...(before ? [`Applied by ${before} before it was changed`] : [])];
}

export interface News { name: string; file: string; line: number | null; reply: boolean; /** It names the person here. */ toMe?: boolean }
/** One sentence for everything that arrived together, for a screen reader. */
export function newsWords(news: readonly News[]): string {
  const [n] = news;
  if (!n) return "";
  if (news.length === 1) return `New ${n.reply ? "reply" : "comment"} from ${n.name}${n.line ? ` on line ${n.line} of` : " in"} ${n.file}${n.toMe ? ", for you" : ""}`;
  const names = [...new Set(news.map((x) => x.name))];
  const mine = news.filter((x) => x.toMe).length;
  return `${news.length} new comments from ${names.length > 2 ? `${names.length} people` : names.join(" and ")}${mine ? `, ${mine} for you` : ""}`;
}

// ---------------------------------------------------------------- who else has this file open

export interface PeerLike { id: string; name: string; hue: number; role: string; session?: string; at?: number; live?: Record<string, unknown> }
export interface Reader { id: string; name: string; hue: number; role: string; line: number }
/** What a person sends while a file with comments is in front: one of its comments, which names the file to those who can read it, and a line. */
export interface OpenFile { on: string; line: number }
export const openFile = (threads: readonly Thread[], line: number): OpenFile | null => { const t = threads[0]; return t ? { on: t.id, line: Math.max(1, Math.floor(line)) } : null; };

/** The people other than `me` who have the file of `threads` open, each once, with the line they are on in their own copy. */
export function readersOf(peers: readonly PeerLike[], threads: readonly Thread[], me: string): Reader[] {
  const ids = new Set(threads.map((t) => t.id)), out = new Map<string, Reader & { at: number }>();
  for (const p of peers) {
    const f = p.live?.file;
    if (p.id === me || !isRec(f) || typeof f.on !== "string" || !ids.has(f.on) || !isLine(f.line)) continue;
    const at = p.at ?? 0, had = out.get(p.id);
    if (!had || at >= had.at) out.set(p.id, { id: p.id, name: nameOf(p), hue: p.hue, role: p.role, line: f.line, at });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)).map(({ at: _, ...r }) => r);
}
