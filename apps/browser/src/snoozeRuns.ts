// Snoozing as it runs: the headless wake-up's schedule, the Undo of a snooze, and what closing does to a page that comes back again
// and again. The rules are in core/snooze.ts and the reducer; the words for the person are here, so that the sidebar, the tab strip and
// the Browser's own menus say the same.
//
// A repeat belongs to the open page. Closing it puts it away until its next time, and the notice says when that is and offers to stop:
// that is the moment the person knows whether they still want it.
import { signal } from "@preact/signals";
import { repeatSaid } from "@mini/types/snoozeRepeat";
import { untilWords } from "./core/snoozeChange";
import { sameSnoozeState, snoozeLabel, snoozeStateOf, type SnoozeState } from "./core/snooze";
import { pageTitle } from "./core/url";
import { mini } from "./mini";
import { dispatch, noteSnoozed, tabs } from "./state";

export const WAKE_SCHEDULE = "snooze.wake";

/** The tab the Browser's own snooze picker is open for, and where (ui/SnoozeAsk.tsx). */
export const snoozeAsked = signal<{ tabId: string; x?: number; y?: number } | null>(null);

export async function ensureWakeSchedule(): Promise<void> {
  try { await mini.cap("schedule", "set", { id: WAKE_SCHEDULE, action: "browser.snooze.wake.v1", every: "1m", label: "Bring snoozed tabs back" }); } catch { /* this view's own timer still brings them back */ }
}
/**
 * Have the worker look after the snoozed tabs now, not in a minute: a page that waits for a change gets its first look while the person
 * may still be there, and one that no longer waits is no longer looked at.
 */
let waited = false;
export async function tendNow(): Promise<void> {
  waited = tabs.peek().tabs.some((t) => t.snoozeChange);
  try { await mini.call("browser.snooze.wake.v1", {}); } catch { /* the minute's run does it */ }
}
export async function dropWakeScheduleIfIdle(): Promise<void> {
  waited ||= tabs.value.tabs.some((t) => t.snoozeChange);
  // The worker takes the schedule away itself, once it has let go of the pages that waited.
  if (waited && !tabs.value.tabs.some((t) => t.snoozeChange)) return tendNow();
  if (tabs.value.tabs.some((t) => t.snoozedUntil)) return;
  try { await mini.cap("schedule", "remove", { id: WAKE_SCHEDULE }); } catch { /* none */ }
}

const find = (id: string) => tabs.peek().tabs.find((t) => t.id === id);
const nameOf = (id: string): string => { const t = find(id); return t ? pageTitle(t).slice(0, 40) : "Tab"; };

// ---------------------------------------------------------------- Undo

/** The buttons on the notices. Not "Undo" or "Bring back": the page-place and tidy notices listen for those. */
export const UNDO_SNOOZE = "Undo snooze";
export const STOP_REPEAT = "Stop repeating";
/** The last snooze of each tab, while its Undo may still be pressed: several tabs can be snoozed at once. */
const UNDO_KEPT = 100;
const undos = new Map<string, { was: SnoozeState; expected: SnoozeState; front: boolean }>();
let lastSnoozed: string | null = null;
let lastPutAway: string | null = null;

/** Run a snooze of `id` and remember how the tab was. */
export async function withSnoozeUndo<T>(id: string, run: () => Promise<T>): Promise<T> {
  const before = find(id), front = tabs.peek().activeId === id;
  const out = await run();
  const after = find(id);
  undos.delete(id);
  if (before && after) undos.set(id, { was: snoozeStateOf(before), expected: snoozeStateOf(after), front });
  for (const old of undos.keys()) { if (undos.size <= UNDO_KEPT) break; undos.delete(old); }
  return out;
}

/** Take back the last snooze of `id`: open again (in front, when it was), or snoozed as it was before. False when it moved on since. */
export async function undoSnooze(id: string): Promise<boolean> {
  const u = undos.get(id);
  undos.delete(id);
  const now = find(id);
  if (!u || !now || !sameSnoozeState(snoozeStateOf(now), u.expected)) return false;
  await dispatch({ type: "undoSnooze", id, was: u.was, expected: u.expected, now: Date.now() }, ...(u.front && !u.was.snoozedUntil ? [{ type: "activate" as const, id, now: Date.now() }] : []));
  noteSnoozed();
  void (find(id)?.snoozedUntil ? ensureWakeSchedule() : dropWakeScheduleIfIdle());
  const back = find(id);
  return !!back && sameSnoozeState(snoozeStateOf(back), u.was);
}

// ---------------------------------------------------------------- what is said

/** A tab was snoozed: its time is watched, and unless the shell speaks for several at once (`quiet`), the person is told, with Undo. */
export function saySnoozed(id: string, until: number, quiet = false): void {
  noteSnoozed();
  const tab = find(id), rule = tab?.snoozeRepeat;
  void ensureWakeSchedule().then(() => (tab?.snoozeChange ? tendNow() : undefined));
  if (quiet) return;
  lastSnoozed = id;
  mini.ui.toast(`${nameOf(id)} snoozed until ${tab?.snoozeChange ? untilWords(tab) : snoozeLabel(until)}${rule ? `, then ${repeatSaid(rule)}` : ""}`, UNDO_SNOOZE);
}

/** An open page that repeats was closed: say when it comes back, and offer to stop. */
export function sayPutAway(id: string): void {
  const until = find(id)?.snoozedUntil;
  if (!until) return;
  lastPutAway = id;
  mini.ui.toast(`${nameOf(id)} comes back ${snoozeLabel(until)}`, STOP_REPEAT);
}

export function sayStoppedRepeat(id: string): void {
  const until = find(id)?.snoozedUntil;
  mini.ui.toast(until ? `${nameOf(id)} comes back once more, ${snoozeLabel(until)}` : `${nameOf(id)} no longer comes back by itself`);
}

/** Answers the two buttons. `close` closes a tab for good, into recently closed tabs. Returns what stops listening. */
export function listenSnoozeToasts(close: (id: string) => Promise<unknown>): () => void {
  return mini.on("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name !== "toast.action") return;
    const action = (cmd.args as { action?: unknown } | undefined)?.action;
    // Each is taken before any await: a second press finds nothing to do.
    if (action === UNDO_SNOOZE && lastSnoozed) {
      const id = lastSnoozed;
      lastSnoozed = null;
      void undoSnooze(id).then((done) => { if (!done) mini.ui.toast("That tab changed since, so its snooze stays as it is."); }, () => mini.ui.toastError("Couldn’t undo that just now."));
    }
    if (action === STOP_REPEAT && lastPutAway) {
      const id = lastPutAway;
      lastPutAway = null;
      // It was closed a moment ago and is not wanted again: it closes for good. One that came back meanwhile stays, without its rule.
      void (async () => {
        const name = nameOf(id), away = !!find(id)?.snoozedUntil;
        await dispatch({ type: "stopRepeat", id });
        if (away) await close(id);
        mini.ui.toast(`${name} no longer comes back by itself`);
      })().catch(() => mini.ui.toastError("Couldn’t stop that just now."));
    }
  });
}
