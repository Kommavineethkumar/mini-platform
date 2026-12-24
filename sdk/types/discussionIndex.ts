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
/** A name a teammate's Mini wrote: one line, no hidden characters, not endless. */
const cleanName = (v: unknown): string => parseSharedItem({ key: "n", title: v })?.title.slice(0, NAME_MAX) ?? "A teammate";
/** The agent or app that did something for a person, or undefined: they did it themselves. */
export const viaName = (v: unknown): string | undefined => parseSharedItem({ key: "n", title: v })?.title.slice(0, NAME_MAX);
export const actor = (id: unknown, name: unknown): Actor | null => (typeof id === "string" && ID.test(id) ? { id, name: cleanName(name) } : null);

/** An index entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseEntry(e: Pick<CoreEntry, "id" | "value" | "seq">): DiscussionEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || typeof v.conversation !== "string" || !ID.test(v.conversation)) return null;
  const item = parseSharedItem(v);
  // Under another id it would be a second entry for one item, or one that hides another's.
  if (!item || e.id !== discussionEntryId(v.app, item.key)) return null;
  const lastSeq = count(v.lastSeq), n = count(v.count), lastAt = time(v.lastAt), last = actor(v.lastBy, v.lastByName);
  if (lastSeq === null || n === null || lastAt === null || !last) return null;
  const r = isObj(v.resolved) ? v.resolved : null, w = isObj(v.with) ? v.with : null;
  const rBy = r && actor(r.by, r.byName), rAt = r && time(r.at), rVia = r ? viaName(r.via) : undefined;
  const wTo = w && actor(w.to, w.toName), wBy = w && actor(w.by, w.byName), wAt = w && time(w.at), wVia = w ? viaName(w.via) : undefined;
  return {
    id: e.id, app: v.app, key: item.key, title: item.title, conversation: v.conversation, count: Math.min(n, lastSeq), lastSeq, lastAt, last, seq: e.seq,
    ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}),
    ...(rBy && rAt !== null ? { resolved: { by: rBy, at: rAt, ...(rVia ? { via: rVia } : {}) } } : {}),
    ...(wTo && wBy && wAt !== null ? { with: { to: wTo, by: wBy, at: wAt, ...(wVia ? { via: wVia } : {}) } } : {}),
  };
}

/** The entry as it is written: flat, one version. */
export function entryValue(e: DiscussionEntry): Record<string, unknown> {
  return {
    v: 1, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, conversation: e.conversation,
    count: e.count, lastSeq: e.lastSeq, lastAt: e.lastAt, lastBy: e.last.id, lastByName: e.last.name,
    ...(e.resolved ? { resolved: { by: e.resolved.by.id, byName: e.resolved.by.name, at: e.resolved.at, ...(e.resolved.via ? { via: e.resolved.via } : {}) } } : {}),
    ...(e.with ? { with: { to: e.with.to.id, toName: e.with.to.name, by: e.with.by.id, byName: e.with.by.name, at: e.with.at, ...(e.with.via ? { via: e.with.via } : {}) } } : {}),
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
  | { kind: "done" };

/**
 * The entry after a change. A change is put on whatever the newest entry says, so two people writing at once keep both: the
 * later message wins, and neither a message nor "Done" undoes someone's Resolve. Handing over opens a resolved item again.
 */
export function applyChange(current: DiscussionEntry | null, base: { app: string; view?: string; key: string; title: string; conversation: string }, c: DiscussionChange): DiscussionEntry {
  const from: DiscussionEntry = current ?? { ...base, id: discussionEntryId(base.app, base.key), count: 0, lastSeq: 0, lastAt: 0, last: { id: "", name: "" }, seq: 0 };
  // Whoever opens a discussion from their inbox may not know the item's name: that never takes the known one away.
  const next: DiscussionEntry = { ...from, title: base.title || from.title, conversation: base.conversation, ...(base.view ? { view: base.view } : {}) };
  if ((c.kind === "said" || c.kind === "hand") && c.seq > from.lastSeq || c.kind === "heal") {
    next.lastSeq = next.count = c.seq; next.lastAt = c.at; next.last = c.by;
  }
  if (c.kind === "resolve") next.resolved = { by: c.by, at: c.at, ...(c.via ? { via: c.via } : {}) };
  if (c.kind === "reopen" || c.kind === "hand") delete next.resolved;
  if (c.kind === "done") delete next.with;
  if (c.kind === "hand") next.with = { to: c.to, by: c.by, at: c.at, ...(c.via ? { via: c.via } : {}) };
  return next;
}

// ---------------------------------------------------------------- the list

export type ListFilter = "open" | "resolved";
/** The list's rows: what is with me first, then the newest talk first. */
export function listRows(entries: Iterable<DiscussionEntry>, filter: ListFilter, me: string | undefined): DiscussionEntry[] {
  const mine = (e: DiscussionEntry) => (me && e.with?.to.id === me ? 0 : 1);
  return [...entries].filter((e) => !!e.resolved === (filter === "resolved")).sort((a, b) => mine(a) - mine(b) || b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1));
}

/** "With Priya, from Sara", with "you" for whoever is reading, and the agent that did it for Sara. */
export function withWords(w: NonNullable<DiscussionEntry["with"]>, me: string | undefined): string {
  const to = w.to.id === me ? "you" : w.to.name, by = w.by.id === me ? "you" : w.by.name;
  return `${w.to.id === w.by.id ? `With ${to}` : `With ${to}, from ${by}`}${w.via ? ` via ${w.via}` : ""}`;
}

/** "Resolved by Priya via Claude", or "You resolved this". */
export function resolvedWords(r: NonNullable<DiscussionEntry["resolved"]>, me: string | undefined): string {
  return `${r.by.id === me ? "You resolved this" : `Resolved by ${r.by.name}`}${r.via ? ` via ${r.via}` : ""}`;
}
