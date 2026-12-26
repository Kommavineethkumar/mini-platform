// The line Home shows whoever got a teammate started, a week later or once all first steps are done: what became of it, and the way to choose what comes next
// (FirstDayDialog.tsx). When it shows is in state/weekInStore.ts. It looks like the other suggestions and waits behind them.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { openHelp } from "../state/firstDayStore";
import { teamPlace } from "../state/homeTeamStore";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { gotWeek, lookWeek, weekCame, weekIn } from "../state/weekInStore";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./weekIn.css";

/** `quiet`: names are held back, because Mini is locked or the person is presenting. */
export function WeekInCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = weekIn.value;
  useHomeTaps(place, weekCame);
  useEffect(() => { void lookWeek(); }, [place, online]);
  useHomeCard("weekin", it?.to.userId, quiet);
  if (!it || quiet) return null;
  return (
    <section class="next-thing week-in" data-home-card="weekin" aria-labelledby="week-in-title" aria-describedby="week-in-because">
      <h2 class="next-thing-title" id="week-in-title">{it.early ? `${it.to.name} has done the first steps in ${placeName(it.scope)}` : `You got ${it.to.name} started in ${placeName(it.scope)} a week ago`}</h2>
      <p class="next-thing-because" id="week-in-because">{[...it.facts, "A good moment to ask how it is going."].join(" ")}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openHelp(it.to.userId, it.scope, true)}>Choose what comes next…</Button>
        <Button size="sm" kind="ghost" label={`Got it: ${it.early ? "the first steps of" : "a week with"} ${it.to.name}`} onClick={() => { gotWeek(); keepHomeFocus(); }}>Got it</Button>
      </div>
    </section>
  );
}
