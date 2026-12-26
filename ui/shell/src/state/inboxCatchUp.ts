// One catch-up when the person comes back to Mini, in place of a word about each thing that happened meanwhile (the words are in
// inboxCatchUpLogic.ts). While no Mini window is in front, what arrives is only counted on the bell. Back after a while, one notice
// says what came; back after a moment, a screen reader hears it once, as it would have. In a focus block the block's digest says it.
import { announce } from "./announce";
import { focusDimActive } from "./focusDimSignals";
import { counted, inboxBack, inboxHeard, inboxItems, inboxOpen, inboxSnoozed, inboxTeam, openInbox, openInboxItem, refreshInbox } from "./inbox";
import { CATCH_UP_AFTER_MS, catchUp, since } from "./inboxCatchUpLogic";
import { arrivalSentence, flatten, group, noteTitle, workKey } from "./inboxLogic";
import { backWords, snoozeKey } from "./inboxSnoozeLogic";
import { WALK_FROM, openWalk } from "./inboxWalk";
import { noteWords } from "./itemDiscussions";
import { onNativeFocus, onWindowFront } from "./menusCore";
import { contexts, toast, windowAttended } from "./store";

/** When a Mini window on this computer was last in front: a time, shared by the windows, so going from one to another is not being away. */
const HERE_KEY = "mini.inbox.here.v1";
/** Coming back to one window and leaving another happen together: this long is given for the other to say so. */
const SETTLE_MS = 300;

const teamKey = (): string => { const t = inboxTeam.peek(); return t ? `${t.account}|${t.org}` : ""; };
const lastHere = (): number => { try { return Number(localStorage.getItem(HERE_KEY)) || 0; } catch { return 0; } };

let left: { at: number; team: string; keys: ReadonlySet<string> } | null = null;
let coming: ReturnType<typeof setTimeout> | undefined;

function leave(): void {
  if (windowAttended()) return; // focus only moved into an app's frame
  clearTimeout(coming);
  try { localStorage.setItem(HERE_KEY, String(Date.now())); } catch { /* private mode: this window's own time counts */ }
  const asleep = new Set(inboxSnoozed.peek().map((a) => snoozeKey(a.snooze))); // one that is due meanwhile is news
  left ??= { at: Date.now(), team: teamKey(), keys: new Set(inboxItems.peek().filter((i) => !asleep.has(workKey(i))).map((i) => i.key)) };
}

/** `front`: the desktop said this window is in front (the keyboard may be in a native page, where this page has no focus). */
function back(front = false): void {
  if (!left || !(front || windowAttended())) return;
  clearTimeout(coming);
  coming = setTimeout(() => { const was = left; left = null; if (was) void say(was); }, SETTLE_MS);
}

async function say(was: NonNullable<typeof left>): Promise<void> {
  const long = Date.now() - Math.max(was.at, lastHere()) >= CATCH_UP_AFTER_MS;
  if (long) await refreshInbox(); // the connection may have slept too
  if (was.team !== teamKey() || inboxOpen.peek() || focusDimActive.peek()) return;
  const fresh = counted(since(was.keys, inboxHeard.peek()));
  if (!fresh.length) return;
  const now = Date.now();
  if (!long) {
    // What the person snoozed is shown even after a moment: they asked for it at this time.
    const due = fresh.filter((i) => inboxBack.peek().has(workKey(i)));
    if (due.length) { const [one] = due; toast(backWords(noteTitle(one, noteWords), new Set(due.map(workKey)).size - 1), { icon: "clock", private: true, ttl: 12_000, action: "Open inbox", onAction: openInbox }); return; }
    announce(arrivalSentence(contexts.peek(), fresh, now, noteWords), { key: "inbox", coalesceMs: 6000 });
    return;
  }
  const rows = flatten(group(contexts.peek(), fresh, now, noteWords)), c = catchUp(rows);
  toast(c.text, { icon: "bell", private: true, ttl: 12_000, ...(rows.length >= WALK_FROM ? { second: { label: "Go through them", run: openWalk } } : {}), action: c.open ? "Open" : "Open inbox", onAction: () => { if (c.open) openInboxItem(c.open); else openInbox(); } });
}

let wired = false;
/** Follow this window coming to the front and leaving it. Safe to call again. */
export function wireCatchUp(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  window.addEventListener("blur", leave);
  window.addEventListener("focus", () => back());
  // Left or came back while working inside an app: only the desktop says so, this page gets no `blur` or `focus`.
  onNativeFocus((why) => { if (why === "blur") leave(); });
  onWindowFront(() => back(true));
  document.addEventListener("visibilitychange", () => { leave(); back(); });
}
