// Several rows of the inbox at once (frame/InboxSeveral.tsx): which are ticked, and what is done to all of them, with one Undo.
import type { InboxView } from "./inboxLogic";
import { sameWork } from "./inboxLogic";
import { holdRead, inboxItems } from "./inbox";
import { muteAll } from "./inboxMutes";
import type { Mute } from "./inboxMuteLogic";
import { snoozeWork } from "./inboxSnoozes";
import { untilWords } from "./inboxSnoozeLogic";
import { toast, toasts } from "./store";

/** The rows ticked, by their work, and the one a range starts from. */
export interface Ticked { on: ReadonlySet<string>; from: string | null }
export const NONE: Ticked = { on: new Set(), from: null };
export function tick(t: Ticked, id: string): Ticked {
  const on = new Set(t.on);
  if (!on.delete(id)) on.add(id);
  return { on, from: id };
}
/** From the last one ticked to this one, as they are listed. With no start in sight, this one alone. */
export function tickTo(t: Ticked, id: string, order: readonly string[]): Ticked {
  const a = t.from === null ? -1 : order.indexOf(t.from), b = order.indexOf(id);
  if (a < 0 || b < 0) return { on: new Set([...t.on, id]), from: id };
  return { on: new Set([...t.on, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)]), from: t.from };
}
/** What is ticked and still listed: nothing is done to a row the person cannot see. */
export const tickedIn = (t: Ticked, rows: readonly InboxView[]): InboxView[] => (t.on.size ? rows.filter((v) => t.on.has(v.id)) : []);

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
