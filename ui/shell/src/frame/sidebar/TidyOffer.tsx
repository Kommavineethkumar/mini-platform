// The quiet Tidy offer, above the loose tabs (state/tidyOffer.ts): "12 tabs untouched for 3 days", with "Tidy" and "Not now".
// Tidy opens the same review card as the Tidy button, for those tabs only, and nothing moves until "Group all". Both buttons
// keep the line away for a week. It stays away while the card is open, while a Kin "Stack them" line shows (one offer at a time),
// when there is nothing to propose, and when the person turned it off or asked for more tabs first (Settings › Tabs). It is drawn only where the card is (the Day thread's tray and the Stacks layout).
import { Icon } from "@mini/kit";
import "./tidy.css";
import { now } from "../../state/sidebar";
import type { Pile, SbEntry } from "../../state/sidebarModel";
import { snoozeTidyOffer, tidyOfferFor, tidyOfferHidden, tidyOfferMin, TIDY_UNTOUCHED_DAYS } from "../../state/tidyOffer";
import { shownLooseThreads } from "./kinLoose";
import { openTidy, tidyReview } from "./tidyApply";

/** The last answer: the line and the bar under it ask for the same tabs in one drawing, and each answer tries out a whole proposal. */
let last: { loose: readonly SbEntry[]; t: number; min: number; tabs: SbEntry[] | null } | undefined;

/** The untouched tabs the line speaks of, or null when the line is not shown. The loose tabs bar reads this too: while the line is up
 *  it holds the one Tidy button, so the bar gives its own up (one next step, not two). */
export function tidyOfferTabs(loose: readonly SbEntry[]) {
  const t = now.value;
  if (tidyReview.value || tidyOfferHidden(t) || shownLooseThreads(loose).length) return null;
  const min = tidyOfferMin.value;
  if (!last || last.loose !== loose || last.t !== t || last.min !== min) last = { loose, t, min, tabs: tidyOfferFor(loose, t, min) };
  return last.tabs;
}

export function TidyOffer({ loose, piles }: { loose: readonly SbEntry[]; piles: readonly Pile[] }) {
  const tabs = tidyOfferTabs(loose);
  if (!tabs) return null;
  const words = `${tabs.length} tabs untouched for ${TIDY_UNTOUCHED_DAYS} days`;
  const tidy = () => {
    snoozeTidyOffer(now.peek());
    openTidy(tabs, piles);
  };
  const notNow = (ev: Event) => {
    // The line goes, so the keyboard moves to the Tidy button of the bar below it.
    const box = (ev.currentTarget as HTMLElement).closest(".tidy-offer")?.parentElement ?? null;
    snoozeTidyOffer(now.peek());
    requestAnimationFrame(() => box?.querySelector<HTMLElement>(".sb-loose .sb-tidy")?.focus());
  };
  return (
    <ul class="tidy-offer" aria-label="Tidy untouched tabs">
      <li>
        <Icon name="wand" size={12} />
        <span class="words" title={words}>{words}</span>
        <button type="button" class="tidy-offer-go" aria-label="Tidy: review groups for the untouched tabs" onClick={tidy}>Tidy</button>
        <button type="button" class="tidy-offer-not" aria-label="Not now, ask again in a week" onClick={notNow}>Not now</button>
      </li>
    </ul>
  );
}
