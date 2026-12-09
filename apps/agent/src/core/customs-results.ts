// Customs, fourth step (moonshots.html#customs, LABS-BUILT.md "Customs"): a wall for tool results, not only notes.
//
// A tool result the Agent got during a run in a Room (a page it fetched, a file it read, anything an action returned) is
// kept in the chat's history tagged with that Room (`room`, `roomName` on the `tool_result` block). A later run of the same
// chat in another Room does not see it: the model's copy of the history (`walledHistory`) holds a short customs note in its
// place, naming the Room and never the content, and the call that asked for it (the `tool_use` input, which may name the
// page or file) is emptied too. The run records one stop per Room ("Kept at the border"), and only the person's press on
// that stop brings those results into the run's Room (`bringResultsAcross`, called from the controller only). No action,
// tool or run reaches it.
//
// A summary written by compaction belongs to every Room, so it is written from a copy that hides every tagged result
// (`hideAllTagged`): no Room's tool output ends up in a shared summary.
//
// A Room reaches a run only while the shell's Customs lab is on, so with the lab off nothing is tagged and a run with no
// Room sees the history exactly as before (the tags are only stripped). Pure; no I/O.
import type { ContentBlock, ModelMessage } from "./types";
import type { CustomsStop } from "./memory/customs";
import type { RoomTag } from "./memory/rooms";

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

/** A tool result's Room tag, as kept on the block. */
export interface ResultRoom {
  room?: string;
  roomName?: string;
  /** Other Rooms the person let it into (their press on a stop). It stays in its own Room too, like a note brought across. */
  admitted?: { room: string; at: number }[];
}

const tagOf = (b: ToolResult): ResultRoom => b as ToolResult & ResultRoom;

/** May a run in `room` read this result? Its own Room, a Room the person let it into, or any untagged result. */
function readableIn(t: ResultRoom, room: string): boolean {
  return !t.room || t.room === room || !!t.admitted?.some((a) => a.room === room);
}

/** Tag the tool results of one turn with the Room the run is in. No Room, no tag (and nothing changes). */
export function tagResults<T extends ContentBlock>(blocks: readonly T[], room: RoomTag | undefined): T[] {
  if (!room) return [...blocks];
  return blocks.map((b) => (b.type === "tool_result" && !tagOf(b).room ? ({ ...b, room: room.id, ...(room.name ? { roomName: room.name } : {}) } as T) : b));
}

/** What the model reads instead of a result kept in another Room. Names the Room (the person's own), never the content. */
export function customsResultNote(roomName: string | undefined): string {
  const where = roomName ? `another room (${roomName})` : "another room";
  return `Customs: this tool result was read in ${where} and stays there. Ask the person to bring it here if you need it.`;
}

/** The results of one other Room that a run in this Room did not see. */
export interface WalledRoom {
  room: string;
  roomName?: string;
  count: number;
}

export interface Walled {
  /** The history as the model may read it: copies only where something changed, tags always stripped. */
  messages: ModelMessage[];
  /** Per other Room, how many of its results were held back, in the order first met. */
  rooms: WalledRoom[];
  /** The tool-use ids held back, so a caller can tell a walled result from a plain one. */
  held: Set<string>;
}

/**
 * The history a run in `room` may read. A result tagged with another Room becomes a customs note and its call's input is
 * emptied; every tag is stripped so none reaches the provider. With no Room nothing is held back (as before), unless
 * `hideAllTagged` asks to hold back every tagged result, whatever its Room (for a summary every Room will read).
 */
export function walledHistory(history: readonly ModelMessage[], room: string | undefined, o: { hideAllTagged?: boolean } = {}): Walled {
  const held = new Set<string>();
  const rooms = new Map<string, WalledRoom>();
  for (const m of history) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type !== "tool_result") continue;
      const t = tagOf(b);
      if (!t.room || !(o.hideAllTagged || (room && !readableIn(t, room)))) continue;
      held.add(b.toolUseId);
      const r = rooms.get(t.room);
      if (r) r.count++;
      else rooms.set(t.room, { room: t.room, ...(t.roomName ? { roomName: t.roomName } : {}), count: 1 });
    }
  }
  const messages = history.map((m): ModelMessage => {
    if (typeof m.content === "string") return m;
    let changed = false;
    const content = m.content.map((b): ContentBlock => {
      if (b.type === "tool_use" && held.has(b.id)) {
        changed = true;
        return { ...b, input: {} };
      }
      if (b.type !== "tool_result") return b;
      const t = tagOf(b);
      if (held.has(b.toolUseId)) {
        changed = true;
        return { type: "tool_result", toolUseId: b.toolUseId, content: customsResultNote(t.roomName) };
      }
      if (t.room === undefined && t.roomName === undefined && t.admitted === undefined) return b;
      changed = true;
      const { room: _r, roomName: _n, admitted: _a, ...bare } = b as ToolResult & ResultRoom;
      return bare;
    });
    return changed ? { ...m, content } : m;
  });
  return { messages, rooms: [...rooms.values()], held };
}

/** The stop a run records for one other Room's results in its chat: the stop names the chat, never a result. */
export function resultsStop(conversationId: string, w: WalledRoom): CustomsStop {
  return { kind: "results", room: w.room, ...(w.roomName ? { roomName: w.roomName } : {}), itemId: conversationId, count: w.count };
}

/** Most Rooms one result may be let into; more presses than this change nothing. */
export const MAX_ADMITTED = 16;

/**
 * The person's press: every result kept in `from` in these histories (the chat's own and its kept branches, which share
 * results) is let into `to` as well; it stays in `from`. Returns how many changed. Edits in place; the caller saves.
 */
export function bringResultsAcross(histories: readonly ModelMessage[][], from: string, to: RoomTag, at: number): number {
  if (!from || from === to.id) return 0;
  let n = 0;
  for (const h of histories) {
    for (const m of h) {
      if (typeof m.content === "string") continue;
      for (let i = 0; i < m.content.length; i++) {
        const b = m.content[i]!;
        if (b.type !== "tool_result") continue;
        const t = tagOf(b);
        if (t.room !== from || readableIn(t, to.id) || (t.admitted?.length ?? 0) >= MAX_ADMITTED) continue;
        m.content[i] = { ...b, admitted: [...(t.admitted ?? []), { room: to.id, at }] } as ContentBlock;
        n++;
      }
    }
  }
  return n;
}
