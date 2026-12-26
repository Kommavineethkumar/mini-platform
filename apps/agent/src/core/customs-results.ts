// Customs, fourth step (moonshots.html#customs, LABS-BUILT.md "Customs"): a wall for tool results, not only notes.
//
// A tool result the Agent got during a run in a Room (a page it fetched, a file it read, anything an action returned) is
// kept in the chat's history tagged with that Room (`room`, `roomName` on the `tool_result` block). A later run of the same
// chat in another Room does not see it: the model's copy of the history (`walledHistory`) holds a short customs note in its
// place, naming the Room and never the content, and the call that asked for it (the `tool_use` input, which may name the
// page or file) is emptied too. The run records one stop per Room ("Kept at the border"), and only the person's press on
// that stop brings those results into the run's Room (`bringKeptAcross`, called from the controller only). No action,
// tool or run reaches it.
//
// A summary written by compaction belongs to every Room, so it is written from a copy that hides every tagged result
// (`hideAllTagged`): no Room's tool output ends up in a shared summary.
//
// Round thirteen: the assistant's own replies are walled the same way. The words and reasoning of an assistant turn made in
// a Room (its `text`, `thinking` and `redacted_thinking` blocks) carry that Room (`tagReply`), and a run of the same chat
// in another Room reads a short customs note in their place (reasoning is dropped). The stop for that Room counts them
// (`replies`), and the same press brings them across. And the way back: a result or reply that was brought across can be
// sent back (`sendBack`), which walls it here again; `undoSendBack` takes exactly that press back. Sending back only ever
// narrows what a run reads; Undo is the person's press, like the bringing was.
//
// Round twenty-one: the person's own messages are walled too. What they typed in a Room (and anything they attached to it:
// a page handed over, a file, a picture), a steer sent while the run worked there, and a helper's report delivered there
// carry that Room (`tagMessage`), and a later run of the same chat in another Room reads a short customs note in their
// place (pictures are dropped). The chat on screen still shows everything; only the model's copy is walled. The stop for
// that Room counts them (`messages`), and the same press brings them across or sends them back. A compaction summary of
// history kept in one Room only is written from that Room's view and kept in it (`keptRooms`, core/compact.ts); a history
// that mixes Rooms is still summarised without any Room's tagged blocks.
//
// Round twenty-four, the hallway: with the lab on and the window in no Room, a run reads only what is kept in no Room
// (`walledHistory` with the hallway's id walls every tagged block) and what it adds stays untagged, so nothing kept in a
// Room is carried out through the hallway into another. Nothing is let into the hallway.
//
// A Room reaches a run only while the shell's Customs lab is on, so with the lab off nothing is tagged and a run with no
// Room sees the history exactly as before (the tags are only stripped). Pure; no I/O.
import type { ContentBlock, ModelMessage } from "./types";
import { keptWords, type CustomsStop } from "./memory/customs";
import { isHallway, writeRoom, type RoomTag } from "./memory/rooms";

/** A block that can carry a Room: a tool result, the words and reasoning of an assistant turn, or the person's message. */
export type Walled_ = Extract<ContentBlock, { type: "tool_result" | "text" | "thinking" | "redacted_thinking" | "image" }>;

/** One Room a block was let into. `back`: when the person sent it back out (it is walled there again until let in anew). */
export interface Admission {
  room: string;
  at: number;
  back?: number;
}

/** A block's Room tag, as kept on the block (a tool result, or an assistant turn's words and reasoning). */
export interface ResultRoom {
  room?: string;
  roomName?: string;
  /** Other Rooms the person let it into (their press on a stop). It stays in its own Room too, like a note brought across. */
  admitted?: Admission[];
}

const tagOf = (b: ContentBlock): ResultRoom => b as ContentBlock & ResultRoom;

/** The blocks of an assistant turn that are its own words or reasoning (tool calls are walled with their results). */
const REPLY_TYPES = new Set<ContentBlock["type"]>(["text", "thinking", "redacted_thinking"]);

/** The blocks of a user turn that are the person's own message: its words and pictures (tool results are walled apart). */
const MESSAGE_TYPES = new Set<ContentBlock["type"]>(["text", "image"]);

/** Does this block carry a Room? A tool result anywhere, an assistant turn's words and reasoning, or the person's message. */
export function carriesRoom(b: ContentBlock, role: ModelMessage["role"]): b is Walled_ {
  return b.type === "tool_result" || (role === "assistant" && REPLY_TYPES.has(b.type)) || (role === "user" && MESSAGE_TYPES.has(b.type));
}

