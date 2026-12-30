// Comment pins (Labs): a small pin that anyone in a session can drop on a card or on a spot of the board, holding a short
// thread. People reply, mention each other with @, and resolve the thread when it is talked through.
//
// The idea comes from Vinny's "Apps made together" prototype (its app builder drops a numbered teardrop pin in the
// author's colour and opens a short thread beside it, with Resolve). What is Mini's own:
// - pins live in a room of their own beside the session (`pinsRoomOf`), so any surface can carry them: a lane of cards in
//   Creative today, a part of an app's screen in Builder later. Nothing here knows about lanes or cards beyond an id;
// - a pin on a card follows the card wherever it moves; a pin on a spot keeps its place in its area (a lane here);
// - a busy board stays calm: pins near each other gather into one round bubble that says how many, resolved threads
//   fold away, and a card with several threads shows one pin with a count;
// - the room is told who is writing a reply (presence only, never stored), so a pin can show "Ana is replying";
// - a mention names a person by id as well as by name, so it reaches the right Ana even when two share a name.
//
// Everything in this file is pure, but for what this person has read (kept.ts): the screen (PinBoard.tsx) and the tests share it.
import { KEPT_LONGEST, onDevice } from "./kept";

/** Creative's own Labs switch, in its manifest (default off). */
export const PINS_SETTING = "labsPins";
/** The lab is on only when the setting is exactly `true`. */
export const pinsLab = (settings: Readonly<Record<string, unknown>> | null | undefined): boolean => settings?.[PINS_SETTING] === true;

/** The room that holds a session's pins. A session id is at most 61 characters, so this stays within a room's 64. */
export const pinsRoomOf = (session: string): string => `p.${session}`;

export const PIN_LIMITS = { text: 500, name: 120, id: 256, area: 64, mentions: 8, maxY: 20_000 } as const;

export interface PinPerson { id: string; name: string }

/** Where a pin is: on a card (it follows the card), or on a spot of an area (`x` across it from 0 to 1, `y` down from its top in px). */
export type PinAnchor = { card: string } | { area: string; x: number; y: number };

/** A pin and the first words of its thread. `done` says who resolved it and when; `null` is "opened again". */
export interface Pin { t: "pin"; on: PinAnchor; text: string; by: PinPerson; at: number; to?: PinPerson[]; done?: { by: PinPerson; at: number } | null }
/** A reply in a pin's thread. Each reply is an entry of its own, so two people replying at once never collide. */
export interface PinNote { t: "note"; pin: string; text: string; by: PinPerson; at: number; to?: PinPerson[] }
export type PinItem = Pin | PinNote;

/** `at`: when the portal last took it, where the room says. */
export interface PinEntry<T = PinItem> { id: string; value: T; at?: number }

