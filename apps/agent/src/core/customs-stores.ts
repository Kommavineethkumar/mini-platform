// Customs (labs, moonshots.html#customs), round fifty-three: walls on other apps' shared stores.
//
// Round thirty-five walled what a run writes into Notes and named "other apps' shared stores" as not built. That was the
// widest way left around the wall: a run in Client Atlas could put "400 seats at 12% off" into a Board task, a Capital
// backlog item, a Recipe or a Check-in, and a later run in Client Birch, in any chat, could list that app and read it. None
// of these apps is told which Room a window is in.
//
// So the Agent keeps which items a run in a Room wrote through another app's actions, in its own storage (`customs:stores`:
// the item's id, the app's id and name, the Room and when; nothing is added to the item or to the app). A write is a call
// whose action has a side effect and whose name says it writes words (create, add, save, update, write, comment, post,
// draft, plan, queue, close, promote); the item is the one the call names (`id`, or `<noun>Id` for its own noun) or the one
// it returns (`id`, `<noun>Id`, or an object under its noun). A run in another Room (or the hallway, or a run no Agent
// window started):
// - never gets such an item in what any covered app returns (a list, a search, a widget's items, an item in a field): it is
//   taken out, and the run is told how many stayed in which Room, never their text or ids. Ids are matched across apps, so
//   a Board task a Capital call made is walled in Board's own list too;
// - cannot read, change, comment on, delete or run such an item by its id: the call is not sent at all.
// Each stop is a "Kept at the border" chip (kind `stores`) with "Ask in <Room> instead"; nothing is brought across, since
// the item belongs to its app, not to the Agent.
//
// Covered: every app's actions except the Agent's own memory, Notes, Files, the Editor, the Terminal and the Browser (each
// has its own wall) and the Reader (a run there only keeps a reading position in the person's own library). This only
// narrows what a run reads or changes; nothing here widens it. A run with no Room (the lab off) is never walled and records
// nothing. Items the person makes in the app itself, and items a run writes in the hallway, stay shared.
//
// Round fifty-seven: a person's MCP tools (`mcp.<server>.<tool>`) too. Their names and results have shapes of their own, so
// customs-mcp.ts reads them: a tool named `create_issue` writes, the item is the id its JSON result returns, a later run in
// another Room gets every object, string or line that names it left out, and a call that names it anywhere is not sent.
import { IdFinder, isMcpAction, isMcpWrite, mcpCallNames, mcpNamesAnId, mcpServerKey, mcpWrittenItems, wallMcpResult } from "./customs-mcp";
import { cleanRoom, isHallway, type RoomTag } from "./memory/rooms";
import type { CustomsStop } from "./memory/customs";
import { updateKv } from "./store";
import { AGENT_APP_ID, type KvStore } from "./types";

/** Where the record is kept in the Agent's own storage. */
export const STORES_ROOMS_KEY = "customs:stores";
/** The most items the record keeps; the oldest go first. */
export const MAX_STORE_ITEMS = 1000;
/** The Room a stop names when the record could not be read; such a stop gets no chip (there is no Room to ask in). */
export const UNKNOWN_STORES_ROOM = "_unknown";
/** The longest app name a stop keeps, for the chip. */
export const MAX_APP_NAME = 40;

/**
 * Apps with a wall of their own, or none needed (see above). The retired Chromium spike (`dev.mini.browser-chromium`) is not
 * here: an old install of it may still be on a computer, and leaving it out only walls it, never opens it.
 */
const OWN_WALLS = new Set([
  AGENT_APP_ID,
  "dev.mini.notes",
  "dev.mini.files",
  "dev.mini.editor",
  "dev.mini.terminal",
  "dev.mini.browser",
  "dev.mini.reader",
]);
const APP_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;
/** An item id worth walling: long enough that it names one item, not a count or a flag. */
const ITEM_ID = /^[A-Za-z0-9_.:-]{6,128}$/;
/** The words in an action's name that say it writes an item's words. */
const WRITE_WORDS = new Set(["create", "add", "save", "update", "write", "comment", "post", "draft", "plan", "queue", "close", "promote"]);
/** How deep an output is looked through for items: a list, a widget's items, an item in a field. */
const MAX_DEPTH = 4;

/** One item a run wrote in a Room. */
export interface StoreItemRoom {
  id: string;
  app: string;
  appName?: string;
  room: string;
  roomName?: string;
  at: number;
}

