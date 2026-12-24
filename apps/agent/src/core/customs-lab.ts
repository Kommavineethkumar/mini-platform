// Customs (labs, moonshots.html#customs), round twenty-six: walls for runs no Agent window starts.
//
// The shell tells only the Agent's own frames which Room a window is in, and only while the lab is on (CONTRACT § 5). A run
// the Agent's window starts carries that Room. A run that starts anywhere else (a schedule the host fires, a bot's turn on
// a task or a mail thread, another app or the bar asking `agent.ask.v1`, a delegated sub-task) had no Room at all, and a
// run with no Room reads every Room: Client Birch's note, or a chat's results and replies kept in Birch, could reach such a
// run and be written into a shared note or reply that Client Atlas then read. The same hole the hallway closed in round
// twenty-four, reached from the background.
//
// So the Agent's window records here whether the lab is on (it knows: the shell sends it a Room or the hallway exactly
// while the lab is on), and the worker reads it: with the lab on, a run that no Agent window started runs in the hallway.
// It reads only what belongs to no Room and what it writes stays shared. The same goes for memory actions another app or
// the person calls directly. This only narrows what a run reads; nothing here widens it, and no caller can name a Room.
//
// The record is the Agent's own storage, written only by its own frames from the shell's `room` message, never from an
// action's input. Until an Agent view has opened since the lab was turned on, the worker cannot know; once turned off, a
// stale "on" only keeps the wall up (narrower) until an Agent view opens again.
import type { KvStore } from "./types";
import { HALLWAY_ROOM, roomFields, type RoomTag } from "./memory/rooms";
import type { MemoryContext } from "./memory/types";

/** Where the Agent's window records whether the Customs lab is on. */
export const CUSTOMS_LAB_KEY = "customs:lab";

/** What the window recorded: the lab on or off, and when it last saw that change. */
export interface CustomsLabRecord {
  on: boolean;
  at: number;
}

/**
 * Record what the Agent's window heard from the shell: on when it was told a Room or the hallway, off when it was told
 * none. Writes only a change, and never writes "off" where nothing was ever recorded, so a Mini that never turned the lab
 * on keeps no record at all. Returns whether it wrote.
 */
export async function noteCustomsLab(kv: Pick<KvStore, "get" | "set">, on: boolean, now: number = Date.now()): Promise<boolean> {
  const cur = await kv.get<CustomsLabRecord>(CUSTOMS_LAB_KEY).catch(() => undefined);
  const was = !!cur && typeof cur === "object" && cur.on === true;
  // Off where nothing (or "off") was recorded is no change, so nothing is written.
  if (was === on) return false;
  await kv.set(CUSTOMS_LAB_KEY, { on, at: now } satisfies CustomsLabRecord);
  return true;
}

/**
 * Is the lab on, as the Agent's window last recorded it? Only a record of `on: true` says so. A store that cannot be read
 * answers on: a run that cannot tell keeps to the hallway, which only reads less.
 */
export async function customsLabOn(kv: Pick<KvStore, "get">): Promise<boolean> {
  try {
    const rec = await kv.get<CustomsLabRecord>(CUSTOMS_LAB_KEY);
    return !!rec && typeof rec === "object" && rec.on === true;
  } catch {
    return true;
  }
}

/** The Room a run that no Agent window started runs in: the hallway while the lab is on, else none (as before). */
export async function backgroundRoom(kv: Pick<KvStore, "get">): Promise<RoomTag | undefined> {
  return (await customsLabOn(kv)) ? HALLWAY_ROOM : undefined;
}

/** The same, as a run's context fields (`{ room }` for the hallway, nothing with the lab off). */
export async function backgroundRoomFields(kv: Pick<KvStore, "get">): Promise<Pick<MemoryContext, "room" | "roomName">> {
  return roomFields(await backgroundRoom(kv));
}

/** The words a stop on a background run shows under its chip, where a run in the hallway says "A run outside your rooms reads…". */
export const BACKGROUND_WALL = "A run started outside the Agent window reads only what belongs to no room.";
