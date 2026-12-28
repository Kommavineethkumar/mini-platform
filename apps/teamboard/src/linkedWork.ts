// Linked work: a note, a board, a session, a web page or an event that was added to a task ("Add to a task…" in other apps). These are the
// links a whole team can open, so Board keeps them in a room of its own beside the board and a task itself does not change; what
// only this person can open is privateWork.ts. Notes, Canvas, Creative and Schedule open Board with small view params under one key,
// `addWork`, and so does Mini for a shared record of an app made in Builder (`made`, docs/design/made-app-links.md); every other app sends an intent (taskLinks.ts). An event is shared only that way, because Schedule then says that everyone
// on this board sees it; one that came by the intent may be an Only me event, so it stays private. When an event is: meetingTimes.ts. Pure: what is read, how it is kept, and the words. AddWork.tsx asks,
// WorkLinks.tsx draws, useBoardWork.ts keeps.
import { COLLAB_LIMITS, type Context } from "@mini/types";
import { appNameFromId } from "@mini/types/appNames";
import { recordOfKey } from "@mini/types/recordLinks";
import { SHARED_PARAM, parseSharedKey } from "@mini/types/sharedItem";
import { sha256Hex } from "@mini/sdk/sha256";
import { SOURCE_LIMITS, sourceKey, sourceUrl } from "@mini/sdk/source";

/** Board's own room for links, in the same scope as the board. */
export const WORK_ROOM = "board.work";
export const ADD_WORK_KEY = "addWork";
/** View params come back with a restored layout long after the press, so what is older than this is not offered. */
export const ADD_WORK_MAX_AGE_MS = 10 * 60_000;
/** What was already offered on this device, so the same view params are acted on once. */
export const ADD_WORK_SEEN_KEY = "mini.teamboard.addwork.v1";
export const ADD_WORK_SEEN_MAX = 20;
export const WORK_TITLE_MAX = 120;
export const WORK_PER_TASK = 20;
/** The most a room holds; the portal refuses the next one. */
export const WORK_PER_BOARD = COLLAB_LIMITS.roomEntries;

export const WORK_APPS = {
  notes: { id: "dev.mini.notes", name: "Notes", icon: "note" },
  canvas: { id: "dev.mini.canvas", name: "Canvas", icon: "lay1" },
  creative: { id: "dev.mini.creative", name: "Creative", icon: "users" },
  browser: { id: "dev.mini.browser", name: "Browser", icon: "globe" },
  schedule: { id: "dev.mini.schedule", name: "Schedule", icon: "cal" },
} as const;
export type WorkApp = keyof typeof WORK_APPS;
/** Where a thing is from: one of Mini's own apps above, or an app that somebody made in Builder. Which one that is, its way back says. */
export type WorkFrom = WorkApp | "made";
/** The apps that send `addWork`, and that ask by name which tasks an item is on. */
export const ADD_WORK_APPS = ["notes", "canvas", "creative", "schedule"] as const;
type AddWorkFrom = (typeof ADD_WORK_APPS)[number] | "made";

export type WorkBack = { noteId: string } | { go?: string; board?: string } | { session: string; title: string; kind: string; /** One card of the session, when the link is about that card. */ card?: string } | { url: string; quote?: string } | { eventId: string; day: string } | MadeBack;
/** A record that a made app shares with its workspace: the app, and the key Mini knows the record by. */
export interface MadeBack { app: string; key: string }
/** What a sender hands over: where it is from, one line to show, and the view params that open it again there. */
export interface Work { from: WorkFrom; title: string; back: WorkBack }
/** One link as kept in the room, under `workKey(task, work)`. */
export interface StoredWork extends Work { t: "work"; v: 1; task: string; at: number }
export interface WorkLink extends StoredWork { key: string }

export const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isFrom = (v: unknown): v is WorkFrom => typeof v === "string" && (v === "made" || Object.hasOwn(WORK_APPS, v));
export const isAddWorkApp = (v: unknown): v is AddWorkFrom => v === "made" || ADD_WORK_APPS.some((a) => a === v);
const matches = (v: unknown, rule: RegExp): v is string => typeof v === "string" && rule.test(v);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** One line with words in it, as it was sent: never cut or cleaned here. */
export const isTitle = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= WORK_TITLE_MAX && !CONTROL.test(v);
export const only = (r: Record<string, unknown>, keys: readonly string[]) => Object.keys(r).every((k) => keys.includes(k));