/** A new pin's id and a new reply's id. `random` is a number in [0, 1). */
export const newPinId = (now: number, random: number): string => `p:${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;
export const newNoteId = (pin: string, now: number, random: number): string => `n:${pin.slice(2)}:${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;

// ---------------------------------------------------------------- validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
export const isPinPerson = (x: unknown): x is PinPerson =>
  isRecord(x) && onlyKeys(x, ["id", "name"]) && isText(x.id, PIN_LIMITS.id) && isText(x.name, PIN_LIMITS.name);

export function isAnchor(x: unknown): x is PinAnchor {
  if (!isRecord(x)) return false;
  if ("card" in x) return Object.keys(x).length === 1 && isText(x.card, PIN_LIMITS.id);
  return onlyKeys(x, ["area", "x", "y"]) && isText(x.area, PIN_LIMITS.area)
    && typeof x.x === "number" && Number.isFinite(x.x) && x.x >= 0 && x.x <= 1
    && typeof x.y === "number" && Number.isFinite(x.y) && x.y >= 0 && x.y <= PIN_LIMITS.maxY;
}

const isMentions = (x: unknown): boolean => x === undefined || (Array.isArray(x) && x.length <= PIN_LIMITS.mentions && x.every(isPinPerson));

/** Why a value cannot be stored in a pins room; null when it can. Only its own keys: nothing else rides along. */
export function pinProblem(x: unknown): string | null {
  if (!isRecord(x)) return "This is not a comment.";
  if (!isPinPerson(x.by) || !isTime(x.at)) return "The comment does not say who wrote it.";
  if (!isText(x.text, PIN_LIMITS.text)) return `Write a comment of up to ${PIN_LIMITS.text} characters.`;
  if (!isMentions(x.to)) return "The people this comment mentions cannot be read.";
  if (x.t === "pin") {
    if (!onlyKeys(x, ["t", "on", "text", "by", "at", "to", "done"])) return "The comment cannot be read.";
    if (!isAnchor(x.on)) return "The comment does not say where it is pinned.";
    if (x.done !== undefined && x.done !== null && !(isRecord(x.done) && onlyKeys(x.done, ["by", "at"]) && isPinPerson(x.done.by) && isTime(x.done.at))) return "Who resolved this comment cannot be read.";
    return null;
  }
  if (x.t === "note") {
    if (!onlyKeys(x, ["t", "pin", "text", "by", "at", "to"])) return "The reply cannot be read.";
    return isText(x.pin, PIN_LIMITS.id) ? null : "The reply does not say which comment it answers.";
  }
  return "This is not a comment.";
}

/** The room's `validate` option. A pin lives under a `p:` id and a reply under `n:`, and each id holds only its own kind. */
export function validPin(id: string, value: unknown): string | null {
  const problem = pinProblem(value);
  if (problem !== null) return problem;
  const t = (value as PinItem).t;
  if (t === "pin" && !id.startsWith("p:")) return "A comment has its own place in a session.";
  if (t === "note" && !id.startsWith("n:")) return "A reply has its own place in a session.";
  return null;
}

// ---------------------------------------------------------------- threads

/** `came`: when other people could first read it. It is what "new" goes by; `at`, when it was written, is what people see. */
export interface PinMessage { id: string; text: string; by: PinPerson; at: number; to: readonly PinPerson[]; came: number }
export interface Thread {
  id: string;
  on: PinAnchor;
  /** The first message (the pin's own words) and every reply, oldest first. */
  messages: PinMessage[];
  by: PinPerson;
  at: number;
  /** When anything last happened: the newest message, or when it was resolved. */
  last: number;
  done: { by: PinPerson; at: number } | null;
  /** Everyone who wrote in it, in the order they first did. */
  people: PinPerson[];
  /** Messages from other people since this person last read it. */
  unread: number;
  /** Someone mentioned this person in a message they have not read yet. */
  forMe: boolean;
  /** Only this person wrote in it, so they may take it away whole. */
  mineAlone: boolean;
}

/** Apart by more than this, when a reply says it was written is not when it came: it waited offline, or its writer's clock is off. */
const CAME_APART_MS = 60_000;
/** When a reply came. Nobody changes one, so the portal's time is from its first and only write. */
const cameAt = (at: number, taken: number | undefined): number => (taken !== undefined && Math.abs(taken - at) > CAME_APART_MS ? taken : at);
/** The time a thread is read up to once its messages are: the newest one from somebody else. 0 when there is none. */
export const readUpTo = (t: Pick<Thread, "messages">, me: string): number => Math.max(0, ...t.messages.filter((m) => m.by.id !== me).map((m) => m.came));

/**
 * The threads of a room, open ones first (the most recently active first), then the resolved ones. `seen` is when this
 * person last read each thread; a reply to a pin that is gone counts for nothing.
 */
export function threadsOf(entries: Iterable<PinEntry<unknown>>, me: string, seen: Readonly<Record<string, number>> = {}): Thread[] {
  const pins = new Map<string, Thread>();
  const notes: { id: string; note: PinNote; came: number }[] = [];
  for (const e of entries) {
    if (validPin(e.id, e.value) !== null) continue;
    const v = e.value as PinItem;
    if (v.t === "pin") {
      const first: PinMessage = { id: e.id, text: v.text, by: v.by, at: v.at, to: v.to ?? [], came: v.at };
      pins.set(e.id, { id: e.id, on: v.on, messages: [first], by: v.by, at: v.at, last: v.at, done: v.done ?? null, people: [], unread: 0, forMe: false, mineAlone: true });
    } else notes.push({ id: e.id, note: v, came: cameAt(v.at, e.at) });
  }
  for (const { id, note, came } of notes) pins.get(note.pin)?.messages.push({ id, text: note.text, by: note.by, at: note.at, to: note.to ?? [], came });
  const out = [...pins.values()];
  for (const t of out) {
    t.messages.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    // The pin's own words always open its thread, even if a clock wrote a reply "before" it.
    const head = t.messages.findIndex((m) => m.id === t.id);
    if (head > 0) t.messages.unshift(...t.messages.splice(head, 1));
    const read = seen[t.id] ?? 0;
    const people = new Map<string, PinPerson>();
    for (const m of t.messages) {
      if (!people.has(m.by.id)) people.set(m.by.id, m.by);
      if (m.at > t.last) t.last = m.at;
      if (m.by.id !== me && m.came > read) {
        t.unread++;
        if (m.to.some((p) => p.id === me)) t.forMe = true;
      }
    }
    if (t.done && t.done.at > t.last) t.last = t.done.at;
    t.people = [...people.values()];
    t.mineAlone = t.people.length === 1 && t.people[0]?.id === me;
  }
  out.sort((a, b) => Number(!!a.done) - Number(!!b.done) || b.last - a.last || (a.id < b.id ? -1 : 1));
  return out;
}

/** The ids to remove to take a thread away: the pin and every reply to it. */
export const threadIds = (t: Pick<Thread, "messages">): string[] => t.messages.map((m) => m.id);

/** How the board counts its comments, in words: "3 open comments", "No open comments". */
export function openText(n: number): string {
  return n === 0 ? "No open comments" : n === 1 ? "1 open comment" : `${n} open comments`;
}

/** A thread's replies in words, for a pin's label: "Ana's comment, 2 replies". */
export function threadLabel(t: Pick<Thread, "by" | "messages" | "done" | "unread">, me: string): string {
  const who = t.by.id === me ? "Your comment" : `${t.by.name}'s comment`;
  const replies = t.messages.length - 1;
  const r = replies === 0 ? "" : replies === 1 ? ", 1 reply" : `, ${replies} replies`;
  const u = t.unread > 0 ? `, ${t.unread} new` : "";
  return `${who}${r}${u}${t.done ? ", resolved" : ""}`;
}

/** A short time for a message: "now", "4 min", "2 h", or the date. */
export function shortTime(at: number, now: number, locale?: string): string {
  const s = Math.max(0, now - at) / 1000;
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86_400) return `${Math.round(s / 3600)} h`;
  try { return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at); } catch { return new Date(at).toDateString(); }
}

