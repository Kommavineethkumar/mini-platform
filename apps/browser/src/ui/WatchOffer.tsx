// The line that offers to watch the page in front (../watchOffer.ts). It says what Mini would do and why it asks, and has one yes, one no
// for this page and one no for all of them.
import { Button, OfferLine } from "@mini/kit";
import { WATCH_LOCAL, WATCH_WORDS } from "../core/watchOffer";
import { refuseWatchOffer, stopWatchOffers, takeWatchOffer } from "../watchOffer";
import { watchOffer } from "../watchOfferNow";

export function WatchOffer() {
  const offer = watchOffer.value;
  if (!offer) return null;
  const words = WATCH_WORDS[offer.why];
  return (
    <OfferLine icon="eye" action="Watch this page…" onAct={takeWatchOffer} notNow="Not for this page" onNotNow={refuseWatchOffer}
      more={<Button size="sm" kind="ghost" title="Mini won't offer this on any page" onClick={() => void stopWatchOffers()}>Stop offering</Button>}>
      <span title={`${words.why} ${WATCH_LOCAL}`}>{words.ask}</span>
    </OfferLine>
  );
}