export type StoreRooms = ReadonlyMap<string, StoreItemRoom>;

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const itemId = (v: unknown): string | undefined => (typeof v === "string" && ITEM_ID.test(v) ? v : undefined);
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this strips from an app name
const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_APP_NAME) : "");

/** Is this an action these walls cover? Any app's, except those with a wall of their own. */
export function isStoreAction(action: { id: string; appId?: string }): boolean {
  return typeof action.appId === "string" && APP_ID.test(action.appId) && !OWN_WALLS.has(action.appId) && !action.id.startsWith("agent.");
}

/** The words of an action's name, without its version: `teamboard.task.create.v1` is task, create. */
function nameWords(actionId: string): string[] {
  return actionId.split(".").slice(1).filter((w) => !/^v\d+$/.test(w));
}

/** Does this call write an item's words? A side effect, and a writing word in its name. */
export function isStoreWrite(action: { id: string; appId?: string; sideEffect?: string }): boolean {
  if (isMcpAction(action)) return isMcpWrite(action);
  return !!action.sideEffect && action.sideEffect !== "none" && nameWords(action.id).some((w) => WRITE_WORDS.has(w));
}

/** Words as nouns, singular too: `recipes` is recipes and recipe. */
function asNouns(words: readonly string[]): string[] {
  const ok = words.filter((w) => /^[a-z]{2,30}$/.test(w));
  return [...new Set(ok.flatMap((w) => (w.endsWith("s") ? [w, w.slice(0, -1)] : [w])))];
}

/**
 * The items a write names or returns. What it names: `id`, or `<noun>Id` for a noun of the action's own name (so a routine
 * made for a recipe walls the routine, not the recipe). What it returns: `id`, `<noun>Id`, an object under a noun of the
 * action's name or its app's (`recipes.save` returns `recipe`), or its one object with an id (a task another app made).
 */
export function writtenItems(action: { id: string; appId?: string }, input: unknown, output: unknown): string[] {
  if (isMcpAction(action)) return mcpWrittenItems(action, input, output);
  const own = asNouns(nameWords(action.id));
  const all = asNouns([action.id.split(".")[0] ?? "", ...nameWords(action.id)]);
  const out = new Set<string>();
  const take = (v: unknown) => {
    const id = itemId(v);
    if (id) out.add(id);
  };
  if (plain(input)) {
    take(input.id);
    for (const n of own) take(input[`${n}Id`]);
  }
  if (plain(output)) {
    take(output.id);
    for (const n of all) {
      take(output[`${n}Id`]);
      const inner = output[n];
      if (plain(inner)) take(inner.id);
    }
    const inners = Object.values(output).filter((v) => plain(v) && itemId(v.id) !== undefined);
    if (inners.length === 1) take((inners[0] as Record<string, unknown>).id);
  }
  return [...out];
}

/** The record as stored, checked: anything malformed is dropped, never a throw. One per item, the latest kept. */
export function readStoreRooms(raw: unknown): StoreItemRoom[] {
  if (!Array.isArray(raw)) return [];
  const by = new Map<string, StoreItemRoom>();
  for (const v of raw) {
    if (!plain(v)) continue;
    const id = itemId(v.id);
    const app = typeof v.app === "string" && APP_ID.test(v.app) ? v.app : undefined;
    const tag = cleanRoom({ id: v.room, name: v.roomName });
    if (!id || !app || !tag || isHallway(tag.id)) continue;
    const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
    const prev = by.get(id);
    if (prev && prev.at > at) continue;
    const appName = cleanName(v.appName);
    by.set(id, { id, app, ...(appName ? { appName } : {}), room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), at });
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-MAX_STORE_ITEMS);
}

/** Reads the record from the Agent's storage. `undefined` when it cannot be read: the caller then holds back (reads less). */
export async function readStoresRooms(kv: Pick<KvStore, "get">): Promise<StoreRooms | undefined> {
  try {
    return new Map(readStoreRooms(await kv.get<unknown>(STORES_ROOMS_KEY)).map((r) => [r.id, r]));
  } catch {
    return undefined;
  }
}

/** The record for `id` when a run in `here` may not reach it: written in another Room. */
function walledItem(rooms: StoreRooms, id: unknown, here: RoomTag): StoreItemRoom | undefined {
  const key = itemId(id);
  const r = key ? rooms.get(key) : undefined;
  return r && r.room !== here.id ? r : undefined;
}

/** The app's short id, which a stop carries in place of the item's id (never shown to the model). */
const appKey = (app: string): string => (app.split(".").pop() ?? "app").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "app";