// ---------------------------------------------------------------- mentions

/** The word being typed after an "@" right before the caret, with where the "@" is; null when the caret is not in one. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s|\(/.test(before[at - 1] ?? ""))) return null;
  const query = before.slice(at + 1);
  // A name has at most two spaces in it ("Ana de Souza"), and a new line ends it.
  if (/[\n@]/.test(query) || query.length > 40 || (query.match(/ /g)?.length ?? 0) > 2) return null;
  return { start: at, query };
}

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The people a query may mean, the best first: names that start with it, then names with a word that starts with it. */
export function suggestPeople(query: string, people: readonly PinPerson[], me: string, max = 5): PinPerson[] {
  const q = folded(query.trim());
  const seen = new Set<string>();
  const scored: { p: PinPerson; s: number }[] = [];
  for (const p of people) {
    if (p.id === me || seen.has(p.id)) continue;
    seen.add(p.id);
    const n = folded(p.name);
    const s = q === "" ? 2 : n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : -1;
    if (s >= 0) scored.push({ p, s });
  }
  scored.sort((a, b) => a.s - b.s || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, max).map((x) => x.p);
}

/** Put "@Name " in place of the "@query" being typed. Returns the new text and where the caret goes. */
export function insertMention(text: string, at: { start: number; query: string }, p: PinPerson): { text: string; caret: number } {
  const end = at.start + 1 + at.query.length;
  const put = `@${p.name} `;
  return { text: text.slice(0, at.start) + put + text.slice(end).replace(/^ /, ""), caret: at.start + put.length };
}

/** The people still mentioned in `text` (their "@Name" is in it), from those picked while writing; at most a few. */
export function mentionsIn(text: string, picked: readonly PinPerson[]): PinPerson[] {
  const out: PinPerson[] = [];
  const t = folded(text);
  for (const p of picked) {
    if (out.length >= PIN_LIMITS.mentions || out.some((o) => o.id === p.id)) continue;
    const i = t.indexOf(`@${folded(p.name)}`);
    if (i < 0) continue;
    const after = t[i + 1 + p.name.length];
    if (after === undefined || !/[\p{L}\p{N}]/u.test(after)) out.push(p);
  }
  return out;
}

