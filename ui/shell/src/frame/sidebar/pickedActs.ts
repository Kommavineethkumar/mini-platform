// What the row menu of several picked tabs does (Cmd- or Ctrl-click, state/makeStack.ts): every row of that menu acts on all of
// them, never on the one under the pointer. The picks are read again when the menu opens, so a tab that closed, turned private,
// was pinned or grouped since is left out and the counts say so. Close goes through the row's own close and offers one Undo for
// all of them (closeUndo.ts); the rest sends each tab the command its own menu would, one after another, in the sidebar's order.
import type { SnoozeRepeat } from "@mini/types";
import { repeatSaid } from "@mini/types/snoozeRepeat";
import { announce } from "../../state/announce";
import { COMPARE_ACTION } from "../../state/groupMenu";
import { BROWSER_APP } from "../../state/labs";
import { canStack, clearPicked, pickedTabs } from "../../state/makeStack";
import { hideOptimistically } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { pickWords } from "../../state/snoozePick";
import { toast } from "../../state/store";
import { CLOSE_UNDO_ACTION, CLOSE_UNDO_MS, closeRow, closeUndoOf } from "./closeUndo";
import { sidebarCommand } from "./commands";

/** The picked tabs, in the sidebar's order, when `e` is one of two or more of them; null for a menu that is about `e` alone. */
export function pickedWith(e: SbEntry, list: readonly SbEntry[], picked: ReadonlySet<string>): SbEntry[] | null {
  if (!canStack(e) || !picked.has(keyOf(e))) return null;
  const rows = pickedTabs(list, picked);
  return rows.length >= 2 ? rows : null;
}

type EntryAction = NonNullable<SbEntry["actions"]>[number];
const tabsWord = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;

/** The app's own rows that make sense for all of them: Pin, and Move to a group. Only those every picked tab offers. */
export function sharedActs(rows: readonly SbEntry[]): { pin: boolean; groups: EntryAction[] } {
  const every = (id: string) => rows.every((e) => e.actions?.some((a) => a.id === id));
  const groups = (rows[0]?.actions ?? []).filter((a) => a.id.startsWith("group:") && a.id !== "group:new" && a.id !== "group:none" && every(a.id));
  return { pin: every("pin"), groups };
}

/** Send each tab the same command, one after another. Resolves with the tabs whose app answered. */
async function each(rows: readonly SbEntry[], send: (e: SbEntry) => Promise<unknown>): Promise<SbEntry[]> {
  const done: SbEntry[] = [];
  for (const e of rows) if ((await send(e)) !== null) done.push(e);
  return done;
}

/** Pin, or move to a group, each of the picked tabs; `words` says it for assistive technology ("Pinned 3 tabs."). */
export async function actOnRows(rows: readonly SbEntry[], action: string, words: (n: string) => string): Promise<void> {
  clearPicked();
  const done = await each(rows, (e) => sidebarCommand(e, "action", { action }));
  if (done.length) announce(words(tabsWord(done.length)));
}

/**
 * Compare pages (the Browser's lab): the first tab comes forward, so the Browser is in sight, and the Browser sets them all side by
 * side in a tab of its own. It checks each one again.
 */
export async function compareRows(rows: readonly SbEntry[]): Promise<void> {
  const first = rows[0];
  if (!first || rows.length < 2) return;
  clearPicked();
  if ((await sidebarCommand(first, "activate")) !== null) await sidebarCommand(first, "action", { action: COMPARE_ACTION, ids: rows.map((e) => e.id) });
}

/** Can this row come back again and again? The Browser's pages can; a private one is gone when Mini closes, so it comes back once. */
export const mayRepeat = (e: SbEntry): boolean => e.appId === BROWSER_APP && e.kind === "tab" && !e.private && !e.redacted && !e.state?.agent;

