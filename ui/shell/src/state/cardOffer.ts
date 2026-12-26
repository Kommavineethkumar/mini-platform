// A live card Mini suggests by itself (Labs: `labs.sitecards`, off; docs/design/live-cards.md, "Cards Mini suggests"): the Browser's
// answer, read again here field by field like any card (siteCard.ts), and the words the sidebar sends it. Pure.
import { readLiveCard, type LiveCard } from "./siteCard";

/** The Browser's side: apps/browser/src/core/cardOffer.ts. */
export const OFFER_ACTION = "site:offer", OFFER_KEEP = "site:offer:keep", OFFER_CHANGE = "site:offer:change", OFFER_NO = "site:offer:no", OFFER_OFF = "site:offer:off";
/** An offer nobody answers goes after this long. */
export const OFFER_STAYS_MS = 10 * 60_000;
/** How long after the person left a tab the Browser is told: a tab passed on the way to another one is not a look that ended. */
export const LEFT_MS = 900;

/** How long the Browser gets to answer: a moment as a rule, and longer when the person lets the agent pick the parts (AGENT_MS in apps/browser/src/cardOffer.ts). */
export const OFFER_WAIT_MS = 50_000;

export interface CardOffer { card: Extract<LiveCard, { at: number }>; host: string; why: string }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim().slice(0, max) : "");

/** The Browser's answer (`{ok, offer}`), checked; null for no offer, and for one that shows nothing. */
export function readOffer(raw: unknown): CardOffer | null {
  const o = isObj(raw) ? raw.offer : null;
  if (!isObj(o)) return null;
  const card = readLiveCard({ card: { state: "live", name: o.name, at: o.at, data: o.data, copies: o.copies } }), host = text(o.host, 80), why = text(o.why, 120);
  return card?.data && host && why ? { card, host, why } : null;
}
