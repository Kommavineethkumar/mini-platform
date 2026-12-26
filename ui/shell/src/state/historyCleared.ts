// Look again (the Browser app setting `labsLookAgain`, whose switch is on Watched pages; design hub browse.html#look-again): "To forget: this page's Forget
// button, or Settings › Privacy › Clear history for both." Delete browsing data runs here in the shell, and the host rewrites the
// Browser's history list without telling the Browser, so a Browser pane open beside Settings went on showing "Changed since" for
// pages whose visits were gone until it next came to the front. Every browsing-data clear the shell makes goes through this: once
// the host answered, and only while the person has Look again on, each Browser frame is told what range was deleted (a
// `lookAgain.historyCleared {since?, until}` command, times only, never an address). The Browser then forgets at once the kept text
// of pages read in that range and of pages History no longer has a visit for (apps/browser/src/core/lookAgainHistoryTie.ts).
// Find pages by what they said (Labs, docs/design/find-by-words.md) listens for the same word, with its own switch.
// An agent-only clear sends nothing, since Agent tabs are never kept. With the switch off, nothing is sent.
//
// Other windows (LABS-BUILT.md, Look again round sixty-eight's gap): a clear made in a window with no Browser frame reached Browser
// frames in other windows only when one came to the front. The window that cleared now also posts the same range to this origin's
// other shell windows over a BroadcastChannel (times only, never an address), and each window that has a Browser frame and still
// finds Look again on tells its own Browser frames, as the clearing window does. A window never passes the word on again.
import { api } from "../api/client";
import { broadcast, framesOf } from "../frame/bridge";
import { BROWSER_APP, labById, readLab } from "./labs";
import { forgetBrowsedLayouts } from "./layoutRecallStore";
import { forgetBrowsedOpened } from "./openedLately";
import { forgetBrowsedWords } from "./foundWords";

/** The command the Browser listens for (`HISTORY_CLEARED_COMMAND` in apps/browser/src/core/lookAgainHistoryTie.ts). */
export const HISTORY_CLEARED_COMMAND = "lookAgain.historyCleared";

/**
 * What a browsing-data clear asks the host for (`POST /api/v1/data/clear-browsing`). `agentStorage` also deletes what agents saved
 * for web sites; the host takes it only without `since` or `agentOnly`, so it is sent only for a clear of everything.
 */
export interface ClearBrowsingBody { since?: number; agentOnly?: boolean; agentStorage?: boolean }

/** The word's args: the range the clear covered, up to when the shell asked. */
export function clearedArgs(b: ClearBrowsingBody, until: number): { since?: number; until: number } | null {
  if (b.agentOnly) return null;
  return b.since === undefined ? { until } : { since: b.since, until };
}

/** The channel this origin's shell windows share for Look again's word that browsing data was deleted. */
export const HISTORY_CLEARED_CHANNEL = "mini.lookAgain.historyCleared";

/** The range a clear covered, as the Browser reads it (`HistoryCleared` in apps/browser/src/core/lookAgainHistoryTie.ts). */
export interface ClearedRange { since?: number; until: number }

/** What one window posts to the others: who posted it and the range, nothing else. */
export interface ClearedWord extends ClearedRange { kind: "cleared"; id: string }

/** This window, so it never takes its own word for another's. */
const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Another window's word as a range, or null when it is not one (a stray message, a missing or backwards range, our own word). */
export function readClearedWord(v: unknown, self: string = me): ClearedRange | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (m.kind !== "cleared" || typeof m.id !== "string" || !m.id || m.id === self || !finite(m.until)) return null;
  if (m.since === undefined) return { until: m.until };
  return finite(m.since) && m.since <= m.until ? { since: m.since, until: m.until } : null;
}

/** The channel this window listens on, while the relay runs. */
let listening: BroadcastChannel | null = null;

/** Post the range to the other shell windows. Never throws; where there is no BroadcastChannel, they check when they come back. */
function tellOtherWindows(args: ClearedRange): void {
  if (typeof BroadcastChannel === "undefined") return;
  const word: ClearedWord = { kind: "cleared", id: me, ...args };
  try {
    if (listening) { listening.postMessage(word); return; }
    const ch = new BroadcastChannel(HISTORY_CLEARED_CHANNEL);
    ch.postMessage(word);
    ch.close();
  } catch { /* the window is closing: the Browser checks when it comes back */ }
}