/** The row's own actions behind the snooze menu (CONTRACT § 3.4): end its repeat, and take back its last snooze. */
export const SNOOZE_STOP = "snooze:stop";
const SNOOZE_UNDO = "snooze:undo";
/** A row lists this one when its page can come back as soon as it changes. */
export const SNOOZE_CHANGE = "snooze:change";
export const mayWait = (e: SbEntry): boolean => e.appId === BROWSER_APP && !e.redacted && !!e.actions?.some((a) => a.id === SNOOZE_CHANGE);

/**
 * Snooze them all until the same time. The app is asked to keep its own notice to itself, so one line says it for all, with one Undo.
 * `repeat` is a rule to come back on, null to come back once, and left out by the short choices: a row that repeats goes on doing so.
 */
export async function snoozeRows(rows: readonly SbEntry[], until: number, repeat?: SnoozeRepeat | null): Promise<void> {
  const only = rows[0];
  const how = { until, ...(repeat !== undefined ? { repeat } : {}) };
  if (only && rows.length === 1) { void sidebarCommand(only, "snooze", how); return; }
  clearPicked();
  const done = await each(rows, (e) => sidebarCommand(e, "snooze", { ...how, quiet: true }));
  if (!done.length) return;
  const words = `${tabsWord(done.length)} snoozed until ${pickWords(until)}${repeat ? `, then ${repeatSaid(repeat)}` : ""}`;
  const back = done.filter((e) => e.appId === BROWSER_APP);
  toast(words, back.length ? { action: "Undo", ttl: CLOSE_UNDO_MS, undo: true, onAction: () => void each(back, (e) => sidebarCommand(e, "action", { action: SNOOZE_UNDO })) } : {});
}

/** Snooze them all until their pages change, and until `latest` at most (null: no latest time), with one line and one Undo as above. */
export async function snoozeRowsUntilChange(rows: readonly SbEntry[], latest: number | null): Promise<void> {
  const only = rows[0], how = { change: true, ...(latest === null ? {} : { until: latest }) };
  if (only && rows.length === 1) { void sidebarCommand(only, "snooze", how); return; }
  clearPicked();
  const done = await each(rows, (e) => sidebarCommand(e, "snooze", { ...how, quiet: true }));
  if (done.length) toast(`${tabsWord(done.length)} snoozed until they change${latest === null ? "" : `, or ${pickWords(latest)} at the latest`}`, { action: "Undo", ttl: CLOSE_UNDO_MS, undo: true, onAction: () => void each(done, (e) => sidebarCommand(e, "action", { action: SNOOZE_UNDO })) });
}

/**
 * Close them all, with one Undo for the ones the app kept. The tab in front closes last, so the app does not bring each of the
 * others forward on the way.
 */
export async function closeRows(rows: readonly SbEntry[]): Promise<void> {
  const only = rows[0];
  if (only && rows.length === 1) return closeRow(only);
  clearPicked();
  const inFront = (e: SbEntry) => !!e.selected || !!e.state?.active;
  const order = [...rows.filter((e) => !inFront(e)), ...rows.filter(inFront)];
  for (const e of order) hideOptimistically(e); // all at once, not one by one as each close is answered
  const kept: SbEntry[] = [];
  const done = await each(order, async (e) => {
    const answer = await sidebarCommand(e, "close");
    if (closeUndoOf(answer)) kept.push(e);
    return answer;
  });
  if (kept.length) offerReopen(kept, done.length, order.find(inFront));
}

function offerReopen(kept: readonly SbEntry[], closed: number, front: SbEntry | undefined) {
  toast(`Closed ${tabsWord(closed)}.`, {
    action: "Undo", ttl: CLOSE_UNDO_MS, icon: "history", undo: true,
    onAction: () => {
      // Backwards, so each finds the tabs that were beside it when it closed.
      void each([...kept].reverse(), (e) => sidebarCommand(e, "action", { action: CLOSE_UNDO_ACTION })).then(async (back) => {
        if (!back.length) return;
        // Each comes back in front; end on the one the person was on.
        if (front && back.includes(front)) await sidebarCommand(front, "activate");
        announce(back.length === kept.length ? `Reopened ${tabsWord(back.length)}.` : `Reopened ${back.length} of ${tabsWord(kept.length)}.`);
      });
    },
  });
}