/** Is this a block of the person's own message (a user turn's words or picture)? */
const isMessage = (b: ContentBlock, role: ModelMessage["role"]) => role === "user" && MESSAGE_TYPES.has(b.type);

/** Is `room` let in (and not sent back since)? */
const admittedTo = (t: ResultRoom, room: string) => !!t.admitted?.some((a) => a.room === room && !a.back);

/** May a run in `room` read this block? Its own Room, a Room the person let it into, or anything untagged. */
export function readableIn(t: ResultRoom, room: string): boolean {
  return !t.room || t.room === room || admittedTo(t, room);
}

/** Tag the tool results of one turn with the Room the run is in. No Room, no tag (and nothing changes). */
export function tagResults<T extends ContentBlock>(blocks: readonly T[], room: RoomTag | undefined): T[] {
  room = writeRoom(room); // the hallway keeps its words shared: it read nothing kept in a Room
  if (!room) return [...blocks];
  return blocks.map((b) => (b.type === "tool_result" && !tagOf(b).room ? ({ ...b, room: room.id, ...(room.name ? { roomName: room.name } : {}) } as T) : b));
}

/**
 * Tag the words and reasoning of one assistant turn with the Room the run is in (its tool calls are walled with their
 * results). No Room, no tag.
 */
export function tagReply<T extends ContentBlock>(blocks: readonly T[], room: RoomTag | undefined): T[] {
  room = writeRoom(room); // the hallway keeps its words shared: it read nothing kept in a Room
  if (!room) return [...blocks];
  return blocks.map((b) => (REPLY_TYPES.has(b.type) && !tagOf(b).room ? ({ ...b, room: room.id, ...(room.name ? { roomName: room.name } : {}) } as T) : b));
}

/**
 * Tag the person's message for one turn (their words, attachments and pictures, a steer, a helper's report) with the Room
 * the run is in. No Room, no tag: the content comes back exactly as given, a plain string included.
 */
export function tagMessage(content: string | ContentBlock[], room: RoomTag | undefined): string | ContentBlock[] {
  room = writeRoom(room); // the hallway keeps its words shared
  if (!room) return content;
  const blocks: ContentBlock[] = typeof content === "string" ? [{ type: "text", text: content }] : content;
  return blocks.map((b) => (MESSAGE_TYPES.has(b.type) && !tagOf(b).room ? ({ ...b, room: room.id, ...(room.name ? { roomName: room.name } : {}) } as unknown as ContentBlock) : b));
}

/** What the model is told in the hallway, where nothing is brought: the person may ask in that Room instead. */
export const HALLWAY_ASK = "A run outside their rooms reads only what belongs to no room, so if you need it, suggest the person ask in that room.";

/** What the model reads instead of the person's message typed in another Room. Names the Room, never the words. */
export function customsMessageNote(roomName: string | undefined, hallway = false): string {
  const where = roomName ? `another room (${roomName})` : "another room";
  return `Customs: the person's message here was written in ${where} and stays there. ${hallway ? HALLWAY_ASK : "Ask the person to bring it here if you need it."}`;
}

/** What the model reads instead of its own reply made in another Room. Names the Room, never the words. */
export function customsReplyNote(roomName: string | undefined, hallway = false): string {
  const where = roomName ? `another room (${roomName})` : "another room";
  return `Customs: your reply here was written in ${where} and stays there. ${hallway ? HALLWAY_ASK : "Ask the person to bring it here if you need it."}`;
}

/** What the model reads instead of a result kept in another Room. Names the Room (the person's own), never the content. */
export function customsResultNote(roomName: string | undefined, hallway = false): string {
  const where = roomName ? `another room (${roomName})` : "another room";
  return `Customs: this tool result was read in ${where} and stays there. ${hallway ? HALLWAY_ASK : "Ask the person to bring it here if you need it."}`;
}

