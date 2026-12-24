// Customs (labs, moonshots.html#customs), round forty-two: walls on panes.
//
// The hub: "A wall hangs on Rooms, not panes: move a pane into the other Room and it moves behind the wall." Its demo is the
// Atlas portal open in a Browser pane in Client Atlas, read by a run that then writes Birch's brief. Rounds one to
// forty-one walled what runs wrote (the Agent's memory, a chat's turns, Notes notes and workspace files a run wrote), but
// what the person put in a Room themselves was not walled at all: a run in Client Birch could list the person's tabs and,
// with their once-per-task approval, read the Atlas portal tab sitting in Client Atlas, or open a note the person had
// dragged into Atlas.
//
// So, while the lab is on, the shell also tells the Agent what each Room holds, by app and entry id only (`room.panes`,
// CONTRACT § 5: a Room's panes' tabs, the pile it was made from and its members). The Agent's own window records that here
// (`customs:panes`, written only from the shell's `room` message, never from an action's input). A run in another Room (or
// the hallway, or a run no Agent window started):
// - never gets such a Browser tab or Notes note in what the Browser or Notes returns (a tab list, a note list, a search): it
//   is taken out, and the run is told how many stayed in which Room, never a title, an address or an id;
// - cannot read, act on, group or change such a tab or note by its id: the call is not sent at all.
// Each such stop is a "Kept at the border" chip (kind `panes`) with "Ask in <Room> instead"; nothing is brought across, since
// the tab or note is the person's, in the Room they put it in, and they can open it there themselves.
//
// This only narrows what a run reads or does; nothing here widens it. A run with no Room (the lab off) is never walled, and
// what sits in the run's own Room or in the hallway (in no Room) stays as it was.
import { isHallway, type RoomTag } from "./memory/rooms";
import type { CustomsStop } from "./memory/customs";
import type { KvStore } from "./types";

/** Where the Agent's window records what the person put in each Room. */
export const PANES_KEY = "customs:panes";

/** The apps whose items these walls cover, and how each names one: the Browser's tabs and Notes' notes. */
export const PANES_BROWSER = "dev.mini.browser";
export const PANES_NOTES = "dev.mini.notes";

/** The Room a stop names when the record could not be read; such a stop gets no chip (there is no Room to ask in). */
export const UNKNOWN_PANES_ROOM = "_unknown";

const MAX_ROOMS = 50;
const MAX_ITEMS = 400;
const MAX_NAME = 80;
const ITEM = /^[\x21-\x7e]{1,200}$/;
/**
 * An entry id: up to 200 characters with no control characters and no space at either end. Wider than an app id, since an
 * Editor row's id is the file's path (round fifty-one), which may hold spaces or letters outside ASCII.
 */
const ITEM_ID = /^(?!\s)[^\p{Cc}]{1,200}(?<!\s)$/u;
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** How deep an input or output is looked through: a list, a group's tab ids, a widget's items. */
const MAX_DEPTH = 4;

/** One Room as recorded: its id, name, and each item as `app\u0000id`. */
interface PanesRoom {
  id: string;
  name: string;
  items: string[];
}
/** The record: every Room the shell listed, newest message wins. */
export interface PanesRecord {
  at: number;
  rooms: PanesRoom[];
}

/** Where each item sits: `app\u0000id` to its Room. */
export type PaneRooms = Map<string, RoomTag>;

const keyOf = (app: string, id: string) => `${app}\u0000${id}`;
// eslint-disable-next-line no-control-regex
const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "");

/** The shell's `room.panes`, cleaned: undefined when the message carries no Room at all (the lab off). */
export function panesFromShell(raw: unknown): PanesRoom[] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const list = (raw as { panes?: unknown }).panes;
  if (!Array.isArray(list)) return [];
  const out: PanesRoom[] = [];
  for (const p of list.slice(0, MAX_ROOMS)) {
    if (!p || typeof p !== "object") continue;
    const q = p as { id?: unknown; name?: unknown; items?: unknown };
    if (typeof q.id !== "string" || !ROOM_ID.test(q.id) || !Array.isArray(q.items)) continue;
    const items = [...new Set(q.items.slice(0, MAX_ITEMS).flatMap((x) => {
      const it = x as { app?: unknown; id?: unknown } | null;
      return it && typeof it === "object" && typeof it.app === "string" && typeof it.id === "string" && ITEM.test(it.app) && ITEM_ID.test(it.id) ? [keyOf(it.app, it.id)] : [];
    }))];
    if (items.length) out.push({ id: q.id, name: cleanName(q.name), items });
  }
  return out;
}

