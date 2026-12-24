// Moments of a video (Labs, Browser setting `labsMoments`, off by default; docs/design/video-moments.md): the switch, and whether the
// tab in front has something to keep a moment of, for the menus and the command bar. The rail, the page script and what is kept load
// on first use (moments.ts, ui/Moments.tsx), so with the switch off none of it is ever fetched and no page is asked anything.
import { computed, effect, signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { audible, mediaPaused } from "./pageAudio";
import { answersScripts, evalIn, pages, visible } from "./pages";
import { activeTab, settings } from "./state";

export const momentsOn = computed(() => settings.value.labsMoments === true);
/** The tab whose moments are shown beside its page. One at a time; it waits while another tab is in front. */
export const momentsRail = signal<string | null>(null);

/** A web page of the person's own. A private one keeps its moments in memory only (moments.ts); an agent's tab has none. */
export const mayKeepMoments = (t: Tab | null | undefined): t is Tab => !!t && !t.agent && !t.peek && !t.snoozedUntil && isWebUrl(t.url);

/** Tabs whose page said it has a player, with the load and address that said so. In memory only. */
const players = signal<Readonly<Record<string, string>>>({});
const pageNow = (t: Tab): string => { const p = pages.value[t.id]; return `${p?.wvId ?? "f"}|${p?.loadStart ?? 0}|${t.url}`; };

/** Whether "Keep this moment" is offered for a tab: something in it sounds, was paused here, or can be played. */
export const offersMoments = (t: Tab | null | undefined): boolean =>
  momentsOn.value && mayKeepMoments(t) && (audible.value.has(t.id) || mediaPaused.value.has(t.id) || players.value[t.id] === pageNow(t));

/** The page in front is asked twice after it loads or moves on, never on a timer: a player is often drawn a moment later. */
const ASK_MS = [600, 3500];
/** Follow the tab in front while the switch is on. Answers the way to stop. */
export function followPlayers(): () => void {
  const front = computed(() => { const t = activeTab.value, p = t && pages.value[t.id]; return momentsOn.value && visible.value && mayKeepMoments(t) && p && !p.loading && !p.failed ? `${t.id}\n${pageNow(t)}` : ""; });
  return effect(() => {
    if (!front.value) return;
    const [id = "", page = ""] = front.value.split("\n");
    const ask = async () => {
      const { momentScript } = await import("./core/momentScript");
      const a = answersScripts(id) ? await evalIn<{ found?: unknown } | null>(id, momentScript()).catch(() => null) : null;
      if (a?.found === true && front.peek() === `${id}\n${page}`) players.value = { [id]: page };
    };
    const timers = ASK_MS.map((ms) => setTimeout(() => void ask(), ms));
    return () => { for (const t of timers) clearTimeout(t); };
  });
}

/** "Keep this moment": the time the page's player is at, noted without stopping it, and the rail beside the page. */
export async function keepMoment(tabId: string): Promise<boolean> {
  return momentsOn.peek() ? (await import("./moments")).keep(tabId) : false;
}
