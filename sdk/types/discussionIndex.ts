// The index of a team's item discussions, as pure functions (docs/design/collaboration-framework.md, "Discussions"): what an entry
// a teammate's Mini wrote may say, how a change is put on top of the newest one, and the order of the list. The shell keeps the
// index live (ui/shell/src/state/itemDiscussions.ts) and Platform tools reads and changes it for an agent; both by these rules.
//
// The index (room `items` under app id `core`) is a hint that makes counts and the list cheap. Any teammate's Mini can write it,
// so each field is checked, an entry counts only under its own item's id, and the messages on the Portal are what is true.
import type { CoreEntry } from "./coreRoom";
import { discussionEntryId } from "./itemDiscussion";
import { parseSharedItem, type SharedItem } from "./sharedItem";

/** Who did something, and what to call them. */
export interface Actor { id: string; name: string }

/** A message somebody marked as decided. The message is what is true: `text` is one line of it, for where it is not read. */
export interface Decision {
  /** The message's id and seq. */
  id: string;
  seq: number;
  text: string;
  /** Who marked it, and when. */
  by: Actor;
  at: number;
  /** The agent that marked it for them. */
  via?: string;
  /** The decision this one took the place of. What that one had replaced is not kept. */
  was?: Omit<Decision, "was">;
}
/** The most decisions one item keeps, so that its entry stays small. */
export const DECISIONS_MAX = 5;

/** A task somebody made from a message. The board is what is true: only which task it is stands here, not what it says. */
export interface TaskFrom {
  /** The message's id. */
  id: string;
  /** The task's id on the Portal. */
  task: string;
  /** Who made it, and when. */
  by: Actor;
  at: number;
}
/** The most tasks one item remembers the message of. The newest stay; an older one is still on the board. */
export const TASKS_MAX = 20;

export interface DiscussionEntry extends SharedItem {
  /** Its id in the index. */
  id: string;
  app: string;
  view?: string;
  conversation: string;
  /** Messages, and the seq of the newest one. */
  count: number;
  lastSeq: number;
  lastAt: number;
  last: Actor;
  resolved?: { by: Actor; at: number; /** The agent that resolved it for them. */ via?: string };
  /** Handed over: who it is with, and who handed it. */
  with?: { to: Actor; by: Actor; at: number; /** The agent that handed it for them. */ via?: string };
  /** The last hand-over is done: who said so, and who had handed it (`from`), so that they can be told. Gone once it is handed over again. */
  done?: { by: Actor; from: Actor; at: number; /** The agent that said so for them. */ via?: string };
  /** What was agreed, newest first; at most `DECISIONS_MAX`. */
  decided?: Decision[];
  /** The tasks made from its messages, newest first; at most `TASKS_MAX`. */
  tasks?: TaskFrom[];
  /** The entry's place in the room, for `ifSeq`. */
  seq: number;
}

const NAME_MAX = 80;
const COUNT_MAX = 1_000_000_000;
/** An app's, a view's, a person's or a conversation's id, as it may stand in an entry. */
export const ID = /^[A-Za-z0-9_.-]{1,128}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= COUNT_MAX ? v : null);
export const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 8.64e15 ? v : null);
/** As `time`, for what a list is ordered by: a time more than a day ahead is no clock that is a little off, and would stay on top for good. */
const past = (v: unknown): number | null => { const at = time(v), now = Date.now(); return at !== null && at > now + 86_400_000 ? now : at; };
/** A name a teammate's Mini wrote: one line, no hidden characters, not endless. */
const cleanName = (v: unknown): string => parseSharedItem({ key: "n", title: v })?.title.slice(0, NAME_MAX) ?? "A teammate";
/** The agent or app that did something for a person, or undefined: they did it themselves. */
export const viaName = (v: unknown): string | undefined => parseSharedItem({ key: "n", title: v })?.title.slice(0, NAME_MAX);
export const actor = (id: unknown, name: unknown): Actor | null => (typeof id === "string" && ID.test(id) ? { id, name: cleanName(name) } : null);

