// The line Home shows whoever looks after a workspace or project when somebody left it and open work is still with them: how much, and
// the way to give it to a teammate (HandWorkDialog.tsx). When it shows is in state/handWorkStore.ts. It looks like the other
// suggestions and waits behind what is about people who are here (handWork.css).
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { leftTitle } from "../state/handWork";
import { leaveIt, lookLeft, openHand, workLeft } from "../state/handWorkStore";
import { teamPlace } from "../state/homeTeamStore";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./handWork.css";

/** `quiet`: names are held back, because Mini is locked or the person is presenting. */
export function WorkLeftCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = workLeft.value;
  useEffect(() => { void lookLeft(); }, [place, online]);
  useHomeCard("left", it?.scope.key, quiet);
  if (!it || quiet) return null;
  const first = it.who[0];
  return (
    <section class="next-thing work-left" data-home-card="left" aria-labelledby="work-left-title" aria-describedby="work-left-because">
      <h2 class="next-thing-title" id="work-left-title">{leftTitle(it.who, placeName(it.scope))}</h2>
      <p class="next-thing-because" id="work-left-because">Nobody does it until a teammate takes it on. You choose who, and what goes.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openHand(it.scope, first.id)}>Give it to a teammate…</Button>
        <Button size="sm" kind="ghost" onClick={() => { leaveIt(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
