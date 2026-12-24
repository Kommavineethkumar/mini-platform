// Mini suggests a live card (Labs: `labs.sitecards`): when the sidebar tells the Browser that the person left a tab, and what is on
// offer. The Browser counts the looks and decides (apps/browser/src/cardOffer.ts); the shell knows when a look ends, also by way of
// another app's pane, and whether now is a time to be shown something: not while Mini is locked, presenting or shared, not in Do Not
// Disturb or a focus block, and not with the sidebar put away.
import { effect, signal, untracked } from "@preact/signals";
import { announce } from "../../state/announce";
import { LEFT_MS, OFFER_ACTION, OFFER_STAYS_MS, OFFER_WAIT_MS, readOffer, type CardOffer } from "../../state/cardOffer";
import { focusRun } from "../../state/focusDim";
import { BROWSER_APP } from "../../state/labs";
import { labSiteCards } from "../../state/labSignals";
import { dnd } from "../../state/proactive";
import { columns } from "../../state/layout";
import { entries } from "../../state/sidebar";
import { mayHaveLiveCard } from "../../state/siteCard";
import type { SbEntry } from "../../state/sidebarModel";
import { layout } from "../../state/store";
import { sidebarQuery } from "./commands";
import { liveCardsShown } from "./liveCardsShown";

export interface Offered extends CardOffer { id: string; url: string; since: number }
/** The card on offer, by its tab's row. */
export const offered = signal<Offered | null>(null);
export const dropOffer = (): void => { offered.value = null; };

const row = (id: string): SbEntry | undefined => entries.value.find((e) => e.appId === BROWSER_APP && e.id === id);
const mayShow = (): boolean => liveCardsShown.peek() && !dnd.peek() && !focusRun.peek() && !offered.peek() && !document.hidden;

/** Tell the Browser that a look at a tab ended, and take the card it may answer with. */
async function tellLeft(id: string, url: string, ms: number): Promise<void> {
  if (untracked(() => row(id))?.url !== url || !labSiteCards.peek()) return;
  const got = readOffer(await sidebarQuery(BROWSER_APP, "action", { id, action: OFFER_ACTION, ms, may: mayShow() }, OFFER_WAIT_MS).catch(() => null));
  if (!got || !mayShow() || untracked(() => row(id))?.url !== url) return;
  offered.value = { ...got, id, url, since: Date.now() };
  announce(`Mini suggests a live card for ${got.host}. It is at the end of the sidebar.`);
}

let watchers = 0, stopWatch: (() => void) | null = null;
/** Watch which tab is in front, for as long as a sidebar that could show an offer is there. The docked one and the floating one share it. */
export function watchLooks(): () => void {
  if (++watchers === 1) stopWatch = watch();
  return () => { if (--watchers === 0) { stopWatch?.(); stopWatch = null; } };
}
function watch(): () => void {
  /** The Browser's tabs on screen now, one for each pane of it, and since when. */
  let onScreen = new Map<string, { url: string; since: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const stops = [
    effect(() => {
      const there = labSiteCards.value && columns(layout.value).some((i) => i.appId === BROWSER_APP);
      const now = Date.now(), next = new Map<string, { url: string; since: number }>();
      for (const e of there ? entries.value : []) if (e.state?.active && e.url && mayHaveLiveCard(e, BROWSER_APP)) {
        const was = onScreen.get(e.id);
        // Another address in the same tab is not leaving it: the page that was looked at is gone.
        next.set(e.id, was?.url === e.url ? was : { url: e.url, since: now });
      }
      // A press on the pane beside it is no end either: the page is still in view.
      for (const [id, was] of onScreen) if (!next.has(id)) {
        const t = setTimeout(() => { timers.delete(t); void tellLeft(id, was.url, now - was.since); }, LEFT_MS);
        timers.add(t);
      }
      onScreen = next;
    }),
    // It goes when its tab does, or its tab moves on, when the switch goes off, and by itself after a while.
    effect(() => {
      const o = offered.value;
      clearTimeout(timer);
      if (!o) return;
      if (!labSiteCards.value || row(o.id)?.url !== o.url) { untracked(dropOffer); return; }
      timer = setTimeout(dropOffer, Math.max(0, OFFER_STAYS_MS - (Date.now() - o.since)));
    }),
  ];
  return () => { for (const s of stops) s(); clearTimeout(timer); for (const t of timers) clearTimeout(t); offered.value = null; };
}