/** The results of one other Room that a run in this Room did not see. */
export interface WalledRoom {
  room: string;
  roomName?: string;
  /** Tool results held back (may be 0 when only replies were). */
  count: number;
  /** Assistant replies held back (turns whose words were made there); absent when none. */
  replies?: number;
  /** The person's messages held back (user turns with words or pictures from there); absent when none. */
  messages?: number;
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
  const hall = isHallway(room);
  const hides = (t: ResultRoom) => !!t.room && (o.hideAllTagged || (!!room && !readableIn(t, room)));
  const roomFor = (t: ResultRoom): WalledRoom => {
    let r = rooms.get(t.room!);
    if (!r) { r = { room: t.room!, ...(t.roomName ? { roomName: t.roomName } : {}), count: 0 }; rooms.set(t.room!, r); }
    return r;
  };
  for (const m of history) {
    if (typeof m.content === "string") continue;
    let replyRoom: WalledRoom | undefined;
    const messageRooms = new Set<WalledRoom>();
    for (const b of m.content) {
      if (!carriesRoom(b, m.role)) continue;
      const t = tagOf(b);
      if (!hides(t)) continue;
      if (b.type === "tool_result") {
        held.add(b.toolUseId);
        roomFor(t).count++;
      } else if (isMessage(b, m.role)) {
        const r = roomFor(t);
        if (!messageRooms.has(r)) {
          messageRooms.add(r);
          r.messages = (r.messages ?? 0) + 1;
        }
      } else if (b.type === "text" && !replyRoom) {
        replyRoom = roomFor(t);
        replyRoom.replies = (replyRoom.replies ?? 0) + 1;
      } else roomFor(t);
    }
  }
  const messages = history.map((m): ModelMessage => {
    if (typeof m.content === "string") return m;
    let changed = false;
    let noted = false;
    // One note per Room a user turn holds the person's words from (a turn may merge words typed in two Rooms).
    const messageNoted = new Set<string>();
    const content: ContentBlock[] = [];
    for (const b of m.content) {
      if (b.type === "tool_use" && held.has(b.id)) {
        changed = true;
        content.push({ ...b, input: {} });
        continue;
      }
      if (!carriesRoom(b, m.role)) {
        content.push(b);
        continue;
      }
      const t = tagOf(b);
      if (b.type === "tool_result" ? held.has(b.toolUseId) : hides(t)) {
        changed = true;
        if (b.type === "tool_result") content.push({ type: "tool_result", toolUseId: b.toolUseId, content: customsResultNote(t.roomName, hall) });
        // The person's words become one note per Room; their pictures are dropped.
        else if (isMessage(b, m.role)) {
          const key = t.room ?? "";
          if (!messageNoted.has(key)) {
            messageNoted.add(key);
            content.push({ type: "text", text: customsMessageNote(t.roomName, hall) });
          }
        }
        // A reply's words become one customs note; its reasoning is dropped (an earlier turn's reasoning may be left out).
        else if (b.type === "text" && !noted) {
          noted = true;
          content.push({ type: "text", text: customsReplyNote(t.roomName, hall) });
        }
        continue;
      }
      if (t.room === undefined && t.roomName === undefined && t.admitted === undefined) {
        content.push(b);
        continue;
      }
      changed = true;
      const { room: _r, roomName: _n, admitted: _a, ...bare } = b as Walled_ & ResultRoom;
      content.push(bare as ContentBlock);
    }
    if (!changed) return m;
    // Never an empty turn: a turn that was only reasoning made in another Room reads as the note.
    if (!content.length) content.push({ type: "text", text: m.role === "user" ? customsMessageNote(undefined, hall) : customsReplyNote(undefined, hall) });
    return { ...m, content };
  });
  return { messages, rooms: [...rooms.values()].filter((r) => r.count > 0 || (r.replies ?? 0) > 0 || (r.messages ?? 0) > 0), held };
}

/**
 * The Rooms the blocks of this history are kept in (by their own tag, in the order first met). A compaction summary of a
 * history kept in one Room only is written from that Room's view and kept there; with none or several, it holds back every
 * tagged block as before.
 */
export function keptRooms(history: readonly ModelMessage[]): RoomTag[] {
  const rooms = new Map<string, RoomTag>();
  for (const m of history) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (!carriesRoom(b, m.role)) continue;
      const t = tagOf(b);
      if (t.room && !rooms.has(t.room)) rooms.set(t.room, { id: t.room, ...(t.roomName ? { name: t.roomName } : {}) });
    }
  }
  return [...rooms.values()];
}

/** The stop a run records for one other Room's results in its chat: the stop names the chat, never a result. */
export function resultsStop(conversationId: string, w: WalledRoom): CustomsStop {
  return { kind: "results", room: w.room, ...(w.roomName ? { roomName: w.roomName } : {}), itemId: conversationId, count: w.count, ...(w.replies ? { replies: w.replies } : {}), ...(w.messages ? { messages: w.messages } : {}) };
}