const HANDOFF_ID = /^[a-z0-9]{16}$/;
export const TASK_ID = /^[^\s:]{1,200}$/;
const NOTE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
// The same patterns as Canvas's own links (apps/canvas/src/links.ts LINK_RULES).
const SHAPES = /^[a-z0-9]{1,16}:\d{1,9}(?:,[a-z0-9]{1,16}:\d{1,9}){0,23}$/;
const BOARD = /^[A-Za-z0-9._-]{1,64}$/;
// The same as Creative's own params (apps/creative/src/model.ts parseParams).
const SESSION = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const KINDS = ["meeting", "brainstorm", "build", "review"];
// The same as a card's own id (apps/creative/src/landing.ts CARD_ID): what the card was made under, or `l:` and a digest for one
// carried over from last time. Never the id of anything else a session keeps (a vote, an answer).
const CARD = /^(?:l:)?[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
// What Schedule opens one event with (apps/schedule/src/openAt.ts readEventAt): its id, and a day it is on.
const EVENT_ID = /^[A-Za-z0-9._:-]{1,256}$/;
/** A day of the calendar: no February 30. */
const isDay = (v: unknown): v is string => {
  if (!matches(v, /^\d{4}-\d{2}-\d{2}$/)) return false;
  const at = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === v;
};
const APP_ID = /^(?=.{1,100}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
export const isAppId = (v: unknown): v is string => typeof v === "string" && APP_ID.test(v);
/** The record a made app opens for this key. Null for one of Mini's own apps, whose things have their own way back, and for any other key. */
export function madeBack(app: unknown, key: unknown): MadeBack | null {
  const clean = parseSharedKey(key);
  return isAppId(app) && !app.startsWith("dev.mini.") && clean !== null && recordOfKey(clean) ? { app, key: clean } : null;
}
/** Words to find on a page: as the Browser reads them (`{ url, quote }`). */
const isQuote = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= SOURCE_LIMITS.quote && !CONTROL.test(v);

/** The way back, exactly as that app reads it; null for anything else, an extra key too. */
export function readBack(from: WorkFrom, v: unknown): WorkBack | null {
  const b = rec(v);
  if (!b) return null;
  if (from === "made") return only(b, ["app", "key"]) ? madeBack(b.app, b.key) : null;
  if (from === "notes") return only(b, ["noteId"]) && matches(b.noteId, NOTE_ID) ? { noteId: b.noteId } : null;
  if (from === "canvas") {
    if (!only(b, ["go", "board"])) return null;
    if (b.go !== undefined && !matches(b.go, SHAPES)) return null;
    if (b.board !== undefined && !matches(b.board, BOARD)) return null;
    return { ...(b.go !== undefined ? { go: b.go } : {}), ...(b.board !== undefined ? { board: b.board } : {}) };
  }
  // An address is taken only as `sourceUrl` leaves it: http(s), without a password, a session or a tracker in it.
  if (from === "browser") {
    if (!only(b, ["url", "quote"]) || typeof b.url !== "string" || sourceUrl(b.url) !== b.url || (b.quote !== undefined && !isQuote(b.quote))) return null;
    return { url: b.url, ...(b.quote !== undefined ? { quote: b.quote } : {}) };
  }
  if (from === "schedule") return only(b, ["eventId", "day"]) && matches(b.eventId, EVENT_ID) && isDay(b.day) ? { eventId: b.eventId, day: b.day } : null;
  if (!only(b, ["session", "title", "kind", "card"]) || (b.card !== undefined && !matches(b.card, CARD))) return null;
  return matches(b.session, SESSION) && isTitle(b.title) && typeof b.kind === "string" && KINDS.includes(b.kind)
    ? { session: b.session, title: b.title, kind: b.kind, ...(b.card !== undefined ? { card: b.card } : {}) } : null;
}

export const readWork = (v: unknown): Work | null => {
  const r = rec(v);
  if (!r || !isFrom(r.from) || !isTitle(r.title)) return null;
  const back = readBack(r.from, r.back);
  return back && { from: r.from, title: r.title, back };
};

export type AddWorkRead = { ok: true; id: string; work: Work } | { ok: false; id?: string; message: string };

const again = (from: unknown): string => (isAddWorkApp(from) && from !== "made" ? `Try again from ${WORK_APPS[from].name}.` : "Try again from the app you came from.");
export const usedWords = (from: WorkFrom): string => `This was already sent to Board once, so nothing was added. ${again(from)}`;

/** What a sender put in the view params. Null when it is not there at all; anything not exactly as agreed is refused in words. */
export function readAddWork(params: unknown, now: number): AddWorkRead | null {
  const raw = rec(params)?.[ADD_WORK_KEY];
  if (raw === undefined || raw === null) return null;
  const r = rec(raw);
  const id = r && matches(r.id, HANDOFF_ID) ? r.id : undefined;
  const no = (message: string): AddWorkRead => ({ ok: false, ...(id ? { id } : {}), message });
  const work = r && r.v === 1 && isAddWorkApp(r.from) ? readWork(r) : null;
  if (!r || !id || !work || typeof r.at !== "number" || !Number.isFinite(r.at)) return no(`Board could not read what was sent, so nothing was added. ${again(r?.from)}`);
  if (Math.abs(now - r.at) > ADD_WORK_MAX_AGE_MS) return no(`This was sent to Board more than 10 minutes ago, so nothing was added. ${again(r.from)}`);
  return { ok: true, id, work };
}

export const readSeen = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => matches(x, HANDOFF_ID)).slice(-ADD_WORK_SEEN_MAX) : []);
export const withSeen = (v: unknown, id: string): string[] => [...readSeen(v).filter((x) => x !== id), id].slice(-ADD_WORK_SEEN_MAX);

