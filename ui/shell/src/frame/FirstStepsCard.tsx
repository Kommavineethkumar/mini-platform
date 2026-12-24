// A team's first steps on the Home of somebody new (docs/design/project-starters.md, "First steps"): the list with ticks of their
// own, and what each step opens. It stands under the welcome (NewHereCard.tsx) and stays after that has gone, until everything is
// done or it is put away. When it shows is in state/firstStepsStore.ts.
import { useEffect } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { doneWords } from "../state/firstSteps";
import { lookSteps, mySteps, openStep, putAway, stepsChanged, stepsRead, tellsTeam, tick, welcomeSteps } from "../state/firstStepsStore";
import { teamPlace } from "../state/homeTeamStore";
import { newHere } from "../state/newHereStore";
import { placeName, starterAppHere } from "../state/starters";
import { connection, eventTaps } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { keepHomeFocus } from "./NextThingCard";
import "./newHere.css";
import "./firstSteps.css";

/** `quiet`: what the team wrote is held back, because Mini is locked or the person is presenting. */
export function FirstStepsCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", greeted = newHere.value?.scope.key, read = stepsRead.value, it = mySteps.value;
  useEffect(() => { void lookSteps(); }, [place, online]);
  useEffect(() => { welcomeSteps(); }, [greeted, read]);
  useEffect(() => { eventTaps.add(stepsChanged); return () => { eventTaps.delete(stepsChanged); }; }, []);
  if (!it || quiet) return null;
  const { scope, list: { steps, by }, done, n } = it, all = n === steps.length;
  return (
    <section class="new-here first-steps" aria-labelledby="first-steps-title">
      <div class="first-steps-head">
        <h2 class="new-here-title" id="first-steps-title">{all ? `You have done the first steps in ${placeName(scope)}` : `First steps in ${placeName(scope)}`}</h2>
        <span class="first-steps-count" role="status">{doneWords(n, steps.length)}</span>
      </div>
      <ul class="first-steps-list" aria-labelledby="first-steps-title">
        {steps.map((s) => (
          <li key={s.id} data-done={done.includes(s.id) ? "" : undefined}>
            <Checkbox checked={done.includes(s.id)} onChange={(on) => { void tick(s.id, on); }} label={s.text} />
            {s.item && starterAppHere(s.item.app) && <Button size="sm" label={`Open ${s.item.title}`} title={s.item.title} onClick={() => { if (openStep(s, scope)) focusFrontView(); }}>Open</Button>}
          </li>
        ))}
      </ul>
      <div class="first-steps-foot">
        <p>{by.name} wrote them. {tellsTeam(scope) ? "Your team can see what you tick." : "Only you see what you tick."}</p>
        <Button size="sm" kind={all ? "primary" : "ghost"} onClick={() => { putAway(); keepHomeFocus(); }}>Put away</Button>
      </div>
    </section>
  );
}