/**
 * Record what the Agent's window heard from the shell: what each Room holds. A message with no Room (the lab off) changes
 * nothing: a run with no Room is never walled, and a stale record only keeps a wall up. Writes only a change. Never throws.
 */
export async function notePanes(kv: Pick<KvStore, "get" | "set">, raw: unknown, now: number = Date.now()): Promise<boolean> {
  const rooms = panesFromShell(raw);
  if (!rooms) return false;
  try {
    const cur = await kv.get<PanesRecord>(PANES_KEY).catch(() => undefined);
    if (cur && typeof cur === "object" && JSON.stringify(cur.rooms) === JSON.stringify(rooms)) return false;
    if (!cur && !rooms.length) return false;
    await kv.set(PANES_KEY, { at: now, rooms } satisfies PanesRecord);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where each item sits, from the Agent's own storage. Empty when nothing was ever recorded; `undefined` when the record
 * cannot be read, and the caller then holds back what looks like a tab or a note (a run that cannot tell reads less).
 */
export async function readPaneRooms(kv: Pick<KvStore, "get">): Promise<PaneRooms | undefined> {
  try {
    const rec = await kv.get<unknown>(PANES_KEY);
    const map: PaneRooms = new Map();
    if (!rec || typeof rec !== "object") return map;
    const rooms = (rec as { rooms?: unknown }).rooms;
    if (!Array.isArray(rooms)) return map;
    for (const r of rooms.slice(0, MAX_ROOMS)) {
      if (!r || typeof r !== "object") continue;
      const q = r as { id?: unknown; name?: unknown; items?: unknown };
      if (typeof q.id !== "string" || !ROOM_ID.test(q.id) || !Array.isArray(q.items)) continue;
      const tag: RoomTag = { id: q.id, ...(cleanName(q.name) ? { name: cleanName(q.name) } : {}) };
      for (const k of q.items.slice(0, MAX_ITEMS)) if (typeof k === "string" && !map.has(k)) map.set(k, tag);
    }
    return map;
  } catch {
    return undefined;
  }
}

/** The app these walls know an action by: the Browser's or Notes' own actions, and no other app's. */
export function paneApp(action: { id: string; appId?: string }): string | undefined {
  if (action.appId === PANES_BROWSER || (!action.appId && action.id.startsWith("browser."))) return PANES_BROWSER;
  if (action.appId === PANES_NOTES && action.id.startsWith("notes.")) return PANES_NOTES;
  return undefined;
}

/** Is `key` walled off from a run in `here`: kept in a Room that is not the run's own. */
function walledRoom(rooms: PaneRooms, key: string, here: RoomTag): RoomTag | undefined {
  const r = rooms.get(key);
  return r && (isHallway(here.id) || r.id !== here.id) ? r : undefined;
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The ids a call names, by app: the Browser's `tabId`, `tabIds` and `ungroup` (anywhere in the input); Notes' `id` and `ids`. */
function namedIds(app: string, input: unknown): string[] {
  const keys = app === PANES_BROWSER ? new Set(["tabId", "tabIds", "ungroup"]) : new Set(["id", "ids", "noteId"]);
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) walk(x, depth + 1); return; }
    if (!plain(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (keys.has(k)) {
        if (typeof x === "string") out.push(x);
        else if (Array.isArray(x)) for (const y of x.slice(0, 200)) if (typeof y === "string") out.push(y);
      } else if (app === PANES_BROWSER) walk(x, depth + 1); // a group's `tabIds` sits one level down
    }
  };
  walk(input, 0);
  return out.filter((x) => ITEM_ID.test(x));
}

/** The stop for `count` items kept in `room`. `itemId` is the app's short name, never an item's id. */
function panesStop(room: string, roomName: string | undefined, app: string, count: number): CustomsStop {
  return { room, ...(roomName ? { roomName } : {}), itemId: app === PANES_BROWSER ? "tab" : "note", kind: "panes", count: Math.max(1, Math.min(count, 9999)) };
}

/**
 * Before a Browser or Notes call is sent: the stop when it names a tab or a note the person put in another Room than
 * `here`. The call must then not be sent. `rooms` undefined (the record could not be read) stops any call that names one.
 */
export function panesCallStop(rooms: PaneRooms | undefined, action: { id: string; appId?: string }, input: unknown, here: RoomTag | undefined): CustomsStop | undefined {
  if (!here) return undefined;
  const app = paneApp(action);
  if (!app) return undefined;
  const ids = namedIds(app, input);
  if (!ids.length) return undefined;
  if (!rooms) return panesStop(UNKNOWN_PANES_ROOM, undefined, app, 1);
  for (const id of ids) {
    const r = walledRoom(rooms, keyOf(app, id), here);
    if (r) return panesStop(r.id, r.name, app, ids.filter((x) => walledRoom(rooms, keyOf(app, x), here)?.id === r.id).length);
  }
  return undefined;
}

/** What a Browser or Notes result held back, per other Room. */
export interface PanesKept {
  output: unknown;
  stops: CustomsStop[];
}

/**
 * After a Browser or Notes call returns: the output with every tab or note the person put in another Room than `here` taken
 * out (from any list or field; a result that is itself one becomes `{ customs }`), and one stop per Room it kept. With no
 * Room nothing changes; with `rooms` undefined everything that looks like a tab or a note is held back.
 */
export function wallPanesOutput(rooms: PaneRooms | undefined, action: { id: string; appId?: string }, output: unknown, here: RoomTag | undefined): PanesKept {
  const app = here ? paneApp(action) : undefined;
  if (!here || !app) return { output, stops: [] };
  const kept = new Map<string, { roomName?: string; count: number }>();
  const walled = (v: unknown): boolean => {
    if (!plain(v)) return false;
    const id = typeof v.id === "string" ? v.id : app === PANES_BROWSER && typeof v.tabId === "string" ? v.tabId : undefined;
    if (!id || !ITEM_ID.test(id)) return false;
    let room: RoomTag | undefined;
    if (rooms) {
      room = walledRoom(rooms, keyOf(app, id), here);
      if (!room) return false;
    } else if (typeof v.url !== "string" && typeof v.title !== "string" && typeof v.text !== "string") return false;
    const key = room?.id ?? UNKNOWN_PANES_ROOM;
    const k = kept.get(key);
    if (k) k.count++;
    else kept.set(key, { ...(room?.name ? { roomName: room.name } : {}), count: 1 });
    return true;
  };
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) return v;
    if (Array.isArray(v)) return v.filter((x) => !walled(x)).map((x) => walk(x, depth + 1));
    if (!plain(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (walled(x)) continue;
      out[k] = walk(x, depth + 1);
    }
    return out;
  };
  const top = walled(output);
  const next = top ? { customs: app === PANES_BROWSER ? "This tab is in another room." : "This note is in another room." } : walk(output, 0);
  const stops = [...kept.entries()].map(([room, k]) => panesStop(room, k.roomName, app, k.count));
  return { output: stops.length ? next : output, stops };
}