/** Most Rooms one result may be let into; more presses than this change nothing. */
export const MAX_ADMITTED = 16;

/** What one press moved: tool results, assistant replies (turns) and the person's messages (turns). */
export interface Moved {
  results: number;
  replies: number;
  /** The person's messages (user turns with words or pictures); absent counts as none. */
  messages?: number;
}

/** Everything one press moved, counted as one number. */
export const movedTotal = (m: Moved): number => m.results + m.replies + (m.messages ?? 0);

/**
 * Walk every block kept in `from` in these histories (the chat's own and its kept branches, which share results) and let
 * `change` rewrite its admissions. Counts tool results and assistant turns whose words changed. Edits in place.
 */
function eachKept(histories: readonly ModelMessage[][], from: string, change: (t: ResultRoom) => Admission[] | undefined): Moved {
  const moved: Moved = { results: 0, replies: 0 };
  for (const h of histories) {
    for (const m of h) {
      if (typeof m.content === "string") continue;
      let reply = false;
      let message = false;
      for (let i = 0; i < m.content.length; i++) {
        const b = m.content[i];
        if (!carriesRoom(b, m.role)) continue;
        const t = tagOf(b);
        if (t.room !== from) continue;
        const next = change(t);
        if (!next) continue;
        m.content[i] = { ...b, admitted: next } as unknown as ContentBlock;
        if (b.type === "tool_result") moved.results++;
        else if (isMessage(b, m.role)) message = true;
        else if (b.type === "text") reply = true;
      }
      if (reply) moved.replies++;
      if (message) moved.messages = (moved.messages ?? 0) + 1;
    }
  }
  return moved;
}

/**
 * The person's press: every result and reply kept in `from` in these histories is let into `to` as well; it stays in
 * `from`. One sent back from `to` earlier is let in again. Returns what changed. Edits in place; the caller saves.
 */
export function bringKeptAcross(histories: readonly ModelMessage[][], from: string, to: RoomTag, at: number): Moved {
  // Nothing is let into the hallway: every Room reads what the hallway writes.
  if (!from || from === to.id || isHallway(to.id)) return { results: 0, replies: 0 };
  return eachKept(histories, from, (t) => {
    if (readableIn(t, to.id)) return undefined;
    const list = t.admitted ?? [];
    if (list.some((a) => a.room === to.id)) return list.map((a) => (a.room === to.id ? { room: to.id, at } : a));
    return list.length >= MAX_ADMITTED ? undefined : [...list, { room: to.id, at }];
  });
}

/** `bringKeptAcross`, counted as one number (results and replies together). */
export function bringResultsAcross(histories: readonly ModelMessage[][], from: string, to: RoomTag, at: number): number {
  return movedTotal(bringKeptAcross(histories, from, to, at));
}

/**
 * The person's press on "Send it back": every result and reply kept in `from` that was let into `to` is walled there
 * again (its admission marked `back: at`, so Undo can take exactly this press back). It only ever narrows what a run in
 * `to` reads. Edits in place; the caller saves.
 */
export function sendBack(histories: readonly ModelMessage[][], from: string, to: string, at: number): Moved {
  if (!from || from === to) return { results: 0, replies: 0 };
  return eachKept(histories, from, (t) => (admittedTo(t, to) ? t.admitted!.map((a) => (a.room === to && !a.back ? { ...a, back: at } : a)) : undefined));
}

/** Undo of one send-back (the person's press): lets in again exactly what that press (`back`) walled. */
export function undoSendBack(histories: readonly ModelMessage[][], from: string, to: string, back: number): Moved {
  if (!from || from === to) return { results: 0, replies: 0 };
  return eachKept(histories, from, (t) => (t.admitted?.some((a) => a.room === to && a.back === back) ? t.admitted.map((a) => (a.room === to && a.back === back ? { room: a.room, at: a.at } : a)) : undefined));
}

/** Is anything kept in `from` let into `to` in this history right now (so "Send it back" has something to do)? */
export function admittedFrom(history: readonly ModelMessage[], from: string, to: string): boolean {
  return history.some((m) => typeof m.content !== "string" && m.content.some((b) => carriesRoom(b, m.role) && tagOf(b).room === from && admittedTo(tagOf(b), to)));
}

/** "2 tool results, 1 reply and 1 of your messages": what a stop or a press counts, in words. */
export function movedWords(m: Moved): string {
  return keptWords(m) || "nothing";
}
