// An app asks the person to choose one of the team's items (`mini.shared.pick`, CONTRACT § 5, "Shared items"). The list is Mini's own
// (ItemPick.tsx), over the app: the app hears of the item that was chosen, or that none was, and of nothing else.
//
// Who asks, and for which place, comes from the frame and never from the message. The list opens only right after a press in that
// frame, as the browser tells it, so an app in a pane the person is not in opens nothing; and only one is open at a time.
import { effect, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { PickedItem } from "@mini/types/sharedPick";
import { appCollabMode, frameCollabScopes } from "../state/collabScope";
import { liveFrames } from "../state/liveFrames";
import { contexts } from "../state/store";
import { allFrames, handleCentrally, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { pressedIn } from "./IntentChooser";

export interface ItemPickAt { ctx: FrameCtx; id: string; title?: string }
/** The open list, or null. */
export const itemPick = signal<ItemPickAt | null>(null);

/** The place the asking view works in: the same one its shared items are in. Reads signals. */
export const scopeOf = ({ ctx }: ItemPickAt): CollabScope | null => frameCollabScopes(ctx.appId, contexts.value, ctx.context, appCollabMode.value[ctx.appId])?.scope ?? null;

const answer = (ctx: FrameCtx, re: string, item: PickedItem | null) => { if (allFrames().includes(ctx)) post(ctx, { type: "shared.picked", re, item }); };
/** The person chose an item, or closed the list (null). */
export function donePicking(at: ItemPickAt, item: PickedItem | null): void {
  if (itemPick.peek() !== at) return;
  itemPick.value = null;
  answer(at.ctx, at.id, item);
}

let wired = false;
/** Idempotent. */
export function wireItemPick(): void {
  if (wired) return;
  wired = true;
  handleCentrally("shared.pick", (ctx, msg) => {
    if (itemPick.peek() || !pressedIn(ctx.itemId)) { answer(ctx, msg.id, null); return; }
    itemPick.value = { ctx, id: msg.id, ...(msg.title ? { title: msg.title } : {}) };
  });
  // The view closed, or its document started over: nobody waits for an answer any more.
  effect(() => { void liveFrames.value; const at = itemPick.peek(); if (at && !allFrames().includes(at.ctx)) itemPick.value = null; });
  tapFrameMessages((ctx, msg) => { if (msg.type === "hello" && itemPick.peek()?.ctx === ctx) itemPick.value = null; });
}
