// The one line Home shows in a team's workspace or project where nobody has made anything yet: start it with a set of first items.
// The rules for when are in state/starters.ts, the dialog it opens is StarterDialog.tsx. It has the look and the place of the other
// suggestions, so the page shows one of them at most.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { teamPlace } from "../state/homeTeamStore";
import { lookForOffer, openStarters, placeName, settle, starterOffer, startedElsewhere } from "../state/starters";
import { connection } from "../state/store";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";

export function StarterCard() {
  const place = teamPlace(), online = connection.value === "online", scope = starterOffer.value;
  useHomeTaps(place, startedElsewhere);
  useEffect(() => { void lookForOffer(); }, [place, online]);
  useHomeCard("starter", scope?.key);
  if (!scope) return null;
  return (
    <section class="next-thing starter-offer" data-home-card="starter" aria-labelledby="starter-title" aria-describedby="starter-because">
      <h2 class="next-thing-title" id="starter-title">Nothing is in {placeName(scope)} yet</h2>
      <p class="next-thing-because" id="starter-because">Start with a set of first tasks, notes, meetings and a canvas. You see all of it before anything is added.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openStarters(scope)}>Choose a set…</Button>
        <Button size="sm" kind="ghost" onClick={() => { settle(place); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
