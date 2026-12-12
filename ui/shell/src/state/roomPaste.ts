// Customs (labs, moonshots.html#customs), a paste from another Room's pane. The hub names the first leak around the wall:
// "you copy between panes yourself". Round seventy-one made the Agent's message box say when a paste carries words the
// Agent itself keeps in another Room (memory notes, a chat's turns), but a page or a note in another app that the Agent never
// read was not known there, so copying Client Atlas's pricing note out of its Notes pane and pasting it into the Agent in
// Client Birch said nothing.
//
// The shell already hears what the person selects in each pane (the selection report, CONTRACT § 5). While the lab is on, it
// now remembers the last few selections made in a visible, focused pane, with the Room the window was in at that moment, in
// this window's memory only (never saved, dropped when the lab goes off). When the Agent's message box gets a paste it asks
// `room.paste {id, text}`, and the shell compares the paste's words with those selections on this device and answers only
// which Room they were selected in (`room.paste.result {re, room: {id, name}}`), or that they were selected here already
// (`here: true`: this Room, or the hallway, whose panes every Room may see), or nothing. Never the selected words, and only
// the Agent, from a view on screen, is answered at all. It narrows nothing and widens nothing: the Agent only says so.
import { ROOM_PASTE_TEXT_MAX, type RoomPasteAnswer } from "@mini/types";
import { handleCentrally, post, tapFrameMessages, type FrameCtx } from "../frame/bridge";
import { visibleFrames } from "./frames";
import { AGENT_APP, labCustoms } from "./labs";
import { currentRoomId, roomsState } from "./roomsStore";
import { focused } from "./store";

/** A paste matches a selection when they share this many words in a row (the Agent's own paste check uses the same). */
export const PASTE_RUN = 6;
/** A selection shorter than `PASTE_RUN` words matches when the paste holds all of it, if it has at least this many words. */
export const PASTE_MIN_WORDS = 4;
/** How many selections the window remembers, newest last. */
export const MAX_SELECTIONS = 24;

/** One remembered selection: where the window was when it was made ("" is the hallway), the pane, and its words. */
export interface SelectedIn {
  room: string;
  item: string;
  words: string[];
}

/** The words of a text, in order, lower case: letters and digits only, so punctuation and spacing never matter. */
export function selectionWords(text: string): string[] {
  return text.slice(0, ROOM_PASTE_TEXT_MAX).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

const gramsOf = (w: readonly string[], n: number): Set<string> => {
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
};

/** Does the paste share `PASTE_RUN` words in a row with the selection (or hold all of a shorter one of `PASTE_MIN_WORDS` or more)? */
export function pasteShares(paste: readonly string[], sel: readonly string[]): boolean {
  const n = Math.min(PASTE_RUN, sel.length);
  if (n < PASTE_MIN_WORDS || paste.length < n) return false;
  const mine = gramsOf(paste, n);
  for (let i = 0; i + n <= sel.length; i++) if (mine.has(sel.slice(i, i + n).join(" "))) return true;
  return false;
}

/**
 * Remember a selection (pure: returns the new list). A selection the person is still adjusting in the same pane and Room
 * (one text holds the other) replaces the last one rather than adding to it; the oldest go past `MAX_SELECTIONS`.
 */
export function remember(list: readonly SelectedIn[], next: SelectedIn): SelectedIn[] {
  if (next.words.length < PASTE_MIN_WORDS) return [...list];
  const last = list[list.length - 1];
  const joined = (w: readonly string[]) => ` ${w.join(" ")} `;
  const adjusting = !!last && last.item === next.item && last.room === next.room && (joined(last.words).includes(joined(next.words)) || joined(next.words).includes(joined(last.words)));
  const out = adjusting ? [...list.slice(0, -1), next] : [...list, next];
  return out.slice(-MAX_SELECTIONS);
}

/** What the shell knows when an Agent asks about a paste. */
export interface RoomPasteWorld {
  lab: boolean;
  /** The asking view is on screen. */
  visible: boolean;
  /** The Room this window is in (null: the hallway). */
  current: string | null;
  rooms: readonly { id: string; name: string }[];
  selections: readonly SelectedIn[];
}

/**
 * Pure: what the shell answers. Only the Agent, with the lab on, from a view on screen. Words selected in this Room or in
 * the hallway are here already, so any such match answers `here` (as the Agent's own check does). Otherwise the Room whose
 * selections the paste matches most, by the shell's name for it now; a Room that no longer exists is not named.
 */
export function decideRoomPaste(appId: string, text: string, w: RoomPasteWorld): RoomPasteAnswer {
  if (appId !== AGENT_APP || !w.lab || !w.visible) return {};
  const paste = selectionWords(text);
  if (paste.length < PASTE_MIN_WORDS) return {};
  const here = w.current ?? "";
  const count = new Map<string, number>();
  for (const s of w.selections) {
    if (!pasteShares(paste, s.words)) continue;
    if (s.room === here || s.room === "") return { here: true };
    count.set(s.room, (count.get(s.room) ?? 0) + 1);
  }
  let best: { id: string; name: string } | undefined;
  let most = 0;
  for (const [id, n] of count) {
    const room = w.rooms.find((r) => r.id === id);
    if (room?.name && n > most) { best = { id: room.id, name: room.name }; most = n; }
  }
  return best ? { room: best } : {};
}

// ---------------------------------------------------------------- the window's own record (memory only)

let selections: SelectedIn[] = [];

/** For tests: what this window remembers, and a way to start over. */
export const rememberedSelections = (): readonly SelectedIn[] => selections;
export function forgetSelections(): void { selections = []; }

/**
 * A selection report from a frame (already checked by the bridge). Kept only with the lab on, only from a visible, focused
 * pane of any app but the Agent (its own words carry their Room already), and never a private or cleared one.
 */
export function noteSelection(ctx: Pick<FrameCtx, "appId" | "itemId">, msg: { text: string; private?: boolean }): void {
  if (!labCustoms.peek()) { selections = []; return; }
  if (ctx.appId === AGENT_APP || msg.private || !msg.text) return;
  if (!visibleFrames.peek().has(ctx.itemId) || focused.peek()?.id !== ctx.itemId) return;
  selections = remember(selections, { room: currentRoomId.peek() ?? "", item: ctx.itemId, words: selectionWords(msg.text) });
}

/** The Agent's `room.paste`: always answered, with at most a Room's id and name. */
export function pasteFromFrame(ctx: FrameCtx, msg: { id: string; text: string }): void {
  if (!labCustoms.peek()) selections = [];
  const a = decideRoomPaste(ctx.appId, msg.text, {
    lab: labCustoms.peek(),
    visible: visibleFrames.peek().has(ctx.itemId),
    current: currentRoomId.peek(),
    rooms: roomsState.peek().rooms,
    selections,
  });
  post(ctx, { type: "room.paste.result", re: msg.id, ...a });
}

tapFrameMessages((ctx, msg) => { if (msg.type === "selection") noteSelection(ctx, msg); });
handleCentrally("room.paste", (ctx, msg) => pasteFromFrame(ctx, msg));
