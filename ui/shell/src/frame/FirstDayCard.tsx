// The line Home shows a team when someone has joined their workspace or project: who, and the way to give them a first task and a hello
// (FirstDayDialog.tsx). When it shows is in state/firstDayStore.ts. It has the look and the place of the other suggestions, which
// wait behind it, and it waits itself while this person is being welcomed (firstDay.css).
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { names } from "../state/firstDay";
import { whatWords } from "../state/coming";
import { noStepsYet, openSteps } from "../state/firstStepsStore";
import { lookAbout, notSaidYet, openTeam } from "../state/aboutStore";
import { crewCame, helpedElsewhere, joined, lookWhoJoined, openHelp, settled } from "../state/firstDayStore";
import { teamPlace } from "../state/homeTeamStore";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./firstDay.css";

/** `quiet`: names are held back, because Mini is locked or the person is presenting. */
export function FirstDayCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = joined.value;
  useHomeTaps(place, helpedElsewhere, crewCame);
  useEffect(() => { void lookWhoJoined(); }, [place, online]);
  const up = !!it;
  useEffect(() => { if (up) void lookAbout(); }, [up, place, online]);
  useHomeCard("joined", it?.scope.key, quiet);
  if (!it || quiet) return null;
  const { scope, who, free } = it, one = who.length === 1, had = it.ahead.find((h) => h.to === who[0].userId);
  return (
    <section class="next-thing first-day" data-home-card="joined" aria-labelledby="first-day-title" aria-describedby="first-day-because">
      <h2 class="next-thing-title" id="first-day-title">{names(who)} joined {placeName(scope)}</h2>
      <p class="next-thing-because" id="first-day-because">{had ? `What you had ready is on their Home: ${whatWords(had)}. A time to say hello is still missing.` : free ? `${free === 1 ? "1 task on the board has" : `${free} tasks on the board have`} nobody on ${free === 1 ? "it" : "them"}. Give ${one ? "them" : "each of them"} a first one, and a time to say hello.` : "Set a time to say hello, or leave a few words for them."}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openHelp(who[0].userId, scope)}>{had ? `Say hello to ${who[0].name}…` : `Get ${who[0].name} started…`}</Button>
        {noStepsYet.value && <Button size="sm" onClick={() => openSteps(scope)}>Write first steps…</Button>}
        {!noStepsYet.value && notSaidYet.value && <Button size="sm" onClick={() => openTeam({ write: true })}>Introduce yourself…</Button>}
        <Button size="sm" kind="ghost" onClick={() => { settled(scope, who.map((m) => m.userId)); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