/** The stop for `count` items an app keeps, written in `room`. Never names an item. */
function storesStop(room: string, roomName: string | undefined, app: string, appName: string | undefined, count: number): CustomsStop {
  return { room, ...(roomName ? { roomName } : {}), itemId: appKey(app), kind: "stores", ...(appName ? { appName: cleanName(appName) } : {}), count: Math.max(1, Math.min(count, 9999)) };
}

/** The ids a call names in its input: `id`, and any `<something>Id`. */
function namedIds(input: unknown): string[] {
  if (!plain(input)) return [];
  return Object.entries(input).filter(([k]) => k === "id" || /^[a-z][A-Za-z]{0,40}Id$/.test(k)).map(([, v]) => itemId(v)).filter((v): v is string => !!v);
}

/**
 * Before a call is sent: the stop when it names an item a run wrote in another Room than `here`. The call must then not be
 * sent. `rooms` undefined (the record could not be read) stops any call that names an id, with no Room named.
 */
export function storesCallStop(rooms: StoreRooms | undefined, action: { id: string; appId?: string; appName?: string }, input: unknown, here: RoomTag | undefined): CustomsStop | undefined {
  if (!here || !isStoreAction(action)) return undefined;
  if (isMcpAction(action)) return mcpCallStop(rooms, action, input, here);
  const ids = namedIds(input);
  if (!ids.length) return undefined;
  if (!rooms) return storesStop(UNKNOWN_STORES_ROOM, undefined, action.appId ?? "app", action.appName, 1);
  for (const id of ids) {
    const r = walledItem(rooms, id, here);
    if (r) return storesStop(r.room, r.roomName, action.appId ?? r.app, action.appName ?? r.appName, 1);
  }
  return undefined;
}

/** What a result held back, per other Room. */
export interface StoresKept {
  output: unknown;
  stops: CustomsStop[];
}

/** Words an item carries when the record cannot be read: then only what looks like an item with words is held back. */
const WORDY = ["title", "text", "notes", "body", "name", "markdown", "instructions", "summary"];

/**
 * After a call returns: the output with every item a run wrote in another Room than `here` taken out (from any list, a
 * widget's items, or an item in a field; a result that is itself such an item becomes `{ customs }`), and one stop per Room. With no Room, or an action not covered, nothing changes; with `rooms` undefined every item with words is held back.
 */