/**
 * What makes two links the same thing: the note, the session (whatever it is called now), one card of it, the page (whatever
 * words on it), the event (every date of one that repeats, whichever day it was added from), the record (whatever it is named now), or the shapes in any order on that board. So one thing is one link on a task, on every device, even when two
 * people add it at once.
 */
function sameThing(w: Pick<Work, "back">): string {
  const b = w.back;
  if ("url" in b) return sourceKey({ kind: "page", url: b.url });
  if ("noteId" in b) return `notes ${b.noteId}`;
  if ("session" in b) return b.card === undefined ? `creative ${b.session}` : `creative ${b.session} ${b.card}`;
  if ("eventId" in b) return `schedule ${b.eventId}`;
  if ("key" in b) return `made ${b.app} ${b.key}`;
  return `canvas ${b.board ?? ""} ${[...new Set((b.go ?? "").split(","))].sort().join(",")}`;
}
export const isSameWork = (a: Pick<Work, "back">, b: Pick<Work, "back">): boolean => sameThing(a) === sameThing(b);
export const workKey = (task: string, w: Work): string => `w:${task}:${sha256Hex(sameThing(w)).slice(0, 16)}`;

/** The entry to keep, with its key; null when the task's id cannot be part of one. */
export function linkOf(task: string, w: Work, at: number): WorkLink | null {
  return TASK_ID.test(task) ? { key: workKey(task, w), t: "work", v: 1, task, from: w.from, title: w.title, back: w.back, at } : null;
}
export const stored = ({ key: _key, ...value }: WorkLink): StoredWork => value;

/** An entry of the room as a link, or null. Anyone who can write to the board can write here, so it is read as strictly as an arrival. */
export function readLink(key: string, value: unknown): WorkLink | null {
  const r = rec(value);
  if (r?.t !== "work" || r.v !== 1 || !matches(r.task, TASK_ID) || typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
  const work = readWork(r);
  return work && workKey(r.task, work) === key ? { key, t: "work", v: 1, task: r.task, ...work, at: r.at } : null;
}

export type LinksByTask = ReadonlyMap<string, readonly WorkLink[]>;
export const NO_LINKS: LinksByTask = new Map();
/** The links of each task, oldest first, the same on every device. */
export function linksByTask(entries: Iterable<{ id: string; value: unknown }>): LinksByTask {
  const out = new Map<string, WorkLink[]>();
  for (const e of entries) {
    const link = readLink(e.id, e.value);
    if (!link) continue;
    const list = out.get(link.task);
    if (list) list.push(link); else out.set(link.task, [link]);
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  return out;
}

export const countWords = (n: number): string => `${n} linked ${n === 1 ? "item" : "items"}`;
export const ALREADY = "Already on this task";
export const FULL_TASK = `A task holds ${WORK_PER_TASK} links at most. Remove one on the task first.`;
export const FULL_BOARD = "This board has no room for more links. Remove some that are no longer needed, then try again.";
export const VIEW_ONLY = "You can view this board but not add anything to its tasks.";

/** A page's site, as people say it. */
export const siteOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };
/** What everyone on a team's board gets of a link: for a page its title and address, never the words someone picked on it. */
export const forTeam = (w: Work): Work => ("url" in w.back ? { ...w, back: { url: w.back.url } } : w);

export const APPS_PATH = "/api/v1/apps?context=current";
export interface OpenHost { request: (method: string, path: string) => Promise<unknown>; openView: (o: { app: string; view: string; params: Record<string, unknown>; /** A place of the person's own, shown beside this one. */ context?: Context; beside?: boolean }) => void }
/** A view of an app to open. `name` is what the app is called when Mini's own list does not say. */
export interface OpenAt { app: string; name: string; view: string; params: Record<string, unknown> }
/** Opens a view in its app. Null when it went; else why it did not, in words. A list that cannot be read stops nothing. */
export async function openAt(to: OpenAt, host: OpenHost): Promise<string | null> {
  let name = to.name;
  try {
    const apps = await host.request("GET", APPS_PATH).catch(() => null);
    if (Array.isArray(apps)) {
      const there = rec(apps.find((a) => rec(a)?.id === to.app));
      if (!there) return `${name} is not installed here. Install it from the Library, then try again.`;
      if (isTitle(there.name)) name = there.name;
      if (there.enabled === false) return `${name} is turned off. Turn it on in the Library, then try again.`;
    }
    host.openView({ app: to.app, view: to.view, params: to.params });
    return null;
  } catch { return `${name} could not be opened. Try again.`; }
}
/** The app a thing is in, and the view params that open it there: for a record, the key alone, as a teammate's link to it does. */
export function wayTo(w: Pick<Work, "from" | "back">): { id: string; name: string; icon: string; params: Record<string, unknown> } {
  if ("key" in w.back) return { id: w.back.app, name: appNameFromId(w.back.app), icon: "box", params: { [SHARED_PARAM]: w.back.key } };
  // Only a record has no app of Mini's own, and it is read above.
  return { ...WORK_APPS[w.from as WorkApp], params: { ...w.back } };
}
export const openWork = (w: Work, host: OpenHost): Promise<string | null> => { const { id, name, params } = wayTo(w); return openAt({ app: id, name, view: "main", params }, host); };
