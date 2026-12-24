// Pause and resume the sound of a tab's page from the sidebar menu and the command bar. The page is asked through
// `mediaScript` (core/scripts.ts); what Mini paused is remembered in pageAudio.ts, because a paused page is no longer
// audible and its menu would otherwise have nothing to resume. Nothing here reads or stores a page's title, address or text.
import { MiniApiError } from "@mini/sdk";
import type { Tab } from "./core/types";
import { mediaScript } from "./core/scripts";
import { audible, clearMediaPaused, markMediaPaused, mediaPaused } from "./pageAudio";
import { evalIn, pages, type PageInfo } from "./pages";
import { tabs } from "./state";

/** A refusal with a plain sentence for the person. */
export class MediaError extends MiniApiError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "MediaError";
  }
}

export type MediaOp = "pause" | "play";
export type MediaState = "playing" | "paused";

interface MediaAnswer { found: number; changed: number; playing: boolean }
type Evaluate = <T>(tabId: string, script: string) => Promise<T>;

/** How long a started page gets before it is asked whether it plays (a refused or delayed start reads as not playing). */
export const PLAY_CHECK_MS = 300;

const CANT_REACH = "Mini can't reach this tab's player. Use the page's own button.";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isAnswer(v: unknown): v is MediaAnswer {
  const a = v as Partial<MediaAnswer> | null | undefined;
  return !!a && typeof a === "object" && typeof a.found === "number" && typeof a.changed === "number" && typeof a.playing === "boolean";
}

async function ask(tabId: string, op: "pause" | "play" | "state", evaluate: Evaluate, silent: boolean): Promise<MediaAnswer> {
  let answer: unknown;
  try { answer = await evaluate<unknown>(tabId, mediaScript(op, silent)); } catch { throw new MediaError(CANT_REACH); }
  // An engine that cannot return what a script computes answers nothing: that is no answer, not "silent".
  if (!isAnswer(answer)) throw new MediaError(CANT_REACH);
  return answer;
}

/**
 * Pause the tab's playing media, or start the media Mini paused. A pause is remembered on the page it was made on, so the
 * menu can offer Play; a play that the page refuses leaves it, so the person can try again or press play in the page.
 * `silent` includes media that is muted (the player of a tab the person muted, player.ts).
 */
export async function controlTabMedia(tabId: string, op: MediaOp, evaluate: Evaluate = evalIn, silent = false): Promise<void> {
  const info = pages.value[tabId];
  if (!info?.wvId) throw new MediaError(CANT_REACH);
  const wvId = info.wvId, loadStart = info.loadStart;
  if (op === "pause") {
    const r = await ask(tabId, "pause", evaluate, silent);
    // A second press right after the first finds nothing left to pause: the page is already paused by Mini, so that is done.
    if ((r.found === 0 || r.changed === 0) && mediaPaused.value.has(tabId)) return;
    if (r.found === 0 || r.changed === 0) throw new MediaError("Nothing is playing sound in this tab now.");
    // The page, or the load, may have changed while the script ran: a pause of the old one marks nothing.
    const now = pages.value[tabId];
    if (now?.wvId === wvId && now.loadStart === loadStart) markMediaPaused(tabId, wvId, loadStart, Date.now());
    return;
  }
  const started = await ask(tabId, "play", evaluate, silent);
  if (started.found === 0 || started.changed === 0) {
    clearMediaPaused(tabId);
    throw new MediaError("There's nothing to play in this tab.");
  }
  await sleep(PLAY_CHECK_MS);
  const after = await ask(tabId, "state", evaluate, silent);
  if (!after.playing) throw new MediaError("The page didn't let Mini start it. Press play in the page.");
  clearMediaPaused(tabId);
}

/** Tabs a media row may be offered for: web pages this view runs, awake, and neither private nor the agent's. */
function controllable(t: Tab, page: PageInfo | undefined): boolean {
  return !!page?.wvId && !page.loading && !t.sleeping && !t.private && !t.agent;
}

/**
 * Per tab id: "playing" while its page makes sound, "paused" after Mini paused it (until it plays again or the page
 * changes). Tabs with neither are left out, so their menu has no row.
 */
export function mediaStates(
  pageMap: Record<string, PageInfo>,
  tabList: readonly Tab[],
  audibleTabs: ReadonlySet<string>,
  pausedTabs: ReadonlySet<string>,
): Record<string, MediaState> {
  const out: Record<string, MediaState> = {};
  for (const t of tabList) {
    if (!controllable(t, pageMap[t.id])) continue;
    if (audibleTabs.has(t.id) && !t.muted) out[t.id] = "playing";
    else if (pausedTabs.has(t.id)) out[t.id] = "paused";
  }
  return out;
}

/**
 * The command bar action: pause every tab that plays sound, or, when none does, resume the tabs Mini paused. One tab that
 * cannot be reached does not stop the others; the person is told how many could not be.
 */
export async function toggleAllMedia(): Promise<void> {
  const states = mediaStates(pages.peek(), tabs.peek().tabs, audible.peek(), mediaPaused.peek());
  const playing = Object.keys(states).filter((id) => states[id] === "playing");
  const targets = playing.length ? playing : Object.keys(states).filter((id) => states[id] === "paused");
  if (!targets.length) throw new MediaError("Nothing is playing sound right now.");
  const op: MediaOp = playing.length ? "pause" : "play";
  const failures: MediaError[] = [];
  for (const id of targets) {
    try { await controlTabMedia(id, op); } catch (e) { failures.push(e instanceof MediaError ? e : new MediaError(CANT_REACH)); }
  }
  const [first] = failures;
  if (!first) return;
  if (targets.length === 1) throw first;
  const verb = op === "pause" ? "pause" : "resume";
  throw new MediaError(failures.length === targets.length ? `Couldn't ${verb} these tabs.` : `Couldn't ${verb} ${failures.length} of ${targets.length} tabs.`);
}
