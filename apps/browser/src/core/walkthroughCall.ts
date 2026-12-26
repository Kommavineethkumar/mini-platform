// How a team hears of a live walkthrough (core/walkthrough.ts) without a code to paste. Two ways, both only by the presenter's press:
//   - the walkthrough is a shared item, so Mini can tell one teammate about it. The item's key says which room and who presents;
//   - it is open to the whole team: an entry in the team's room (`w:<person>`, one for each presenter) that others see as "Join".
// Pure. Neither holds an address or a page's name: those stay in the walkthrough's own room, for whoever the presenter let in.
//
// The entry is said again every minute. When a presenter's computer goes to sleep or closes, nobody can take it away, so one that has
// not been said again for a while is not believed.
import type { CollabEntry } from "@mini/types";
import { COLLAB_ROOM_NAME } from "@mini/types/collab";
import { plainLine } from "./readLater";
import { isObj, isPerson, isText, isTime, type Person } from "./teamPages";

export const CALL_AGAIN_MS = 60_000;
/** Room for a few that were lost, and for two computers whose clocks do not agree. */
export const CALL_STANDS_MS = 5 * 60_000;
export const CALL_TITLE_MAX = 120;

export interface WalkCall { v: 1; room: string; title: string; at: number; by: Person }
export interface WalkCallRow extends WalkCall { id: string }

const ROOM = /^walkthrough-[a-z0-9-]{1,50}$/;
const isRoom = (v: unknown): v is string => typeof v === "string" && ROOM.test(v) && COLLAB_ROOM_NAME.test(v);
export const callId = (person: string): string => `w:${person}`;
export const callTitle = (s: string): string => plainLine(s).slice(0, CALL_TITLE_MAX).trim() || "Walkthrough";
const isCall = (v: unknown): v is WalkCall => isObj(v) && v.v === 1 && isRoom(v.room) && isText(v.title, CALL_TITLE_MAX) && callTitle(v.title) === v.title && isTime(v.at) && isPerson(v.by);

/** What is wrong with a call, null when nothing is, or undefined when the id is not one of theirs. */
export function walkCallProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("w:")) return undefined;
  return isCall(value) && callId(value.by.id) === id ? null : "That is not a walkthrough.";
}

/** The walkthroughs teammates have open to everybody, by their name. Only what the Portal says the presenter wrote as themselves. */
export function walkCallRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): WalkCallRow[] {
  const out: WalkCallRow[] = [];
  for (const e of entries) if (isCall(e.value) && e.value.by.id === e.by && e.id === callId(e.by) && e.by !== me) out.push({ ...e.value, id: e.id });
  return out.sort((a, b) => a.by.name.localeCompare(b.by.name) || (a.id < b.id ? -1 : 1));
}
export const stillCalling = (c: { at: number }, now: number): boolean => Math.abs(now - c.at) < CALL_STANDS_MS;

// ---------------------------------------------------------------- the key of the shared item

const KEY = "walk/";
/** The key Mini names the walkthrough with, or null when the presenter's id does not fit one. */
export function walkKey(o: { room: string; presenter: string }): string | null {
  const key = `${KEY}${o.room}/${encodeURIComponent(o.presenter)}`;
  return isRoom(o.room) && o.presenter !== "" && key.length <= 120 ? key : null;
}
/** The walkthrough a teammate's link names. The key is somebody else's text: anything but a room of ours and a person is no walkthrough. */
export function parseWalkKey(key: string): { room: string; presenter: string } | null {
  if (!key.startsWith(KEY)) return null;
  const [room, id, ...rest] = key.slice(KEY.length).split("/");
  if (!isRoom(room) || !id || rest.length) return null;
  try { const presenter = decodeURIComponent(id); return presenter.length <= 128 ? { room, presenter } : null; } catch { return null; }
}
export const isWalkKey = (key: string): boolean => key.startsWith(KEY);
