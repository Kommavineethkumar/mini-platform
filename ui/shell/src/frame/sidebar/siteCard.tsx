// The live card of a tab (Labs: Live cards for websites, `labs.sitecards`, off; docs/design/live-cards.md). While the pointer rests
// on a tab's row or pinned tile, the shell asks the Browser what the card of that page says, and again every few seconds for as long
// as the card is open. The Browser reads the open page and answers with plain facts (state/siteCard.ts checks them again); nothing is
// opened, woken or fetched. A tab with no live card shows its title and site, as Preview cards for tabs does.
//
// What a page says is the person's own, so there is no live card while Mini is locked, presenting or its window is shared, whatever
// Glance-safe says, and none on a private, hidden or agent's row.
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { HoverCard, Icon, PageCopyView, dismissHoverCard, WidgetBody, copyText, type HoverCardHandle, type WgData } from "@mini/kit";
import type { PageCopy } from "@mini/types/pageCopy";
import { isDesktop, liftsAtRest, occlude } from "../../state/occlusion";
import { BROWSER_APP } from "../../state/labs";
import { EDIT_CARD_ACTION, LIVE_ROWS, SITE_CARD_ACTION, mayHaveLiveCard, readLiveCard, type LiveCard } from "../../state/siteCard";
import { liveCardLine, sameLook } from "../../state/liveCardView";
import type { SbEntry } from "../../state/sidebarModel";
import { sidebarCommand, sidebarQuery } from "./commands";
import { dragCardOut, floatCard, mayFloat } from "./floatCard";
import { liveCardsShown } from "./liveCardsShown";
import { TabCardFacts, type TabCard } from "./tabCard";

/** The room a hover card has for parts of a page: beside the sidebar where the shell can be drawn over live pages, else inside it. */
const COPY_WIDE = 304, COPY_NARROW = 208, COPY_HEIGHT = 320;
/** Whether a wide card can lie over the page in front without freezing it. */
const canLieOver = (): boolean => !isDesktop() || liftsAtRest();
/** How often an open card asks again. */
export const LIVE_CARD_MS = 3000;

/** Whether this row's card asks the Browser what its page says. */
export const hasLiveCard = (e: SbEntry): boolean => liveCardsShown.value && mayHaveLiveCard(e, BROWSER_APP);

/** The parts of a card, as the page draws them: as wide as the card allows, each cut at a height that leaves room for the next. */
export function LiveCopies({ copies, width, height }: { copies: readonly PageCopy[]; width: number; height: number }) {
  const each = Math.max(60, Math.floor(height / copies.length));
  return <>{copies.map((c, i) => <PageCopyView key={i} copy={c} width={width} height={each} label={copyText(c.root)} />)}</>;
}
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
      // The same picture again keeps its place on the screen: nothing is drawn anew every few seconds for no change.
      setSeen((was) => ({ key, card: was?.key === key ? sameLook(was.card, card) : card }));
      // A page with no card is not asked again while this card is open.
      if (card) timer = window.setTimeout(() => void ask(), LIVE_CARD_MS);
    };
    void ask();
    return () => { live = false; window.clearTimeout(timer); };
  }, [open, key]);
  return seen?.key === key ? seen.card : undefined;
}

/** While it is mounted, the shell is drawn over the live pages, so a wide card is seen whole. */
function OverPages() {
  useLayoutEffect(() => occlude("site-card"), []);
  return null;
}

/** The card for an open row: the tab's title and site, and under them what its page says. `more`: lines of the tooltip it stands in for. */
export function SiteCardBody({ hc, card, e, more = [] }: { hc: HoverCardHandle; card: TabCard; e: SbEntry; more?: string[] }) {
  const live = useLiveCard(e, hc.open);
  if (!hc.open || !hc.anchor || !hc.describedBy) return null;
  const copies = live?.data ? live.copies : undefined;
  const wide = !!copies && canLieOver();
  // Expand, and a drag of the card's content, put it in a window of its own (floatCard.ts); the tab's menu has the same.
  const out = live?.data && mayFloat(e) ? live : null;
  const fits = !live ? "" : !live.data ? "say" : copies ? copies.map((c) => `${c.w}x${c.h}`).join() : `${live.data.kind}${live.data.kind === "list" ? live.data.items.length : ""}`;
  return (
    <HoverCard anchor={hc.anchor} id={hc.describedBy} fits={fits} wide={wide} beside={!wide} live={!!copies || !!out}>
      {wide && <OverPages />}
      {copies
        // A press on the site opens its tab, as a press on the row does.
        ? <button type="button" class="sb-live-open" tabIndex={-1} title="Open this page" onClick={() => { dismissHoverCard(); void sidebarCommand(e, "activate"); }}><TabCardFacts card={{ ...card, thumbnail: null }} /></button>
        : <TabCardFacts card={live === null ? card : { ...card, thumbnail: null }} />}
      {more.map((l) => <span key={l} class="mini-hovercard-site">{l}</span>)}
      {live && (
        <span class="sb-live-card" data-kept={live.data && live.kept ? "" : undefined}>
          <span class="sb-live-head">
            <span class="sb-live-name">{live.name}</span>
            {out && <button type="button" class="ib sb-live-out" tabIndex={-1} aria-label="Expand into its own window" title="Expand into its own window" onClick={() => { dismissHoverCard(); void floatCard(e, out); }}><Icon name="pip" size={13} /></button>}
          </span>
          <span class="sb-live-body" data-out={out ? "" : undefined} onPointerDown={out ? (d) => dragCardOut(e, out, d as unknown as PointerEvent, dismissHoverCard) : undefined}>
            {copies ? <LiveCopies copies={copies} width={wide ? COPY_WIDE : COPY_NARROW} height={COPY_HEIGHT} /> : live.data && <WidgetBody data={live.data as WgData} size="m" rows={LIVE_ROWS} />}
          </span>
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
