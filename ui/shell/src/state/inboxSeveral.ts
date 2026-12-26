// Several rows of the inbox at once (frame/InboxSeveral.tsx): which are ticked, and what is done to all of them, with one Undo.
import type { InboxView } from "./inboxLogic";
import { sameWork } from "./inboxLogic";
import { holdRead, inboxItems } from "./inbox";
import { muteAll } from "./inboxMutes";
import type { Mute } from "./inboxMuteLogic";
import { snoozeWork } from "./inboxSnoozes";
import { untilWords } from "./inboxSnoozeLogic";
import { toast, toasts } from "./store";

const things = (rows: readonly InboxView[]): string => (rows.length === 1 ? rows[0].title : `${rows.length} things`);
const UNDO_MS = 8000;
/** Read all of these. The Portal is told once the notice with Undo is gone. */
export function readSeveral(rows: readonly InboxView[]): void {
  const fresh = rows.filter((v) => v.unread);
  if (!fresh.length) return;
  const held = fresh.map((v) => holdRead(v.item.key));
  const undo = async () => { if ((await Promise.all(held.map((h) => h.undo()))).some((ok) => !ok)) toast("It is marked read for good already, so this can't be undone.", { icon: "info" }); };
  const id = toast(`Marked ${things(fresh)} read`, { icon: "check", private: true, ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => { void undo(); } });
  // A notice that somebody reads, or that is kept, stays longer than its time.
  const tell = () => { if (toasts.peek().some((t) => t.id === id)) setTimeout(tell, 1000); else for (const h of held) void h.send(); };
  setTimeout(tell, UNDO_MS + 200);
}
export async function snoozeSeveral(rows: readonly InboxView[], until: number): Promise<void> {
  const undo = await snoozeWork(rows.map((v) => sameWork(inboxItems.peek(), v.item.key)), until);
  if (undo) toast(`Snoozed ${things(rows)} ${untilWords(until, Date.now())}`, { icon: "clock", private: true, action: "Undo", undo: true, onAction: () => { void undo(); } });
}
export const muteSeveral = (mutes: readonly Mute[]): void => { void muteAll(mutes); };
