// Open asks (Labs: Creative `labsAsks`). From the "Apps made together" prototype's home feed, where someone posts "I need help
// with X" and others hop in. In Creative an ask is the smallest way to start something together:
//
//     Ana · 5 min ago                                  A second look
//     Can someone look over the onboarding checklist before Friday?
//     [R][L]  2 of 2 in                               [ Start with 2 ]
//
// - An ask says what it needs in one line and what kind of help it wants. The kind decides how many hands it waits for (a
//   co-builder or a quick talk is one person; ideas want a few) and, when it is started, the kind of session it becomes:
//   ideas → a brainstorm, a co-builder → a build session, a second look → a review, a quick talk → a meeting. One choice, not two.
// - Others press the ask's verb ("I have ideas", "Pair up", "I'll look", "Let's talk"); their face hops onto it. Press again to
//   step back. The asker cannot answer their own ask.
// - The asker starts it: the session is listed like any other, opens with the ask already on the board as a question in its
//   first lane (a review's "Questions"), and the ask turns live. The people who were in see "Ana started it with you" and
//   "Hop in"; anyone else can Join. A started ask stays on the list as live for LIVE_MS, then leaves it.
// - The asker can mark it sorted (it leaves the list) or take it down. An ask nobody started leaves the list after ASK_MS.
//
// Asks live in their own room of the workspace or project (ASKS_ROOM), apart from the sessions list, so nothing here changes
// what a session or the list holds until someone starts one. Two kinds of entry, both strict:
//   "a:<uuid>"                 { t: "ask", text, help, by, at, session?, title?, started?, sorted? }
//   "i:<uuid>:<person id>"     { t: "in", ask: "a:<uuid>", by, at }        (one per helper; removed to step back)
// Pure: the screen (Asks.tsx) and the tests share these functions.
import { KIND_LABEL, LANES, LIMITS, newSessionId, oneLine, SESSION_ID, type Card, type Kind, type Person, type SessionInfo } from "./model";
import { cut } from "./cut";

/** The room of a workspace or project that holds its open asks. */
export const ASKS_ROOM = "asks";
/** The Labs setting that shows open asks on Creative's home. */
export const ASKS_LAB_KEY = "labsAsks";
export const asksLab = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[ASKS_LAB_KEY] === true;

/** The kinds of help an ask can want. */
export const HELPS = ["ideas", "build", "look", "talk"] as const;
export type Help = (typeof HELPS)[number];
export const isHelp = (x: unknown): x is Help => typeof x === "string" && (HELPS as readonly string[]).includes(x);
/** What the ask wants, in the words its chip says. */
export const HELP_LABEL: Record<Help, string> = { ideas: "Ideas", build: "A co-builder", look: "A second look", talk: "A quick talk" };
export const HELP_ICON: Record<Help, string> = { ideas: "zap", build: "code", look: "eye", talk: "users" };
/** What a helper presses to hop in. */
export const HELP_VERB: Record<Help, string> = { ideas: "I have ideas", build: "Pair up", look: "I'll look", talk: "Let's talk" };
/** The kind of session the ask becomes when it is started. */
export const HELP_KIND: Record<Help, Kind> = { ideas: "brainstorm", build: "build", look: "review", talk: "meeting" };
/** How many people the ask waits for before it reads as ready. Never a limit: more can hop in. */
export const HELP_WANT: Record<Help, number> = { ideas: 3, build: 1, look: 2, talk: 1 };

/** An ask is at most this long. */
export const ASK_MAX = 200;
/** An ask nobody started leaves the list after a week. */
export const ASK_MS = 7 * 24 * 60 * 60_000;
/** A started ask shows as live this long after it was started. */
export const LIVE_MS = 3 * 60 * 60_000;
/** The list shows this many asks until the person asks for the rest. */
export const ASKS_SHOWN = 3;

export interface Ask {
  t: "ask"; text: string; help: Help; by: Person; at: number;
  /** The session it became, its title and when it was started; null (or absent) until then. */
  session?: string | null; title?: string | null; started?: number | null;
  /** When the asker said it was sorted; null (or absent) while it is open. */
  sorted?: number | null;
}
export interface In { t: "in"; ask: string; by: Person; at: number }
export type AskItem = Ask | In;

