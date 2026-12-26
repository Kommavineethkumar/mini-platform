// Several rows of the inbox at once (frame/InboxSeveral.tsx): which are ticked, and what is done to all of them, with one Undo.
import type { InboxView } from "./inboxLogic";
import { sameWork } from "./inboxLogic";
import { holdRead, inboxItems } from "./inbox";
import { muteAll } from "./inboxMutes";
import type { Mute } from "./inboxMuteLogic";
import { snoozeWork } from "./inboxSnoozes";
import { untilWords } from "./inboxSnoozeLogic";
import { computed, signal } from "@preact/signals";
import { dismissToast, toast, toasts } from "./store";

const things = (rows: readonly InboxView[]): string => (rows.length === 1 ? rows[0].title : `${rows.length} things`);
const UNDO_MS = 8000;

/** What was done last to several, for as long as its notice is up. The open inbox can lie over the notice, so it offers the Undo as well. */
const last = signal<{ id: number; text: string; undo: () => Promise<unknown> } | null>(null);
export const severalUndo = computed(() => (last.value && toasts.value.some((t) => t.id === last.value?.id) ? last.value : null));
export function undoSeveral(): boolean {
  const at = severalUndo.peek();
  if (!at) return false;
  dismissToast(at.id);
  void at.undo();
  return true;
}
/** Say it, with its Undo. */
function say(text: string, icon: string, undo: () => Promise<unknown>, ttl?: number): number {
  const id = toast(text, { icon, private: true, action: "Undo", undo: true, onAction: () => { void undo(); }, ...(ttl ? { ttl } : {}) });
  last.value = { id, text, undo };
  return id;
}
/** Read all of these. The Portal is told once the notice with Undo is gone. */
export function readSeveral(rows: readonly InboxView[]): void {
  const fresh = rows.filter((v) => v.unread);
  if (!fresh.length) return;
  const held = fresh.map((v) => holdRead(v.item.key));
  const undo = async () => { if ((await Promise.all(held.map((h) => h.undo()))).some((ok) => !ok)) toast("It is marked read for good already, so this can't be undone.", { icon: "info" }); };
  const id = say(`Marked ${things(fresh)} read`, "check", undo, UNDO_MS);
  // A notice that somebody reads, or that is kept, stays longer than its time.
  const tell = () => { if (toasts.peek().some((t) => t.id === id)) setTimeout(tell, 1000); else for (const h of held) void h.send(); };
  setTimeout(tell, UNDO_MS + 200);
}
export async function snoozeSeveral(rows: readonly InboxView[], until: number): Promise<void> {
  const undo = await snoozeWork(rows.map((v) => sameWork(inboxItems.peek(), v.item.key)), until);
  if (undo) say(`Snoozed ${things(rows)} ${untilWords(until, Date.now())}`, "clock", undo);
}
export async function muteSeveral(mutes: readonly Mute[]): Promise<void> {
  const undo = await muteAll(mutes);
  if (undo) say(`Muted ${mutes.length === 1 ? mutes[0].title : `${mutes.length} things`}. What is given to you still shows.`, "mute", undo);
}
