// What came of a meeting, for the person to look over (core/meetingOffer.ts): the first few steps and one button to Schedule's list.
// The press only opens it; Add there is the person's.
import { Button, Icon } from "@mini/kit";
import { type MeetingOffer, SCHEDULE_APP, STEPS_NAMED, meetingOffers } from "../core/meetingOffer";
import { numbersMasked } from "../core/stain-number";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";

function OfferCard({ offer, only, c }: { offer: MeetingOffer; only: boolean; c: Controller }) {
  const head = `${offer.count === 1 ? "1 next step" : `${offer.count} next steps`} from ${offer.title}`, more = offer.steps.length - STEPS_NAMED;
  // `at` tells one press from another, so a list that was closed opens again.
  const open = () => openView(c, { app: SCHEDULE_APP, view: "main", params: { ...offer.params, at: Date.now() } });
  return (
    <section class="card ag-offer" aria-label={numbersMasked(head)}>
      <div class="ag-offer-head"><Icon name="cal" size={14} /><b>{numbersMasked(head)}</b></div>
      <ul class="ag-offer-steps">
        {offer.steps.slice(0, STEPS_NAMED).map((s, i) => <li key={`${i}`}><bdi>{numbersMasked(s.text)}</bdi>{s.for && <span class="muted"> · {numbersMasked(s.for)}</span>}</li>)}
        {more > 0 && <li class="muted">{more} more</li>}
      </ul>
      <div class="ag-offer-foot">
        <Button size="sm" kind={only ? "primary" : ""} label={`Look over: ${numbersMasked(head)}`} onClick={open}>Look them over</Button>
        <span class="muted">Nothing is added until you press Add there.</span>
      </div>
    </section>
  );
}

export function MeetingOffers({ run, c }: { run: Pick<Run, "steps">; c: Controller }) {
  const offers = meetingOffers(run);
  return <>{offers.map((o) => <OfferCard key={o.event} offer={o} only={offers.length === 1} c={c} />)}</>;
}