const UUID = /^[A-Za-z0-9-]{8,64}$/;
export const newAskId = (uuid: string): string => `a:${uuid}`;
/** The entry that says `person` is in on `ask`: one per person, so pressing twice cannot count twice. */
export const inId = (ask: string, person: string): string => `i:${ask.slice(2)}:${person}`;

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const isOptTime = (x: unknown): boolean => x === undefined || x === null || isTime(x);
function isPerson(x: unknown): x is Person {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const p = x as Record<string, unknown>;
  return Object.keys(p).every((k) => k === "id" || k === "name") && typeof p.id === "string" && p.id.trim() !== "" && p.id.length <= LIMITS.name &&
    typeof p.name === "string" && p.name.length <= LIMITS.name;
}
const ASK_KEYS = new Set(["t", "text", "help", "by", "at", "session", "title", "started", "sorted"]);
const IN_KEYS = new Set(["t", "ask", "by", "at"]);

/** Why an entry of the asks room is refused, or null when it is a good one. Strict: unknown keys are refused. */
export function askEntryProblem(id: string, value: unknown): string | null {
  if (id.length > LIMITS.id) return "The id is too long.";
  if (!value || typeof value !== "object" || Array.isArray(value)) return "An ask entry is an object.";
  const v = value as Record<string, unknown>;
  if (v.t === "ask") {
    if (!/^a:/.test(id) || !UUID.test(id.slice(2))) return "An ask's id starts with a: and a random id.";
    if (Object.keys(v).some((k) => !ASK_KEYS.has(k))) return "An ask has only its own fields.";
    if (typeof v.text !== "string" || v.text.trim() === "" || v.text.length > ASK_MAX) return `An ask says what it needs in ${ASK_MAX} characters or fewer.`;
    if (!isHelp(v.help)) return "An ask wants one of the kinds of help.";
    if (!isPerson(v.by)) return "An ask names who asked.";
    if (!isTime(v.at)) return "An ask says when it was asked.";
    if (v.session !== undefined && v.session !== null && (typeof v.session !== "string" || !SESSION_ID.test(v.session))) return "An ask's session is a session id.";
    if (v.title !== undefined && v.title !== null && (typeof v.title !== "string" || v.title.length > LIMITS.title)) return "An ask's session title is too long.";
    if (!isOptTime(v.started) || !isOptTime(v.sorted)) return "An ask's times are times.";
    return null;
  }
  if (v.t === "in") {
    if (Object.keys(v).some((k) => !IN_KEYS.has(k))) return "Being in on an ask has only its own fields.";
    if (typeof v.ask !== "string" || !/^a:/.test(v.ask) || !UUID.test(v.ask.slice(2))) return "Being in names the ask.";
    if (!isPerson(v.by)) return "Being in names who.";
    if (id !== inId(v.ask, v.by.id)) return "Being in on an ask is kept under the ask and the person.";
    if (!isTime(v.at)) return "Being in says when.";
    return null;
  }
  return "The asks room holds asks and the people in on them.";
}
export const validAskEntry = (id: string, value: unknown): string | null => askEntryProblem(id, value);

export type AskState = "open" | "ready" | "live";
export interface AskView {
  id: string;
  ask: Ask;
  /** The people in on it, first in first, never the asker. */
  helpers: Person[];
  want: number;
  state: AskState;
  /** The person looking asked it. */
  mine: boolean;
  /** The person looking is in on it. */
  imIn: boolean;
}

/** Whether an ask is still on the list at `now`: not sorted, and either live or asked within ASK_MS. */
export function askShown(a: Ask, now: number): boolean {
  if (isTime(a.sorted)) return false;
  if (a.session && isTime(a.started)) return now - a.started < LIVE_MS;
  return now - a.at < ASK_MS;
}

/**
 * The asks on the list for `me` at `now`: live ones first (the newest start first), then ready ones, then open ones, newest
 * first. Entries that fail validation, and helpers of asks that are gone, are left out.
 */
export function asksOf(entries: Iterable<{ id: string; value: unknown }>, me: Pick<Person, "id">, now: number): AskView[] {
  const asks = new Map<string, Ask>();
  const ins = new Map<string, In[]>();
  for (const e of entries) {
    if (askEntryProblem(e.id, e.value) !== null) continue;
    const v = e.value as AskItem;
    if (v.t === "ask") asks.set(e.id, v);
    else { const list = ins.get(v.ask) ?? []; list.push(v); ins.set(v.ask, list); }
  }
  const out: AskView[] = [];
  for (const [id, ask] of asks) {
    if (!askShown(ask, now)) continue;
    const helpers = (ins.get(id) ?? []).filter((i) => i.by.id !== ask.by.id).sort((a, b) => a.at - b.at || a.by.id.localeCompare(b.by.id)).map((i) => i.by);
    const want = HELP_WANT[ask.help];
    const live = !!ask.session && isTime(ask.started);
    out.push({ id, ask, helpers, want, state: live ? "live" : helpers.length >= want ? "ready" : "open", mine: ask.by.id === me.id, imIn: helpers.some((h) => h.id === me.id) });
  }
  const rank: Record<AskState, number> = { live: 0, ready: 1, open: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || ((b.ask.started ?? b.ask.at) - (a.ask.started ?? a.ask.at)) || a.id.localeCompare(b.id));
}