/** A message split into plain words and the mentions in it, for drawing a mention as a chip. */
export function splitMentions(text: string, to: readonly PinPerson[]): ({ text: string } | { person: PinPerson })[] {
  if (to.length === 0) return [{ text }];
  const names = [...to].sort((a, b) => b.name.length - a.name.length);
  const out: ({ text: string } | { person: PinPerson })[] = [];
  let i = 0, from = 0;
  while (i < text.length) {
    const hit = text[i] === "@" ? names.find((p) => text.startsWith(`@${p.name}`, i)) : undefined;
    if (hit) {
      if (i > from) out.push({ text: text.slice(from, i) });
      out.push({ person: hit });
      i += 1 + hit.name.length;
      from = i;
    } else i++;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

// ---------------------------------------------------------------- keeping a busy board calm

export interface Point { id: string; x: number; y: number }
export interface Cluster { ids: string[]; x: number; y: number }

/**
 * Points near each other (closer than `r`) gathered into one cluster, placed at their middle. Greedy and stable: the same
 * points always gather the same way, whatever order they come in.
 */
export function clusterPoints(points: readonly Point[], r: number): Cluster[] {
  const sorted = [...points].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  const out: (Cluster & { sx: number; sy: number })[] = [];
  for (const p of sorted) {
    const near = out.find((c) => Math.hypot(c.x - p.x, c.y - p.y) < r);
    if (near) {
      near.ids.push(p.id);
      near.sx += p.x; near.sy += p.y;
      near.x = near.sx / near.ids.length; near.y = near.sy / near.ids.length;
    } else out.push({ ids: [p.id], x: p.x, y: p.y, sx: p.x, sy: p.y });
  }
  return out.map(({ ids, x, y }) => ({ ids, x, y }));
}

/** Where each of `n` pins of an opened cluster goes, around its middle: a small fan, never on top of each other. */
export function fanOut(n: number, radius: number): { dx: number; dy: number }[] {
  if (n <= 1) return [{ dx: 0, dy: 0 }];
  const out: { dx: number; dy: number }[] = [];
  // An arc above the bubble, wider the more pins there are, up to a full circle.
  const full = n >= 6;
  const spread = full ? Math.PI * 2 : Math.PI * 0.3 * (n - 1);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 - (full ? 0 : spread / 2) + (full ? (spread * i) / n : (spread * i) / (n - 1));
    out.push({ dx: Math.round(Math.cos(a) * radius), dy: Math.round(Math.sin(a) * radius) });
  }
  return out;
}

// ---------------------------------------------------------------- what this person has read

const SEEN_KEY = "creative.pins.seen";
const SEEN_SESSIONS = 40;
const SEEN_THREADS = 200;

/** When this person last read each thread of a session, on this device. */
export function readSeen(session: string, store: Pick<Storage, "getItem"> = onDevice): Record<string, number> {
  try {
    const all = JSON.parse(store.getItem(SEEN_KEY) ?? "{}") as unknown;
    const mine = isRecord(all) ? all[session] : undefined;
    if (!isRecord(mine)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(mine)) if (isTime(v)) out[k] = v;
    return out;
  } catch { return {}; }
}

/** Mark a thread read up to `at`. Old sessions and threads are let go so the record stays small. */
export function writeSeen(session: string, thread: string, at: number, store: Pick<Storage, "getItem" | "setItem"> = onDevice): Record<string, number> {
  let all: Record<string, Record<string, number>> = {};
  try { const read = JSON.parse(store.getItem(SEEN_KEY) ?? "{}") as unknown; if (isRecord(read)) all = read as typeof all; } catch { /* start again */ }
  const mine = { ...(isRecord(all[session]) ? all[session] : {}) };
  mine[thread] = Math.max(at, mine[thread] ?? 0);
  const threads = Object.entries(mine).sort((a, b) => b[1] - a[1]).slice(0, SEEN_THREADS);
  const next: Record<string, Record<string, number>> = { [session]: Object.fromEntries(threads) };
  for (const [k, v] of Object.entries(all)) if (k !== session && Object.keys(next).length < SEEN_SESSIONS) next[k] = v;
  // Kept short enough to be stored (kept.ts): the sessions read longest ago go first, never this one.
  let text = JSON.stringify(next);
  for (const old of Object.keys(next).reverse()) { if (text.length <= KEPT_LONGEST || old === session) break; delete next[old]; text = JSON.stringify(next); }
  try { store.setItem(SEEN_KEY, text); } catch { /* full or refused: it is only a convenience */ }
  return next[session] ?? {};
}

/** The hue (0 to 7) a person's pin takes: their colour here when they are here, else a steady one from their id. */
export function pinHue(p: PinPerson, here: ReadonlyMap<string, number>): number {
  const h = here.get(p.id);
  if (h !== undefined) return ((Math.trunc(h) % 8) + 8) % 8;
  let x = 0x811c9dc5;
  for (let i = 0; i < p.id.length; i++) { x ^= p.id.charCodeAt(i); x = Math.imul(x, 0x01000193); }
  return (x >>> 0) % 8;
}