function parseDecision(d: unknown): Omit<Decision, "was"> | null {
  if (!isObj(d) || typeof d.id !== "string" || !ID.test(d.id)) return null;
  const seq = count(d.seq), text = parseSharedItem({ key: "n", title: d.text })?.title, by = actor(d.by, d.byName), at = time(d.at), via = viaName(d.via);
  return seq && text && by && at !== null ? { id: d.id, seq, text, by, at, ...(via ? { via } : {}) } : null;
}
/** The decisions in an entry: each one whole or not at all, a message once, newest first. */
function parseDecided(raw: unknown): Decision[] {
  const out = new Map<string, Decision>();
  for (const v of Array.isArray(raw) ? raw.slice(0, DECISIONS_MAX * 4) : []) {
    const d = parseDecision(v), was = d && isObj(v) ? parseDecision(v.was) : null;
    if (d && !out.has(d.id)) out.set(d.id, { ...d, ...(was && was.id !== d.id ? { was } : {}) });
  }
  return newestFirst([...out.values()]).slice(0, DECISIONS_MAX);
}
const newestFirst = (list: Decision[]): Decision[] => list.sort((a, b) => b.at - a.at || b.seq - a.seq || (a.id < b.id ? -1 : 1));

/** Newest first, each task once, no more than are kept. */
function keptTasks(list: readonly TaskFrom[]): TaskFrom[] {
  const seen = new Map<string, TaskFrom>();
  for (const x of list) if (!seen.has(x.task)) seen.set(x.task, x);
  return [...seen.values()].sort((a, b) => b.at - a.at || (a.task < b.task ? -1 : 1)).slice(0, TASKS_MAX);
}
const parseTasks = (raw: unknown): TaskFrom[] => keptTasks((Array.isArray(raw) ? raw.slice(0, TASKS_MAX * 4) : []).flatMap((x) => {
  if (!isObj(x) || typeof x.id !== "string" || !ID.test(x.id) || typeof x.task !== "string" || !ID.test(x.task)) return [];
  const by = actor(x.by, x.byName), at = past(x.at);
  return by && at !== null ? [{ id: x.id, task: x.task, by, at }] : [];
}));

/** An index entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseEntry(e: Pick<CoreEntry, "id" | "value" | "seq">): DiscussionEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || typeof v.conversation !== "string" || !ID.test(v.conversation)) return null;
  const item = parseSharedItem(v);
  // Under another id it would be a second entry for one item, or one that hides another's.
  if (!item || e.id !== discussionEntryId(v.app, item.key)) return null;
  const lastSeq = count(v.lastSeq), n = count(v.count), lastAt = past(v.lastAt), last = actor(v.lastBy, v.lastByName);
  if (lastSeq === null || n === null || lastAt === null || !last) return null;
  const r = isObj(v.resolved) ? v.resolved : null, w = isObj(v.with) ? v.with : null;
  const rBy = r && actor(r.by, r.byName), rAt = r && time(r.at), rVia = r ? viaName(r.via) : undefined;
  const decided = parseDecided(v.decided), tasks = parseTasks(v.tasks);
  const wTo = w && actor(w.to, w.toName), wBy = w && actor(w.by, w.byName), wAt = w && time(w.at), wVia = w ? viaName(w.via) : undefined;
  const f = isObj(v.done) ? v.done : null, fBy = f && actor(f.by, f.byName), fFrom = f && actor(f.from, f.fromName), fAt = f && time(f.at), fVia = f ? viaName(f.via) : undefined;
  return {
    id: e.id, app: v.app, key: item.key, title: item.title, conversation: v.conversation, count: Math.min(n, lastSeq), lastSeq, lastAt, last, seq: e.seq,
    ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}),
    ...(rBy && rAt !== null ? { resolved: { by: rBy, at: rAt, ...(rVia ? { via: rVia } : {}) } } : {}),
    ...(wTo && wBy && wAt !== null ? { with: { to: wTo, by: wBy, at: wAt, ...(wVia ? { via: wVia } : {}) } } : {}),
    ...(fBy && fFrom && fAt !== null ? { done: { by: fBy, from: fFrom, at: fAt, ...(fVia ? { via: fVia } : {}) } } : {}),
    ...(decided.length ? { decided } : {}),
    ...(tasks.length ? { tasks } : {}),
  };
}

const decisionValue = (d: Omit<Decision, "was">): Record<string, unknown> => ({ id: d.id, seq: d.seq, text: d.text, by: d.by.id, byName: d.by.name, at: d.at, ...(d.via ? { via: d.via } : {}) });

/** The entry as it is written: flat, one version. */
export function entryValue(e: DiscussionEntry): Record<string, unknown> {
  return {
    v: 1, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, conversation: e.conversation,
    count: e.count, lastSeq: e.lastSeq, lastAt: e.lastAt, lastBy: e.last.id, lastByName: e.last.name,
    ...(e.resolved ? { resolved: { by: e.resolved.by.id, byName: e.resolved.by.name, at: e.resolved.at, ...(e.resolved.via ? { via: e.resolved.via } : {}) } } : {}),
    ...(e.with ? { with: { to: e.with.to.id, toName: e.with.to.name, by: e.with.by.id, byName: e.with.by.name, at: e.with.at, ...(e.with.via ? { via: e.with.via } : {}) } } : {}),
    ...(e.done ? { done: { by: e.done.by.id, byName: e.done.by.name, from: e.done.from.id, fromName: e.done.from.name, at: e.done.at, ...(e.done.via ? { via: e.done.via } : {}) } } : {}),
    ...(e.decided?.length ? { decided: e.decided.map((d) => ({ ...decisionValue(d), ...(d.was ? { was: decisionValue(d.was) } : {}) })) } : {}),
    ...(e.tasks?.length ? { tasks: e.tasks.map((x) => ({ id: x.id, task: x.task, by: x.by.id, byName: x.by.name, at: x.at })) } : {}),
  };
}

