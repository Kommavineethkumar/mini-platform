// One quiet line on Today when a week is nearly over, or has just ended without a review.
import { OfferLine } from "@mini/kit";
import { mini } from "@mini/sdk";
import { homeWeek } from "@mini/types/region";
import { useState } from "preact/hooks";
import { explain, type Row } from "../core";
import { headline, rangeWords, reviewOf, weekFacts, weekToOffer } from "./reviewModel";
import type { Reviews } from "./useReviews";
import { dayOf } from "../todayGlanceModel";

export function ReviewOffer({ hours, held, now, workspace, onOpen, setError }: { hours: Row[]; held: Reviews; now: Date; workspace: string | undefined; onOpen: (from: string) => void; setError: (words: string) => void }) {
  const [gone, setGone] = useState(""), { first, off } = homeWeek(), today = dayOf(now);
  const from = held.loaded ? weekToOffer({ hours, reviews: held.reviews, declined: held.declined, now, firstDay: first, off }) : null;
  if (!from || gone === from) return null;
  const facts = weekFacts(hours, from), begun = reviewOf(held.reviews, from), over = facts.to < today;
  const decline = () => {
    setGone(from);
    mini.call("capital.review.save.v1", { from, declined: true, expectedWorkspace: workspace }).then(() => held.read(), e => { setGone(""); setError(explain(e)); });
  };
  return <div class="rv-offer"><OfferLine icon="cal" action={begun ? "Continue" : "Review the week"} notNow="Not for this week" onAct={() => onOpen(from)} onNotNow={decline}>
    {begun ? `Your review of ${rangeWords(from, today)} is not finished.` : `${over ? "Last week" : "This week"}: ${headline(facts, true)}.`}
  </OfferLine></div>;
}