const toBrowsers = (args: ClearedRange) => broadcast({ type: "command", name: HISTORY_CLEARED_COMMAND, args }, (c) => c.appId === BROWSER_APP);

/** Whether the Browser shows what changed since the last visit, and so keeps page text. Its own setting, read from the host. */
export const lookAgainKeeps = async (): Promise<boolean> => (await api.settings(BROWSER_APP))?.labsLookAgain === true;

/** Whether the Browser keeps page text at all: Look again, or Find pages by what they said, is on. False when neither can be read. */
async function keepsPageText(): Promise<boolean> {
  const lab = labById("pagewords");
  const on = await Promise.all([lookAgainKeeps(), lab ? readLab(lab) : false].map((x) => Promise.resolve(x).catch(() => false)));
  return on.includes(true);
}

/** Tell the Browser frames of this window and the other windows, while Look again is on. Never throws: the Browser also checks when it comes back. */
export async function tellBrowsersCleared(b: ClearBrowsingBody, until: number): Promise<boolean> {
  const args = clearedArgs(b, until);
  if (!args || !(await keepsPageText())) return false;
  toBrowsers(args);
  tellOtherWindows(args);
  return true;
}

/**
 * Another window's word: tell this window's Browser frames, only when there is a ready one and Look again is still on. Never passed
 * on to other windows. Answers whether it told.
 */
export async function relayClearedWord(v: unknown): Promise<boolean> {
  const args = readClearedWord(v);
  if (!args || !framesOf(BROWSER_APP).some((c) => c.ready)) return false;
  if (!(await keepsPageText())) return false;
  toBrowsers(args);
  return true;
}

/** Listen for other windows' word, for the life of this window. Returns the way to stop. With no BroadcastChannel, nothing listens. */
export function startClearedRelay(): () => void {
  if (listening || typeof BroadcastChannel === "undefined") return () => {};
  const ch = new BroadcastChannel(HISTORY_CLEARED_CHANNEL);
  (ch as unknown as { unref?: () => void }).unref?.();
  const onMsg = (e: MessageEvent) => { void relayClearedWord(e.data); };
  ch.addEventListener("message", onMsg);
  listening = ch;
  return () => {
    ch.removeEventListener("message", onMsg);
    ch.close();
    if (listening === ch) listening = null;
  };
}

/** The command that tells the Browser agent storage was deleted (the same name as `AGENT_STORAGE_CLEARED_COMMAND` in the Browser's ui/useAgentStorage.ts). */
export const AGENT_STORAGE_CLEARED_COMMAND = "agentStorage.cleared";

/**
 * Tell this window's ready Browser frames that agent storage was deleted, so an open Agent storage view, Site information and the
 * X-ray line read again. The host also sends one `storage.changed` word naming the agent storage prefix, which reaches every
 * window; this is the shell's own, immediate word to the frames it holds, and it does not wait for Look again, which is about history.
 */
export function tellBrowsersAgentStorageCleared(): void {
  broadcast({ type: "command", name: AGENT_STORAGE_CLEARED_COMMAND, args: {} }, (c) => c.appId === BROWSER_APP);
}

/**
 * Delete browsing data through the host, then tell the Browser what went. Answers the host's own count and, when Half-remembered's
 * layout history kept pages from that range, how many it took out (`layoutPages`, state/recallBrowsingCleared.ts), so the history
 * the person cleared does not live on there.
 */
export async function clearBrowsingHistory(b: ClearBrowsingBody = {}): Promise<{ cleared: number; agentStorage?: number; layoutPages?: number }> {
  const until = Date.now();
  const r = await api.clearBrowsingHistory(b);
  void tellBrowsersCleared(b, until);
  if (b.agentStorage) tellBrowsersAgentStorageCleared();
  const range = { ...(b.since !== undefined ? { since: b.since } : {}), until, ...(b.agentOnly ? { agentOnly: true } : {}) };
  const pages = forgetBrowsedLayouts(range);
  forgetBrowsedOpened(range); // and the pages in the launcher's "Pick up again"
  forgetBrowsedWords(range); // and the person's own words for them
  return pages ? { ...r, layoutPages: pages } : r;
}