/** "1 tab" or "3 notes": what a panes stop counts, in words. */
export function panesWords(stop: Pick<CustomsStop, "itemId" | "count">): string {
  const n = Math.max(1, stop.count ?? 1);
  const noun = paneNoun(stop.itemId);
  return n === 1 ? `1 ${noun}` : `${n} ${noun}s`;
}

/**
 * What a panes stop's item is called: a Browser tab, a Notes note, or (round fifty-one, `customs-pane-apps.ts`) a workspace
 * file pinned in the Editor or a Terminal session.
 */
export function paneNoun(itemId: string | undefined): string {
  return itemId === "tab" ? "tab" : itemId === "file" ? "workspace file" : itemId === "session" ? "terminal session" : "note";
}

/**
 * What the run reads in place of what stayed out. Names the Room (the person's own) and how many, never a title or an id.
 * The same in a Room and in the hallway: what the person put in a Room is never brought across.
 */
export function panesCustomsNote(stop: Pick<CustomsStop, "room" | "roomName" | "count" | "itemId">, o: { refused?: boolean } = {}): string {
  const noun = paneNoun(stop.itemId);
  if (stop.room === UNKNOWN_PANES_ROOM) {
    return o.refused
      ? `Mini could not tell which room this ${noun} is in, so the call was not made.`
      : `Mini could not tell which room these ${noun}s are in, so they were held back.`;
  }
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  const n = Math.max(1, stop.count ?? 1);
  const what = o.refused
    ? `This ${noun} is one the person put in ${where}, so the call was not made.`
    : `${panesWords(stop)} the person put in ${where} ${n === 1 ? "was" : "were"} left out of this result.`;
  return `${what} Do not try to reach it another way; suggest the person ask in that room${stop.itemId === "session" ? ", or start a session of your own" : ""}.`;
}