export type DiscussionChange =
  /** A message was sent: its seq, and by whom. */
  | { kind: "said"; seq: number; at: number; by: Actor }
  /** What the Portal says the newest message is, when the entry says otherwise. */
  | { kind: "heal"; seq: number; at: number; by: Actor }
  | { kind: "resolve"; at: number; by: Actor; via?: string }
  | { kind: "reopen" }
  /** Handed over, with the message that says so. */
  | { kind: "hand"; seq: number; at: number; by: Actor; to: Actor; via?: string }
  /** It is with nobody any more. Said by whoever had it (`by`), they are done with it; by anybody else, or by nobody, it was taken back. */
  | { kind: "done"; by?: Actor; at?: number; via?: string }
  /** A message is what was decided, in place of the decision `instead` when that one still stands. */
  | { kind: "decide"; decision: Decision; instead?: string }
  /** A message is so no more. `back`: the decision it had taken the place of, which stands again if it still says so. */
  | { kind: "undecide"; id: string; back?: Decision }
  /** A task was made from a message. */
  | { kind: "task"; task: TaskFrom };

/** One more decision does not fit. One that is there already does, and so does one in the place of another. */
export const decisionsFull = (e: Pick<DiscussionEntry, "decided"> | null, id: string, instead?: string): boolean =>
  (e?.decided?.length ?? 0) >= DECISIONS_MAX && !e?.decided?.some((d) => d.id === id || d.id === instead);

const alone = ({ was: _, ...d }: Decision): Omit<Decision, "was"> => d;

/**
 * The entry after a change. A change is put on whatever the newest entry says, so two people writing at once keep both: the
 * later message wins, and neither a message nor "Done" undoes someone's Resolve. Handing over opens a resolved item again. What
 * was decided stays through all of it; whoever marked a message first keeps their name on it, and a full list takes no more.
 */
