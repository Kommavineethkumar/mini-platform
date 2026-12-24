// A ready-made recipe the Agent found for what the person asked (core/recipeOffer.ts): what it does, when it would run and what is
// filled in, with a button that opens it in Recipes. The press only opens it; Save or Run there is the person's.
import { Button, Icon } from "@mini/kit";
import { RECIPES_APP, type RecipeOffer, type WeekOffer, recipeOffers, weekOffer } from "../core/recipeOffer";
import { numbersMasked } from "../core/stain-number";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";

function OfferCard({ offer, only, c }: { offer: RecipeOffer; /** No other offer beside it. */ only: boolean; c: Controller }) {
  const rows = [
    ...(offer.when ? [{ label: "Starts", value: offer.when }] : []),
    ...offer.filled,
    ...(offer.toFill.length ? [{ label: "You fill in", value: offer.toFill.join(", ") }] : []),
  ];
  return (
    <section class="card ag-offer" aria-label={`Ready-made recipe: ${offer.title}`}>
      <div class="ag-offer-head"><Icon name="wand" size={14} /><b>{numbersMasked(offer.title)}</b></div>
      {offer.does && <div class="muted">{numbersMasked(offer.does)}</div>}
      {rows.length > 0 && <dl class="ag-offer-rows">{rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{numbersMasked(r.value)}</dd></div>)}</dl>}
      <div class="ag-offer-foot">
        <Button size="sm" kind={only ? "primary" : ""} label={`Open in Recipes: ${offer.title}`} onClick={() => openView(c, { app: RECIPES_APP, view: "main", params: offer.params })}>Open in Recipes</Button>
        <span class="muted">{offer.when ? "It starts once you press Save there." : "It runs once you press Run there."}</span>
      </div>
    </section>
  );
}

function WeekCard({ offer, only, c }: { offer: WeekOffer; only: boolean; c: Controller }) {
  return (
    <section class="card ag-offer" aria-label={offer.title}>
      <div class="ag-offer-head"><Icon name="cal" size={14} /><b>{offer.title}</b></div>
      <div class="muted">Choose a few things Mini does by itself, from what is in your apps.</div>
      {offer.examples.length > 0 && <dl class="ag-offer-rows"><div><dt>Such as</dt><dd>{offer.examples.join(", ")}</dd></div></dl>}
      <div class="ag-offer-foot">
        <Button size="sm" kind={only ? "primary" : ""} label={`Open in Recipes: ${offer.title}`} onClick={() => openView(c, { app: RECIPES_APP, view: "main", params: offer.params })}>Open in Recipes</Button>
        <span class="muted">Nothing runs until you press Turn on there.</span>
      </div>
    </section>
  );
}

export function RecipeOffers({ run, c }: { run: Pick<Run, "steps">; c: Controller }) {
  const offers = recipeOffers(run), week = weekOffer(run);
  return <>{week && <WeekCard offer={week} only={!offers.length} c={c} />}{offers.map((o) => <OfferCard key={o.recipeId} offer={o} only={offers.length === 1 && !week} c={c} />)}</>;
}
