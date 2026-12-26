// The line Home shows somebody who has invited a person to this workspace or project, until that person has come: their first day can be
// ready before them (ComingDialog.tsx). When it shows is in state/comingStore.ts. It looks like the other suggestions and is the last
// of them.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { invitedNames } from "../state/coming";
import { coming, inviteCame, lookComing, notComingNow, openComing } from "../state/comingStore";
import { teamPlace } from "../state/homeTeamStore";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./coming.css";

/** `quiet`: addresses are held back, because Mini is locked or the person is presenting. */
export function ComingCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = coming.value;
  useHomeTaps(place, inviteCame);
  useEffect(() => { void lookComing(); }, [place, online]);
  useHomeCard("coming", it?.scope.key, quiet);
  if (!it || quiet) return null;
  return (
    <section class="next-thing coming" data-home-card="coming" aria-labelledby="coming-title" aria-describedby="coming-because">
      <h2 class="next-thing-title" id="coming-title">You invited {invitedNames(it.who)} to {placeName(it.scope)}</h2>
      <p class="next-thing-because" id="coming-because">Keep a first task and a few words for {it.who.length === 1 ? "them" : "each of them"}, and it is on Home when they open Mini here.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openComing(it.who[0].mail, it.scope)}>Get ready for them…</Button>
        <Button size="sm" kind="ghost" onClick={() => { notComingNow(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