// Round forty-five: the tab a call reaches without naming one. The Browser's tab actions take an optional `tabId`; with none
// they act on the agent's most recently used tab, whichever Room it sits in, and a screenshot's result does not even say
// which tab it was. The run's guard already sends later calls to the tab the run's first page opened (`guard.scope`), but
// a run whose first Browser call is a read, a click, a screenshot or a snapshot, a `check_url` that reuses a tab, and a
// call whose run tab the person has since moved into another Room all reached past the wall before the output was walled.
// So, after the guard fills in the run's tab, the call is checked again: a named tab in another Room is stopped as above, a
// page opened with no tab named opens one of the run's own, and any other call that names no tab is not sent while some
// Room this run is walled from holds a Browser tab (or the record cannot be read). Nothing here widens what a call reaches.

/**
 * The Browser's actions that pick "the agent's latest tab" when the call names none: every Browser action whose `tabId` is
 * optional, but for NO_LATEST_TAB_ACTIONS (a test reads the Browser's manifest to keep this list whole). Agent storage is the
 * site of that tab, so its four actions belong here: left out, a run walled from a Room could read or write the storage of the site a tab in another Room is on.
 */
export const LATEST_TAB_ACTIONS: ReadonlySet<string> = new Set([
  "browser.navigate.v1", "browser.search.v1", "browser.read.v1", "browser.page.transcript.v1", "browser.page.compare.v1", "browser.click.v1", "browser.type.v1",
  "browser.screenshot.v1", "browser.check_url.v1", "browser.snapshot.v1", "browser.fill.v1", "browser.press.v1",
  "browser.select.v1", "browser.hover.v1", "browser.scroll.v1", "browser.wait_for.v1", "browser.console.v1",
  "browser.network.v1", "browser.fill_form.v1",
  "browser.agent_storage.get.v1", "browser.agent_storage.set.v1", "browser.agent_storage.remove.v1", "browser.agent_storage.list.v1",
]);
/** Of those, the ones that can open a tab of their own instead (`newTab: true`). */
const OPENS_TAB: ReadonlySet<string> = new Set(["browser.navigate.v1", "browser.search.v1", "browser.check_url.v1"]);
/**
<<<<<<< HEAD
 * The Browser's actions with an optional `tabId` that never fall back to the latest tab: a page watch, a try of one, or one
 * answer from a page reads the address in its own input, signed in nowhere, and `tabId` only says which tab the person has it
 * open in, so that a private one is refused. (The answer is also only for the person's own press: the Browser refuses an agent.)
=======
 * The Browser's actions with an optional `tabId` that never fall back to the latest tab: a page watch, a try of one, or an
 * answer from a page reads the address in its own input, signed in nowhere, and `tabId` only says which tab the person has
 * it open in, so that a private one is refused.
>>>>>>> origin/main
 */
export const NO_LATEST_TAB_ACTIONS: ReadonlySet<string> = new Set(["browser.watch.try.v1", "browser.watch.create.v1", "browser.watch.edit.v1", "browser.page.answer.v1"]);

/** Does some Room that `here` is walled from hold a Browser tab? */
export function walledTabsFor(rooms: PaneRooms, here: RoomTag): boolean {
  const prefix = `${PANES_BROWSER}\u0000`;
  for (const k of rooms.keys()) if (k.startsWith(prefix) && walledRoom(rooms, k, here)) return true;
  return false;
}

/** What the check of a scoped Browser call decided: stop it at the border, refuse it for naming no tab, or send `input`. */
export type ScopedTabCheck = { stop: CustomsStop } | { noTab: true } | { input: Record<string, unknown> } | undefined;

/**
 * The second look at a Browser call, once the run's guard has filled in the run's own tab (`scoped`). `undefined` sends the
 * call as it is. With no Room, or for any other app, nothing changes.
 */
export function scopedTabCheck(rooms: PaneRooms | undefined, action: { id: string; appId?: string }, scoped: unknown, here: RoomTag | undefined): ScopedTabCheck {
  if (!here || paneApp(action) !== PANES_BROWSER) return undefined;
  const stop = panesCallStop(rooms, action, scoped, here);
  if (stop) return { stop };
  if (!LATEST_TAB_ACTIONS.has(action.id)) return undefined;
  const input = plain(scoped) ? scoped : {};
  if (typeof input.tabId === "string" && input.tabId) return undefined;
  if (OPENS_TAB.has(action.id) && input.newTab === true) return undefined;
  if (rooms && !walledTabsFor(rooms, here)) return undefined;
  if (OPENS_TAB.has(action.id)) return { input: { ...input, newTab: true } };
  return { noTab: true };
}

/** What the run reads when a Browser call named no tab while tabs in another Room are walled. Never a Room, a title or an id. */
export function noTabCustomsNote(): string {
  return "This call names no tab, and tabs the person put in another room are walled from this run, so Mini could not tell which tab it would reach and the call was not made. Open the page with browser.navigate.v1 first; the calls after it use the tab it opens.";
}
