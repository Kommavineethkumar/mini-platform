// The pages somebody showed in their own live walkthrough, in the order they came, so that whoever missed it can go through them
// later. Pure; what is done with them is in ../walkthroughShown.ts.
//
// Only what was shown is here: the address a teammate was sent (without its sign-in parts), the title and the words pointed at. It is
// kept in memory, on the presenter's computer, and goes to the team only from the dialog that lists it (ui/TeamGroupDialog.tsx).
import { laterKey } from "./readLater";
import { teamOffer, type Offer } from "./teamPages";
import { cleanQuote } from "./teamPassages";
import type { WalkthroughStep } from "./walkthrough";

export interface WalkShown { room: string; title: string; steps: readonly WalkthroughStep[] }
/** A page to keep, with the words shown on it. */
export type ShownOffer = Offer & { quote?: string };

/** One more page was shown. The one shown again keeps its place, and the words shown last on it. */
export function shownWith(was: WalkShown | null, room: string, title: string, step: WalkthroughStep): WalkShown {
  const steps = was?.room === room ? was.steps : [], key = laterKey(step.url), at = steps.findIndex((s) => laterKey(s.url) === key);
  if (at < 0) return { room, title, steps: [...steps, step] };
  const next = { ...step, ...(step.highlight ? {} : { highlight: steps[at].highlight }) };
  return { room, title, steps: steps.map((s, i) => (i === at ? next : s)) };
}

/** What the team can be given of it, and how many pages open only on this computer. */
export function shownOffers(shown: WalkShown): { offers: ShownOffer[]; left: number } {
  const offers = shown.steps.flatMap((s): ShownOffer[] => {
    const o = teamOffer(s), quote = cleanQuote(s.highlight ?? "").quote;
    return typeof o === "string" ? [] : [quote ? { ...o, quote } : o];
  });
  return { offers, left: shown.steps.length - offers.length };
}