export function wallStoresOutput(rooms: StoreRooms | undefined, action: { id: string; appId?: string; appName?: string }, output: unknown, here: RoomTag | undefined): StoresKept {
  if (!here || !isStoreAction(action)) return { output, stops: [] };
  if (isMcpAction(action)) return wallMcpOutput(rooms, action, output, here);
  // Named by the app the run was reading (a Board task Capital made shows up in Board), per other Room.
  const app = action.appId ?? "app";
  const kept = new Map<string, { room: string; roomName?: string; count: number }>();
  const walled = (v: unknown): boolean => {
    if (!plain(v) || !itemId(v.id)) return false;
    let r: StoreItemRoom | undefined;
    if (rooms) {
      r = walledItem(rooms, v.id, here);
      if (!r) return false;
    } else if (!WORDY.some((k) => typeof v[k] === "string")) return false;
    const room = r?.room ?? UNKNOWN_STORES_ROOM;
    const k = kept.get(room);
    if (k) k.count++;
    else kept.set(room, { room, ...(r?.roomName ? { roomName: r.roomName } : {}), count: 1 });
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
  const next = top ? { customs: "This item is kept in another room." } : walk(output, 0);
  const stops = [...kept.values()].map((k) => storesStop(k.room, k.roomName, app, action.appName, k.count));
  return { output: stops.length ? next : output, stops };
}

/** The ids written in another Room than `here`, by lower-case id, and a finder for them. */
function walledIds(rooms: StoreRooms, here: RoomTag): { by: Map<string, StoreItemRoom>; finder: IdFinder } {
  const by = new Map<string, StoreItemRoom>();
  for (const r of rooms.values()) if (r.room !== here.id) by.set(r.id.toLowerCase(), r);
  return { by, finder: new IdFinder([...by.values()].map((r) => r.id)) };
}

/** An MCP call that names an item written in another Room anywhere in its input (round fifty-seven). */
function mcpCallStop(rooms: StoreRooms | undefined, action: { id: string; appName?: string }, input: unknown, here: RoomTag): CustomsStop | undefined {
  const key = mcpServerKey(action.id);
  if (!rooms) return mcpNamesAnId(input) ? storesStop(UNKNOWN_STORES_ROOM, undefined, key, action.appName, 1) : undefined;
  const { by, finder } = walledIds(rooms, here);
  const hit = mcpCallNames(finder, input);
  const r = hit ? by.get(hit) : undefined;
  return r ? storesStop(r.room, r.roomName, key, action.appName ?? r.appName, 1) : undefined;
}

/** An MCP result with what was written in other Rooms left out, one stop per Room (round fifty-seven). */
function wallMcpOutput(rooms: StoreRooms | undefined, action: { id: string; appName?: string }, output: unknown, here: RoomTag): StoresKept {
  const key = mcpServerKey(action.id);
  if (!rooms) {
    // The record cannot be read: nothing the tool returned is known to be shared, so all of it is held back.
    const held = plain(output) ? { ...output, text: storesCustomsNote({ room: UNKNOWN_STORES_ROOM }), content: [], ...(output.structuredContent !== undefined ? { structuredContent: null } : {}) } : { customs: storesCustomsNote({ room: UNKNOWN_STORES_ROOM }) };
    return { output: held, stops: [storesStop(UNKNOWN_STORES_ROOM, undefined, key, action.appName, 1)] };
  }
  const { by, finder } = walledIds(rooms, here);
  const w = wallMcpResult(finder, output);
  if (!w.found.size) return { output, stops: [] };
  const kept = new Map<string, { room: string; roomName?: string; count: number }>();
  for (const id of w.found) {
    const r = by.get(id);
    if (!r) continue;
    const k = kept.get(r.room);
    if (k) k.count++;
    else kept.set(r.room, { room: r.room, ...(r.roomName ? { roomName: r.roomName } : {}), count: 1 });
  }
  return { output: w.output, stops: [...kept.values()].map((k) => storesStop(k.room, k.roomName, key, action.appName, k.count)) };
}

/** "1 item in Board", "3 items in Capital": what a stop names, in words. */
export function storesWords(stop: Pick<CustomsStop, "count"> & { appName?: string }): string {
  const n = Math.max(1, stop.count ?? 1);
  const app = stop.appName ? ` in ${stop.appName}` : " in another app";
  return `${n === 1 ? "1 item" : `${n} items`}${app}`;
}

/**
 * What the run reads in place of what stayed out. Names the Room (the person's own), the app and how many, never an item.
 * The same in a Room and in the hallway: an item is never brought across, so the one way is to ask in that Room.
 */
export function storesCustomsNote(stop: Pick<CustomsStop, "room" | "roomName" | "count"> & { appName?: string }, o: { refused?: boolean } = {}): string {
  if (stop.room === UNKNOWN_STORES_ROOM) {
    return o.refused
      ? "Mini could not tell which room this item was written in, so the call was not made."
      : "Mini could not tell which room these items were written in, so they were held back.";
  }
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  const n = Math.max(1, stop.count ?? 1);
  const what = o.refused
    ? `This item was written in ${where} and stays there, so the call was not made.`
    : `${storesWords(stop)} written in ${where} ${n === 1 ? "was" : "were"} left out of this result.`;
  return `${what} Do not try to reach it another way; suggest the person ask in that room.`;
}

/**
 * After a write succeeds in a Room: record the items it named or returned as written there, so other Rooms are walled from
 * them. Not in the hallway (a run there read only what belongs to no Room, so what it writes stays shared) and not with no
 * Room. Returns the ids recorded. Never throws.
 */
export async function recordStoreWrite(kv: KvStore, action: { id: string; appId?: string; appName?: string; sideEffect?: string }, input: unknown, output: unknown, here: RoomTag | undefined, at: number): Promise<string[]> {
  if (!here || isHallway(here.id) || !isStoreAction(action) || !isStoreWrite(action)) return [];
  const ids = writtenItems(action, input, output);
  if (!ids.length) return [];
  const appName = cleanName(action.appName);
  // An MCP item is kept under its server (`mcp-linear`), which the record reads as an app id.
  const app = isMcpAction(action) ? mcpServerKey(action.id).toLowerCase() : action.appId;
  try {
    await updateKv<unknown>(kv, STORES_ROOMS_KEY, (cur) => readStoreRooms([
      ...readStoreRooms(cur),
      ...ids.map((id) => ({ id, app, ...(appName ? { appName } : {}), room: here.id, ...(here.name ? { roomName: here.name } : {}), at })),
    ]));
    return ids;
  } catch {
    return [];
  }
}
