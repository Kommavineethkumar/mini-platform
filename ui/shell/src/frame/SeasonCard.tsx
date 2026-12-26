// Seasons (labs.seasons) on the start page: the first empty pane offers the schedule's season with the reason, what it
// brings and two answers (Change, Not now), unless another suggestion comes first (state/nextThingStore.ts `suggesting`);
// otherwise it says in one quiet line which season is on and why, unless the day's list has it (labs.deskhour).
// Nothing changes until a press.
import { Button } from "@mini/kit";
import { deskHourOn } from "../state/deskHourStore";
import { labSeasons } from "../state/labs";
import { offerWords } from "../state/seasons";
import { shownSeasonOffer } from "../state/nextThingStore";
import { WORDS, activeSeason, brings, notNowSeason, seasonWhyNow, seasonsClock, turnOnSeason } from "../state/seasonsStore";
import { useHomeCard } from "./homeMoves";
import "./seasons.css";

export function SeasonCard() {
  const offer = labSeasons.value ? shownSeasonOffer.value : null;
  useHomeCard("season", offer?.season.id);
  if (!labSeasons.value) return null;
  if (offer) {
    const w = offerWords(offer, seasonsClock.value, WORDS);
    return (
      <section class="season-card" data-home-card="season" aria-labelledby="season-card-title" aria-describedby="season-card-why" data-season-offer={offer.season.id}>
        <h2 class="season-card-title" id="season-card-title">{w.title}</h2>
        <p class="season-card-why" id="season-card-why">{w.because}</p>
        <ul class="season-card-brings">{brings(offer.season).map((b) => <li key={b}>{b}</li>)}</ul>
        <div class="season-card-acts">
          <Button size="sm" kind="primary" onClick={() => void turnOnSeason(offer.season.id, "schedule")}>Change to {offer.season.name}</Button>
          <Button size="sm" kind="ghost" onClick={() => notNowSeason(offer)}>Not now</Button>
        </div>
      </section>
    );
  }
  const season = activeSeason.value;
  if (!season || deskHourOn.value) return null;
  const why = seasonWhyNow.value;
  return <p class="season-line" data-season={season.id}><b>{why.title}.</b> {why.because}</p>;
}
