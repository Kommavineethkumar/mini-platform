// Go to a moment of a video (Labs, `labsMoments`; docs/design/video-moments.md): once the page in a tab is up, its player is taken to the
// time. Used by the rail, and by a link that names a moment (`#t=754`, YouTube's `t=754s`) when another app opens it: the tab that shows
// the page already comes forward and moves there, instead of a second copy.
//
//   the site went there by itself            -> nothing is done and nothing is said
//   the player is somewhere else             -> it is moved; whether it plays or not stays as it is
//   no player, a live one, or it won't move  -> the page stays, and one quiet line says so
//
// Every wait is bounded, a second ask for the same tab replaces the first, and moving on to another page ends it silently, as in
// passageOpen.ts, whose waiting this follows.
import { MiniApiError, momentLabel, momentOf } from "@mini/sdk";
import { momentPageKey, momentTab, readMomentAnswer } from "./core/moments";
import { momentScript } from "./core/momentScript";
import { profileField, type Identity } from "./core/identity";
import { quietToast } from "./live";
import { LOAD_WAIT_MS, tabPage, type PassageState } from "./passageOpen";
import { evalIn } from "./pages";
import { openIn } from "./profiles";
import { readerLeave } from "./readerLeave";
import { tabs } from "./state";
import { handleViewParams } from "./viewHandoff";

export interface MomentDeps {
  look(tabId: string): PassageState | null;
  run(tabId: string, script: string): Promise<unknown>;
  leaveReader(tabId: string): void;
  toast(text: string): void;
  wait(ms: number): Promise<void>;
}
export type MomentResult = "there" | "none" | "live" | "short" | "refused" | "unread" | "left" | "replaced";

/** Tries on a page that is up, and on one that has just loaded and may still be drawing its player (ms). */
export const OPEN_TRIES_MS: readonly number[] = [0, 700, 2000];
export const LOADED_TRIES_MS: readonly number[] = [300, 1200, 2600, 5000, 9000];
const LOOK_MS = 200, SETTLED_MS = 2000, TAKE_MS = 400, NEAR_S = 3;

export function createMomentOpener(deps: MomentDeps) {
  const latest = new Map<string, number>();
  let seq = 0;

  async function go(tabId: string, seconds: number, mine: number): Promise<MomentResult> {
    let waited = 0, page: string | null = null;
    for (; page === null; waited += LOOK_MS) {
      if (latest.get(tabId) !== mine) return "replaced";
      const s = deps.look(tabId);
      if (!s) return "left";
      if (s.at === "ready" || (s.at === "settling" && waited >= SETTLED_MS)) { page = momentPageKey(s.url); if (!page) return "left"; break; }
      // The page never came up: its own card says why.
      if (s.at === "stopped" || waited >= LOAD_WAIT_MS) return "unread";
      await deps.wait(LOOK_MS);
    }
    const fresh = waited > 0, tries = fresh ? LOADED_TRIES_MS : OPEN_TRIES_MS, label = momentLabel(seconds);
    let why: MomentResult = "unread", url = "", front = false;
    for (let i = 0; i < tries.length; i++) {
      await deps.wait((tries[i] ?? 0) - (tries[i - 1] ?? 0));
      if (latest.get(tabId) !== mine) return "replaced";
      const now = deps.look(tabId);
      if (!now || momentPageKey(now.url) !== page) return "left";
      url = now.url; front = now.front;
      const ask = async (to?: number) => readMomentAnswer(await deps.run(tabId, momentScript(to)));
      try {
        const read = await ask();
        if (!read) continue;
        if (!read.found) { why = "none"; continue; }
        if (read.live) { why = "live"; continue; }
        // It may have been playing since the page took it there itself.
        const there = (at: number, late: number) => at >= seconds - NEAR_S && at <= seconds + NEAR_S + late;
        if (there(read.at, fresh && read.on ? (tries[i] ?? 0) / 1000 : 0)) {
          // On a page that was open already, close by is not there: the person asked for this moment.
          if (fresh || Math.abs(read.at - seconds) < 1) return "there";
        }
        // Shorter than the time: an advert before the video, or another video.
        if (read.length !== undefined && seconds > read.length + 1) { why = "short"; continue; }
        await ask(seconds);
        await deps.wait(TAKE_MS);
        const after = await ask();
        if (after?.found && there(after.at, 0)) return "there";
        why = "refused";
      } catch (e) {
        if (e instanceof MiniApiError && e.code === "unsupported_role") { why = "unread"; break; }
      }
    }
    // A site that reads the time from its own address (YouTube) goes there after its advert, without Mini.
    if (!front || (why === "short" && fresh && momentOf(url))) return why;
    deps.toast(why === "none" ? `There is no video on this page to take to ${label}.` : why === "live" ? `This is live, so there is no ${label} to go to.`
      : why === "short" ? `The video on this page is shorter than ${label}.` : why === "refused" ? `This page didn’t let Mini go to ${label}.` : `Mini can’t move the video on this page. The moment is at ${label}.`);
    return why;
  }

  return async (tabId: string, seconds: number): Promise<MomentResult> => {
    const mine = ++seq;
    latest.set(tabId, mine);
    deps.leaveReader(tabId);
    try { return await go(tabId, seconds, mine); } finally { if (latest.get(tabId) === mine) latest.delete(tabId); }
  };
}

/** Take the page in `tabId` to a time, once it is up. Never rejects. */
export const showMoment: (tabId: string, seconds: number) => Promise<MomentResult> = createMomentOpener({
  look: (tabId) => tabPage(tabId),
  run: (tabId, script) => evalIn(tabId, script),
  leaveReader: (tabId) => { readerLeave.value = { tabId }; },
  toast: (text) => { quietToast(text); },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});

/**
 * A link another app sent (`open.url`) that names a moment: the open tab with that page, signed in as the profile the link opens in,
 * comes forward and moves there, in whichever pane shows it (viewHandoff.ts). With no such tab it opens as any link does.
 */
export async function openAtMoment(url: string, seconds: number, id: Identity, opts?: Parameters<typeof openIn>[2]): Promise<string> {
  const tab = id.kind === "private" ? undefined : momentTab(url, tabs.peek().tabs, profileField(id) ?? null);
  if (tab) { await handleViewParams({ tabId: tab.id, moment: seconds }); return tab.id; }
  const opened = await (opts ? openIn(url, id, opts) : openIn(url, id));
  if (id.kind !== "private") void showMoment(opened, seconds);
  return opened;
}