export function applyChange(current: DiscussionEntry | null, base: { app: string; view?: string; key: string; title: string; conversation: string }, c: DiscussionChange): DiscussionEntry {
  const from: DiscussionEntry = current ?? { ...base, id: discussionEntryId(base.app, base.key), count: 0, lastSeq: 0, lastAt: 0, last: { id: "", name: "" }, seq: 0 };
  // Whoever opens a discussion from their inbox may not know the item's name: that never takes the known one away.
  // Resolving, or marking what was decided, is no word on its name either: this person's Mini may still have the one before a rename.
  const named = c.kind === "said" || c.kind === "hand" || c.kind === "heal" ? base.title || from.title : from.title || base.title;
  const next: DiscussionEntry = { ...from, title: named, conversation: base.conversation, ...(base.view ? { view: base.view } : {}) };
  if ((c.kind === "said" || c.kind === "hand") && c.seq > from.lastSeq || c.kind === "heal") {
    next.lastSeq = next.count = c.seq; next.lastAt = c.at; next.last = c.by;
  }
  if (c.kind === "resolve") next.resolved = { by: c.by, at: c.at, ...(c.via ? { via: c.via } : {}) };
  if (c.kind === "reopen" || c.kind === "hand") delete next.resolved;
  if (c.kind === "done") {
    delete next.with;
    if (from.with) delete next.done;
    if (from.with && c.by && c.by.id === from.with.to.id && c.at !== undefined) next.done = { by: c.by, from: from.with.by, at: c.at, ...(c.via ? { via: c.via } : {}) };
  }
  if (c.kind === "hand") delete next.done;
  if (c.kind === "hand") next.with = { to: c.to, by: c.by, at: c.at, ...(c.via ? { via: c.via } : {}) };
  const had = from.decided ?? [];
  if (c.kind === "decide" && !decisionsFull(from, c.decision.id, c.instead) && !had.some((d) => d.id === c.decision.id)) {
    const old = had.find((d) => d.id === c.instead);
    next.decided = newestFirst([...had.filter((d) => d !== old), old ? { ...c.decision, was: alone(old) } : c.decision]);
  }
  if (c.kind === "undecide") {
    // A decision whose message is gone is no earlier one of another either.
    const left = had.filter((d) => d.id !== c.id).map((d) => (d.was?.id === c.id ? alone(d) : d));
    next.decided = c.back && had.some((d) => d.id === c.id && d.was?.id === c.back?.id) && !left.some((d) => d.id === c.back?.id) ? newestFirst([...left, c.back]) : left;
  }
  if (!next.decided?.length) delete next.decided;
  if (c.kind === "task") next.tasks = keptTasks([...(from.tasks ?? []), c.task]);
  return next;
}

// ---------------------------------------------------------------- the list

export type ListFilter = "open" | "resolved";
/** The list's rows: what is with me first, then the newest talk first. */
export function listRows(entries: Iterable<DiscussionEntry>, filter: ListFilter, me: string | undefined): DiscussionEntry[] {
  const mine = (e: DiscussionEntry) => (me && e.with?.to.id === me ? 0 : 1);
  return [...entries].filter((e) => !!e.resolved === (filter === "resolved")).sort((a, b) => mine(a) - mine(b) || b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1));
}

/** The items something was decided about, resolved ones too: the newest decision first. */
export const decidedRows = (entries: Iterable<DiscussionEntry>): (DiscussionEntry & { decided: Decision[] })[] =>
  [...entries].filter((e): e is DiscussionEntry & { decided: Decision[] } => !!e.decided?.length).sort((a, b) => b.decided[0].at - a.decided[0].at || (a.id < b.id ? -1 : 1));

/** "With Priya, from Sara", with "you" for whoever is reading, and the agent that did it for Sara. */
export function withWords(w: NonNullable<DiscussionEntry["with"]>, me: string | undefined): string {
  const to = w.to.id === me ? "you" : w.to.name, by = w.by.id === me ? "you" : w.by.name;
  return `${w.to.id === w.by.id ? `With ${to}` : `With ${to}, from ${by}`}${w.via ? ` via ${w.via}` : ""}`;
}

/** "Done by Priya", until something is said after it. Empty while it is with somebody, or resolved: another line says that. */
export function doneWords(e: Pick<DiscussionEntry, "with" | "resolved" | "done" | "lastAt">, me: string | undefined): string {
  const d = e.done;
  return !d || e.with || e.resolved || e.lastAt > d.at ? "" : `Done by ${d.by.id === me ? "you" : d.by.name}${d.via ? ` via ${d.via}` : ""}`;
}

/** "Resolved by Priya via Claude", or "You resolved this". */
export function resolvedWords(r: NonNullable<DiscussionEntry["resolved"]>, me: string | undefined): string {
  return `${r.by.id === me ? "You resolved this" : `Resolved by ${r.by.name}`}${r.via ? ` via ${r.via}` : ""}`;
}