/** Every full name, in plain words: "Ravi", "Ravi and Lena", "Ravi, Lena and Kenji". */
export function namesText(people: readonly Pick<Person, "name">[]): string {
  const names = people.map((p) => p.name.trim() || "Someone");
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** How full an ask is, in words: "Waiting for someone", "1 of 3 in", "Ready: 2 in", "4 in". */
export function inText(v: Pick<AskView, "helpers" | "want">): string {
  const n = v.helpers.length;
  if (n === 0) return v.want === 1 ? "Waiting for someone" : "Waiting for people";
  if (n < v.want) return `${n} of ${v.want} in`;
  return n === v.want ? `Ready: ${n} in` : `${n} in`;
}

/** The one line under an ask that says where it stands, for the person looking. */
export function standText(v: AskView): string {
  const who = v.ask.by.name.trim() || "Someone";
  if (v.state === "live") {
    if (v.mine) return v.helpers.length ? `Started with ${namesText(v.helpers)}` : "You started it";
    return v.imIn ? `${who} started it with you` : `${who} started it`;
  }
  if (v.mine) return v.helpers.length ? `${namesText(v.helpers)} ${v.helpers.length === 1 ? "is" : "are"} in` : inText(v);
  return v.imIn ? (v.helpers.length === 1 ? "You're in" : `You're in with ${v.helpers.length - 1} more`) : inText(v);
}

/** When it was asked, in the plainest words: "Just now", "5 min ago", "2 h ago", "Yesterday", "3 days ago". */
export function agoText(at: number, now: number): string {
  const ago = Math.max(0, now - at);
  if (ago < 60_000) return "Just now";
  if (ago < 60 * 60_000) return `${Math.floor(ago / 60_000)} min ago`;
  if (ago < 24 * 60 * 60_000) return `${Math.floor(ago / (60 * 60_000))} h ago`;
  const days = Math.floor(ago / (24 * 60 * 60_000));
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

/** What the asker's start button says: "Start now" with nobody in, "Start with Ravi", "Start with 3". */
export function startText(v: Pick<AskView, "helpers">): string {
  const n = v.helpers.length;
  return n === 0 ? "Start now" : n === 1 ? `Start with ${v.helpers[0]?.name.trim() || "them"}` : `Start with ${n}`;
}

/** A new ask, or null when there is nothing to ask. */
export function newAsk(text: string, help: Help, by: Person, at: number): Ask | null {
  const line = text.replace(/\s+/g, " ").trim().slice(0, ASK_MAX);
  return line ? { t: "ask", text: line, help, by, at } : null;
}

/** The lane the ask goes into in the session it becomes: a review's "Questions", else the kind's first lane. */
export function askLane(kind: Kind): string {
  const lanes = LANES[kind];
  return (lanes.find((l) => l.id === "question") ?? lanes[0])?.id ?? "";
}

export interface StartPlan {
  session: string;
  /** The row the sessions list gets. */
  info: SessionInfo;
  /** The ask, as the first card on the board: a question written by the asker. */
  card: Card;
  /** The ask, now started. */
  ask: Ask;
}

/**
 * What starting an ask writes: a session of the ask's kind, titled by the ask, listed by `by` (the asker), with the ask as its
 * first card, and the ask marked started. `random` picks the session id, as Home's start does.
 */
export function startPlan(ask: Ask, by: Person, now: number, random: number): StartPlan {
  const kind = HELP_KIND[ask.help];
  const session = newSessionId(now, random);
  const title = oneLine(ask.text, 60) || KIND_LABEL[kind];
  return {
    session,
    info: { title, kind, by, at: now },
    card: { t: "card", text: cut(ask.text, LIMITS.text), lane: askLane(kind), by, at: now, label: "question" },
    ask: { ...ask, session, title, started: now, sorted: null },
  };
}

/** A stable presence hue (0-7) for a person who is not here: the same person always gets the same colour. */
export function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h) % 8;
}
