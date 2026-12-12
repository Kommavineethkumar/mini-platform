// Customs (labs), round sixty-five: a wall on the side chat (moonshots.html#customs, LABS-BUILT.md "Customs").
//
// The side chat (core/side-chat.ts) answers a question about the open chat with one model call over what was said in it.
// It read the thread as the screen shows it, so a side question asked in Client Birch read every message the person typed
// and every answer the Agent gave in Client Atlas, though round thirteen and round twenty-one keep exactly those words out
// of the model's copy of the chat for a run in Birch. That was the last way the chat's words crossed the wall.
//
// Now, while the lab is on (the shell has told the window its Room or the hallway), each turn of the thread is read from
// where it was written: an answer by its run's Room, a message by the Room of the run it started (the loop tags it there,
// core/loop.ts). A turn kept in another Room becomes a short customs line naming that Room, never its words, and the
// panel says how many stayed where. The hallway reads only what belongs to no Room. A turn whose run is gone cannot be
// placed, so it stays out too. Words the person let into this Room with "Bring them into this room" are still held here,
// since a side question is no run and the press did not name it: this only narrows. With the lab off nothing changes.
// Pure; no I/O.
import { runAnswerText } from "./bot-ledger";
import { inRoom, roomOfContext, writeRoom, type RoomTag } from "./memory/rooms";
import type { ConvItem, Run } from "./types";

/** One other Room whose turns a side question did not read, counted. */
export interface AsideHeldRoom {
  /** The Room's id, or "" for turns that could not be placed (their run is gone). */
  room: string;
  roomName?: string;
  messages: number;
  answers: number;
}

export interface AsideWall {
  /** The line that stands in for a held turn, or undefined when the turn is read as before. */
  held: (it: ConvItem, index: number) => string | undefined;
  /** Per Room, what stayed there, in the order first met. */
  rooms: AsideHeldRoom[];
}

type AsideRun = Pick<Run, "segments" | "context">;

const where = (name: string | undefined) => (name ? `another room (${name})` : "another room");

/** What the side question reads in place of a message typed in another Room. Names the Room, never the words. */
export function asideMessageNote(roomName: string | undefined): string {
  return `Person: (Customs: a message written in ${where(roomName)} stays there.)`;
}

/** What the side question reads in place of an answer given in another Room. Names the Room, never the words. */
export function asideAnswerNote(roomName: string | undefined): string {
  return `Assistant: (Customs: an answer written in ${where(roomName)} stays there.)`;
}

/** What it reads in place of a message whose run is gone, so its Room cannot be known. */
export const ASIDE_UNPLACED = "Person: (Customs: a message from a run that is gone could not be placed in a room, so it is left out.)";

/**
 * The wall for a side question asked in `room` (the shell's Room id, the hallway's id, or undefined with the lab off).
 * Undefined means no wall: the side chat reads the thread as before.
 */
export function asideWall(items: readonly ConvItem[], runs: Record<string, AsideRun | undefined>, room: string | undefined): AsideWall | undefined {
  if (!room) return undefined;
  const rooms = new Map<string, AsideHeldRoom>();
  const count = (tag: RoomTag | undefined, kind: "messages" | "answers") => {
    const key = tag?.id ?? "";
    const r = rooms.get(key) ?? { room: key, ...(tag?.name ? { roomName: tag.name } : {}), messages: 0, answers: 0 };
    rooms.set(key, r);
    r[kind]++;
  };
  // Where a run's words are kept: its Room, or none for the hallway and a run with no Room (shared, as the loop tags them).
  const keptIn = (run: AsideRun): RoomTag | undefined => writeRoom(roomOfContext(run.context));
  const readable = (kept: RoomTag | undefined) => inRoom({ room: kept?.id }, room);
  const lines = new Map<number, string>();
  items.forEach((it, i) => {
    if (it.kind === "run") {
      const run = runs[it.runId];
      // A run that is gone, or one with no answer, adds nothing to the transcript anyway.
      if (!run || !runAnswerText(run)) return;
      const kept = keptIn(run);
      if (readable(kept)) return;
      count(kept, "answers");
      lines.set(i, asideAnswerNote(kept?.name));
    } else if (it.kind === "user") {
      if (!it.text.trim()) return;
      // The loop puts a message's run right after it, and tags the message with that run's Room.
      const next = items[i + 1];
      const run = next?.kind === "run" ? runs[next.runId] : undefined;
      if (!run) {
        count(undefined, "messages");
        lines.set(i, ASIDE_UNPLACED);
        return;
      }
      const kept = keptIn(run);
      if (readable(kept)) return;
      count(kept, "messages");
      lines.set(i, asideMessageNote(kept?.name));
    }
  });
  return { held: (_it, i) => lines.get(i), rooms: [...rooms.values()] };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** What the panel says stayed out, in counts and Room names only; undefined when nothing did. */
export function asideHeldLine(rooms: readonly AsideHeldRoom[]): string | undefined {
  const parts = rooms.map((r) => {
    const what = [r.messages ? plural(r.messages, "message", "messages") : "", r.answers ? plural(r.answers, "answer", "answers") : ""].filter(Boolean).join(" and ");
    return r.room ? `${what} from ${r.roomName ?? "another room"}` : `${what} from a run that is gone`;
  });
  if (!parts.length) return undefined;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `Customs: this question does not read ${list}.`;
}
