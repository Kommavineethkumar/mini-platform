// A page with several prices: only the person knows which one they mean. What the form offers them to choose from, by the reader's own
// choices (shop/core/read.ts), and the amount in a sentence that is there to be typed over. Pure; ui/WatchPrice.tsx draws it.
import type { Choice, ShopReading } from "../../shop/core/read";

export const CHOICES_SHOWN = 6;
/** The prices to choose from, or nothing when one more look could settle it. */
export const choicesOf = (r: ShopReading): Choice[] => (r.price ? [] : r.choices.slice(0, CHOICES_SHOWN));
export const chooseWords = (r: ShopReading): string => (r.why === "sizes" ? "The price depends on which one you want. Choose it:" : "There is more than one price here. Choose yours:");

/** What a price to choose is of: its size, or the page's own words beside it. Those are the page's: draw them as text. */
export function choiceOf(c: Choice): string {
  if (c.size) return c.size;
  const beside = (c.quote ?? "").replace(/(?:\p{Sc}|\bRs\.?)\s?\d[\d.,]*|\d[\d.,]*\s?\p{Sc}/u, " ").replace(/\s+/g, " ").replace(/^[\s:,–—-]+|[\s:,–—-]+$/g, "");
  return beside.length > 1 ? beside : "";
}

/** Where the amount of "When it costs ₹1,150 or less" begins and ends. */
export function amountIn(ask: string): [number, number] | null {
  const m = /^When it costs \D*?(\d[\d.,]*)/.exec(ask);
  return m?.[1] ? [m[0].length - m[1].length, m[0].length] : null;
}
