// Customs (labs, moonshots.html#customs), the crossing. When the wall stops a memory kept in another Room, the person may
// ask there instead: the Agent sends `room.ask {id, room, text}` with the question they edited (CONTRACT § 5). The shell
// never switches by itself. It checks the ask (only the Agent, only with the lab on, only from a view on screen, only for
// another Room of this window's workspace) and shows its own card naming the Room and the question (frame/RoomAskCard.tsx).
// Only the person's press of "Go to <room> and ask" enters that Room and hands the question to the Agent there as a draft
// in its composer (`view.params {prefill, source: "customs"}`), never sent. Every ask gets `room.ask.result {re, ok, reason?}`.
import { signal } from "@preact/signals";
import { ROOM_ASK_TEXT_MAX, type RoomAskRefusal } from "@mini/types";
import { handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { announce } from "./announce";
import { visibleFrames } from "./frames";
import { AGENT_APP, labCustoms } from "./labs";
import { currentRoomId, enterRoom, roomsState } from "./roomsStore";
import { openView } from "./store";

/** The card on screen: the Room by the shell's own name for it, the question, and the one way to answer. */
export interface RoomAskCard {
  roomId: string;
  roomName: string;
  text: string;
  /** The person's answer: `true` for "Go to … and ask", `false` for Cancel or closing the card. Only the first counts. */
  settle: (go: boolean) => void;
}

export const roomAskCard = signal<RoomAskCard | null>(null);

/** The question as the card shows it and the Agent there receives it: plain text, line breaks and tabs kept, trimmed, bounded. */
export function cleanRoomAskText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g, " ").trim().slice(0, ROOM_ASK_TEXT_MAX);
}

/** What the shell knows when an ask comes in. */
export interface RoomAskWorld {
  lab: boolean;
  /** The asking view is on screen (a hidden or parked view cannot ask). */
  visible: boolean;
  /** The Room this window is in. */
  current: string | null;
  rooms: readonly { id: string; name: string }[];
  /** A card is already showing. */
  busy: boolean;
}

export type RoomAskDecision = { ok: true; room: { id: string; name: string }; text: string } | { ok: false; reason: RoomAskRefusal };

/** Pure: whether the shell shows its card for this ask, and if not, why. Never a yes for any app but the Agent. */
export function decideRoomAsk(appId: string, ask: { room: string; text: string }, w: RoomAskWorld): RoomAskDecision {
  if (appId !== AGENT_APP || !w.lab || !w.visible) return { ok: false, reason: "refused" };
  if (w.busy) return { ok: false, reason: "busy" };
  const room = w.rooms.find((r) => r.id === ask.room);
  if (!room || room.id === w.current) return { ok: false, reason: "refused" };
  const text = cleanRoomAskText(ask.text);
  if (!text) return { ok: false, reason: "refused" };
  return { ok: true, room: { id: room.id, name: room.name }, text };
}

/**
 * The person pressed "Go to … and ask": enter the Room, then put the question in the Agent's composer there. The window's
 * Room changes first, so the Agent hears its new Room (`room`, or `init.room` for a view that opens now) before the draft.
 * The hand-off says `source: "customs"` and carries no `send`, so the Agent starts a new chat with it and sends nothing.
 */
export function crossTo(roomId: string, text: string): { ok: true } | { ok: false; reason: RoomAskRefusal } {
  if (!labCustoms.peek()) return { ok: false, reason: "refused" }; // the lab went off while the card was up
  const room = roomsState.peek().rooms.find((r) => r.id === roomId);
  if (!room || !enterRoom(roomId) || currentRoomId.peek() !== roomId) return { ok: false, reason: "failed" };
  openView({ appId: AGENT_APP, viewId: "main", params: { prefill: text, source: "customs" } });
  announce(`Your question is in the Agent in ${room.name}. Nothing was sent.`);
  return { ok: true };
}

/** An ask from a frame (the bridge has already checked its shape, state/bridgeMsg.ts). */
export function askFromFrame(ctx: FrameCtx, msg: { id: string; room: string; text: string }) {
  const answer = (r: { ok: true } | { ok: false; reason: RoomAskRefusal }) => post(ctx, { type: "room.ask.result", re: msg.id, ...r });
  const d = decideRoomAsk(ctx.appId, msg, {
    lab: labCustoms.peek(),
    visible: visibleFrames.peek().has(ctx.itemId),
    current: currentRoomId.peek(),
    rooms: roomsState.peek().rooms,
    busy: roomAskCard.peek() !== null,
  });
  if (!d.ok) { answer(d); return; }
  let settled = false;
  const card: RoomAskCard = {
    roomId: d.room.id, roomName: d.room.name, text: d.text,
    settle: (go) => {
      if (settled) return;
      settled = true;
      if (roomAskCard.peek() === card) roomAskCard.value = null;
      answer(go ? crossTo(d.room.id, d.text) : { ok: false, reason: "declined" });
    },
  };
  roomAskCard.value = card;
}

handleCentrally("room.ask", (ctx, msg) => askFromFrame(ctx, msg));
