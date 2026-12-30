// The card a tab row opens when the pointer rests on it (Labs: Preview cards for tabs, `labs.tabcards`; kit/src/hovercard.tsx).
// What it shows comes from the row's entry alone: the title, the site and the picture the Browser already published. Nothing
// is fetched, and a row the shell hides from other eyes (private, redacted, or the audience is not just you) has no card.
import { HoverCard, type HoverCardHandle } from "@mini/kit";
import { engineLine } from "../../state/rowFacts";
import { domainOf, type SbEntry } from "../../state/sidebarModel";

export const CARD_TITLE_MAX = 200;
/** The most a card's picture may weigh as text: the Browser's own cap on a published thumbnail is 64 KB, this is a second guard. */
export const CARD_THUMB_MAX = 100_000;

export interface TabCard {
  title: string;
  site: string;
  /** "Opened in Chromium", when the tab is not in the usual engine; else "". The card stands in for the row's tooltip, which says it. */
  engine: string;
  thumbnail: string | null;
}

export interface CardContext {
  audience: string;
  /** A drag or a keyboard lift is under way. */
  dragging: boolean;
  /** Rows are being picked for a stack. */
  picking: boolean;
}

const IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** What a row's card says, or null when it has none (not a tab, hidden from other audiences, or the shell is busy with the row). */
export function tabCardOf(e: SbEntry, ctx: CardContext): TabCard | null {
  if (e.kind !== "tab" || e.redacted || e.private) return null;
  if (ctx.audience !== "you" || ctx.dragging || ctx.picking) return null;
  const site = domainOf(e.url);
  const title = (e.title ?? "").trim().slice(0, CARD_TITLE_MAX) || site;
  if (!title) return null;
  const t = e.thumbnail;
  const thumbnail = t && t.length <= CARD_THUMB_MAX && IMAGE.test(t) ? t : null;
  return { title, site: site === title ? "" : site, engine: engineLine(e), thumbnail };
}

/** What the card says of the tab itself. The picture is a plain `<img>` of a data URL the Browser made, never HTML. */
export function TabCardFacts({ card }: { card: TabCard }) {
  return (
    <>
      {card.thumbnail && <img class="mini-hovercard-thumb" src={card.thumbnail} alt="" decoding="async" draggable={false} />}
      <span class="mini-hovercard-title">{card.title}</span>
      {card.site && <span class="mini-hovercard-site">{card.site}</span>}
      {card.engine && <span class="mini-hovercard-site">{card.engine}</span>}
    </>
  );
}

/** The card for an open row. */
export function TabCardBody({ hc, card }: { hc: HoverCardHandle; card: TabCard }) {
  if (!hc.open || !hc.anchor || !hc.describedBy) return null;
  return <HoverCard anchor={hc.anchor} id={hc.describedBy} beside><TabCardFacts card={card} /></HoverCard>;
}
