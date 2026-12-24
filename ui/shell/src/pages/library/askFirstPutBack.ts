// Lab "What it can touch", round sixty-five: one Undo for "Ask me first in <app>", wherever you pressed it. Round fifty-one
// put the press on an app's Library page with an Undo for 10 minutes, but the Undo lived in that page: leaving the page lost
// it. Round sixty-three drew the app's map over its pane and only said what agents may do there, pointing to the Library to
// take it back. Now the pane's sheet has the same press, and a press made there or on the Library page is kept here, in this
// window's memory, for 10 minutes, keyed by the app and the context it was made in (as touchPutBack.ts keeps a tile's
// revoke). Either place shows it with its Undo, after closing the sheet or leaving the page and coming back.
//
// It only ever takes back the person's own press: an Undo restores exactly the Trust lines that press struck (the host
// re-inserts the same line, with its limits and end), each line once, whichever place or toast presses it. It never makes a
// new line or widens one. Nothing is stored on disk or sent anywhere; closing the window forgets it.
import { signal } from "@preact/signals";
import { ASK_FIRST_UNDO_MS } from "../common/touchAgents";
import { whereNow } from "../common/touchPutBack";
import { restoreRefusal } from "../settings/trustLogic";
import type { AppAgentYes } from "./appAgentYeses";

/** One "Ask me first" press whose Undo still stands: whose app, the permissions it struck, until when and where it was made. */
export interface AskedPress { appId: string; appName: string; struck: AppAgentYes[]; until: number; where: string; undoing?: boolean }

/** Every press in this window, newest last. Read `.value` in a component so it redraws when one comes or goes. */
export const askedPresses = signal<readonly AskedPress[]>([]);

// The lines struck by a press that no Undo has put back yet: an Undo restores only these, and each once.
let pending = new Set<string>();
const timers = new Map<AskedPress, ReturnType<typeof setTimeout>>();

const lineOf = (y: AppAgentYes): string => y.hold.line.id;

function forget(x: AskedPress): void {
  const t = timers.get(x);
  if (t !== undefined) { clearTimeout(t); timers.delete(x); }
  if (askedPresses.peek().includes(x)) askedPresses.value = askedPresses.peek().filter((p) => p !== x);
}

/**
 * Keep a press for 10 minutes. A second press for the same app in the same context joins the first, so one Undo still puts
 * back everything not yet back. Returns what was kept, or nothing when the press struck nothing.
 */
export function keepAsked(o: { appId: string; appName: string; struck: readonly AppAgentYes[] }, now = Date.now()): AskedPress | undefined {
  if (!o.struck.length) return undefined;
  const where = whereNow();
  const ids = new Set(o.struck.map(lineOf));
  const old = askedPresses.peek().find((p) => p.appId === o.appId && p.where === where);
  const carried = old ? old.struck.filter((y) => pending.has(lineOf(y)) && !ids.has(lineOf(y))) : [];
  if (old) forget(old);
  for (const id of ids) pending.add(id);
  const x: AskedPress = { appId: o.appId, appName: o.appName, struck: [...carried, ...o.struck], until: now + ASK_FIRST_UNDO_MS, where };
  askedPresses.value = [...askedPresses.peek(), x];
  timers.set(x, setTimeout(() => {
    timers.delete(x);
    for (const y of x.struck) pending.delete(lineOf(y));
    forget(x);
  }, ASK_FIRST_UNDO_MS));
  return x;
}

/** The press standing for one app in this context: in its 10 minutes, with a line still to put back (or putting back now). */
export function askedFor(appId: string, now = Date.now()): AskedPress | undefined {
  return askedPresses.value.find((p) => p.appId === appId && p.where === whereNow() && now < p.until
    && (p.undoing === true || p.struck.some((y) => pending.has(lineOf(y)))));
}

/** What an Undo did: the permissions put back, how many it tried, and why the rest could not come back. */
export interface AskedUndo { back: AppAgentYes[]; of: number; refusal?: string }

const askRefusal = (e: unknown): string => restoreRefusal(e) ?? "Some of them can no longer be put back. The agent will ask next time, and you can allow it again then.";

/**
 * Put back exactly the lines one press struck and no Undo has put back yet, on the person's press. Nothing (undefined) when
 * every line was already put back, so a late toast or a second place restores nothing more.
 */
export async function undoAsked(api: { restoreTrust: (lineId: string) => Promise<unknown> }, x: AskedPress): Promise<AskedUndo | undefined> {
  const todo = x.struck.filter((y) => pending.has(lineOf(y)));
  if (!todo.length) return undefined;
  for (const y of todo) pending.delete(lineOf(y));
  const marked: AskedPress = { ...x, undoing: true };
  const live = askedPresses.peek().includes(x);
  if (live) {
    askedPresses.value = askedPresses.peek().map((p) => (p === x ? marked : p));
    const t = timers.get(x);
    if (t !== undefined) { timers.delete(x); timers.set(marked, t); }
  }
  const back: AppAgentYes[] = [];
  let refusal: string | undefined;
  for (const y of todo) {
    // Restore puts back the very line the press struck (same limits and end); it never makes a new one.
    try { await api.restoreTrust(lineOf(y)); back.push(y); } catch (e) { refusal ??= askRefusal(e); }
  }
  forget(live ? marked : x);
  return { back, of: todo.length, refusal };
}

/** Tests: forget every press. */
export function resetAskedForTest(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  pending = new Set();
  askedPresses.value = [];
}
