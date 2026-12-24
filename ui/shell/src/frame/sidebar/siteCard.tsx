// The live card of a tab (Labs: Live cards for websites, `labs.sitecards`, off; docs/design/live-cards.md). While the pointer rests
// on a tab's row or pinned tile, the shell asks the Browser what the card of that page says, and again every few seconds for as long
// as the card is open. The Browser reads the open page and answers with plain facts (state/siteCard.ts checks them again); nothing is
// opened, woken or fetched. A tab with no live card shows its title and site, as Preview cards for tabs does.
//
// What a page says is the person's own, so there is no live card while Mini is locked, presenting or its window is shared, whatever
// Glance-safe says, and none on a private, hidden or agent's row.
import { computed } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { HoverCard, WidgetBody, wgAgo, type HoverCardHandle, type WgData } from "@mini/kit";
import { lockedNow, presenting } from "../../state/audience";
import { screenShared } from "../../state/glanceSafeStore";
import { labSiteCards } from "../../state/labSignals";
import { BROWSER_APP } from "../../state/labs";
import { EDIT_CARD_ACTION, LIVE_ROWS, SITE_CARD_ACTION, mayHaveLiveCard, readLiveCard, type LiveCard } from "../../state/siteCard";
import type { SbEntry } from "../../state/sidebarModel";
import { sidebarCommand, sidebarQuery } from "./commands";
import { TabCardFacts, type TabCard } from "./tabCard";

/** How often an open card asks again. */
export const LIVE_CARD_MS = 3000;

/** Live cards are on, and only the person can see the screen. */
export const liveCardsShown = computed(() => labSiteCards.value && !lockedNow.value && !presenting.value && !screenShared.value);
/** Whether this row's card asks the Browser what its page says. */
export const hasLiveCard = (e: SbEntry): boolean => liveCardsShown.value && mayHaveLiveCard(e, BROWSER_APP);

/** What the open card's page says: undefined until the Browser has answered, null when the page has no live card. */
function useLiveCard(e: SbEntry, open: boolean): LiveCard | null | undefined {
  const [seen, setSeen] = useState<{ key: string; card: LiveCard | null } | null>(null);
  const key = `${e.id} ${e.url ?? ""}`;
  useEffect(() => {
    if (!open) { setSeen(null); return; }
    let live = true, timer: number | undefined;
    const ask = async () => {
      const out = await sidebarQuery(BROWSER_APP, "action", { id: e.id, action: SITE_CARD_ACTION }).catch(() => null);
      if (!live) return;
      const card = readLiveCard(out);
      setSeen({ key, card });
      // A page with no card is not asked again while this card is open.
      if (card) timer = window.setTimeout(() => void ask(), LIVE_CARD_MS);
    };
    void ask();
    return () => { live = false; window.clearTimeout(timer); };
  }, [open, key]);
  return seen?.key === key ? seen.card : undefined;
}

/** "Just now", "14 min ago, tab is asleep", or why there is nothing to show. */
export function liveCardLine(c: LiveCard, now: number): string {
  if (!c.data) return c.note;
  return [wgAgo(c.at, now), c.note].filter(Boolean).join(", ");
}

/** The card for an open row: the tab's title and site, and under them what its page says. `more`: lines of the tooltip it stands in for. */
export function SiteCardBody({ hc, card, e, more = [] }: { hc: HoverCardHandle; card: TabCard; e: SbEntry; more?: string[] }) {
  const live = useLiveCard(e, hc.open);
  if (!hc.open || !hc.anchor || !hc.describedBy) return null;
  return (
    <HoverCard anchor={hc.anchor} id={hc.describedBy} fits={live ? (live.data ? `${live.data.kind}${live.data.kind === "list" ? live.data.items.length : ""}` : "say") : ""}>
      <TabCardFacts card={live === null ? card : { ...card, thumbnail: null }} />
      {more.map((l) => <span key={l} class="mini-hovercard-site">{l}</span>)}
      {live && (
        <span class="sb-live-card" data-kept={live.data && live.kept ? "" : undefined}>
          <span class="sb-live-name">{live.name}</span>
          {live.data && <WidgetBody data={live.data as WgData} size="m" rows={LIVE_ROWS} />}
          <span class="mini-hovercard-site">{liveCardLine(live, Date.now())}</span>
        </span>
      )}
    </HoverCard>
  );
}

/** "Live card…" in a tab's menu: the tab comes forward, and the Browser opens the card's dialog over its page. */
export async function editLiveCard(e: SbEntry): Promise<void> {
  await sidebarCommand(e, "activate");
  await sidebarCommand(e, "action", { action: EDIT_CARD_ACTION });
}
