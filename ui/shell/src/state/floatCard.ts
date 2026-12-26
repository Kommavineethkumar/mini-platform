// A live card in a window of its own (Labs: Live cards for websites, `labs.sitecards`; docs/design/live-cards.md, "A card of its own"):
// what the two windows say to each other, and how large the window is. The main window's shell reads the page, as for a hover card
// (frame/sidebar/floatCard.ts); the card's window (pages/livecard, `?livecard=1`) only draws what it is told and says what was pressed.
//
// They talk over a BroadcastChannel, which only Mini's own windows on this computer can open: an app's frame has another origin. The
// card's window does the asking, because it is the one on screen: a main window behind other windows has its timers slowed, but an
// ask still reaches it. What it is told was written by a web page, so it is checked here again (`readLiveCard`).
import { copyScale } from "@mini/kit";
import { readLiveCard, type LiveCard } from "./siteCard";

export const FLOAT_CHANNEL = "mini.livecard";
/** How often the card's window asks, and how long without an answer before it goes away by itself (Mini closed, or its shell started again). */
export const FLOAT_ASK_MS = 3_000;
export const FLOAT_GONE_MS = 25_000;

export type FloatAsk = { t: "ask" } | { t: "open" } | { t: "close" };
/** `hide`: Mini is locked, presenting or shared, so the card says nothing for now. `bye`: nothing is shown in a window any more. */
export type FloatTold = { t: "card"; site: string; raw: unknown } | { t: "hide" } | { t: "bye" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readFloatAsk = (v: unknown): FloatAsk["t"] | null => (isObj(v) && (v.t === "ask" || v.t === "open" || v.t === "close") ? v.t : null);
export function readFloatTold(v: unknown): { t: "card"; site: string; card: LiveCard } | { t: "hide" } | { t: "bye" } | null {
  if (!isObj(v)) return null;
  if (v.t === "hide" || v.t === "bye") return { t: v.t };
  if (v.t !== "card") return null;
  const card = readLiveCard(v.raw);
  return card ? { t: "card", site: typeof v.site === "string" ? v.site.slice(0, 120) : "", card } : null;
}

/** The gap between two parts, and the room round plain facts. */
export const FLOAT_GAP = 8;
/** How far a small part may be scaled up to fill its window. */
export const FLOAT_MOST = 2;
/** The size a card's window opens at: as large as its parts are on the page, within reason; the person makes it any size after. */
export function floatSize(card: LiveCard): { w: number; h: number } {
  if (card.data && card.copies?.length) {
    const w = Math.min(480, Math.max(200, ...card.copies.map((c) => c.w)));
    const h = card.copies.reduce((sum, c) => sum + c.h * copyScale(c.w, w, FLOAT_MOST), FLOAT_GAP * (card.copies.length - 1));
    return { w: Math.round(w), h: Math.round(Math.min(560, Math.max(64, h))) };
  }
  const rows = !card.data ? 28 : card.data.kind === "list" ? card.data.items.length * 40 : 72;
  return { w: 260, h: 56 + rows };
}

type Global = Window & { __MINI__?: { desktop?: boolean; liveCard?: boolean; environment?: { kind?: string } }; ipc?: unknown };
/** Whether this window can open one: Mini's desktop when it knows how and shows this computer's own Mini, or a plain browser (a small window there). */
export function floatSupported(): boolean {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return false;
  const m = (window as Global).__MINI__;
  return !m?.desktop || (m.liveCard === true && m.environment?.kind !== "remote");
}
