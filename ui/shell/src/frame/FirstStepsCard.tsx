// A team's first steps on the Home of somebody new (docs/design/project-starters.md, "First steps"): the list with ticks of their
// own, and what each step opens. It stands under the welcome (NewHereCard.tsx) and stays after that has gone, until everything is
// done or it is put away. When it shows is in state/firstStepsStore.ts.
import { useEffect } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { doneWords } from "../state/firstSteps";
import { lookSteps, mySteps, openStep, putAway, stepsChanged, stepsRead, tellsTeam, tick, welcomeSteps } from "../state/firstStepsStore";
import { missedTitle } from "../state/stepsMissing";
import { addToSteps, missedHere, openMissing, putMissingAway } from "../state/stepsMissingStore";
import { teamPlace } from "../state/homeTeamStore";
import { newHere } from "../state/newHereStore";
import { placeName, starterAppHere } from "../state/starters";
import { connection } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./newHere.css";
import "./nextThing.css";
import "./firstSteps.css";

/** `quiet`: what the team wrote is held back, because Mini is locked or the person is presenting. */
export function FirstStepsCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", greeted = newHere.value?.scope.key, read = stepsRead.value, it = mySteps.value;
  useHomeTaps(place, stepsChanged);
  useEffect(() => { void lookSteps(); }, [place, online]);
  useEffect(() => { welcomeSteps(); }, [greeted, read]);
  useHomeCard("steps", it?.scope.key, quiet);
  if (quiet) return null;
  if (!it) return <Missed />;
  const { scope, list: { steps, by }, done, n } = it, all = n === steps.length, tells = tellsTeam(scope) && by.id !== scope.self?.id;
  return (
    <section class="new-here first-steps" data-home-card="steps" aria-labelledby="first-steps-title">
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
        <div class="first-steps-acts">
          {tells && <Button size="sm" kind="ghost" onClick={openMissing}>Something missing?</Button>}
          <Button size="sm" kind={all ? "primary" : "ghost"} onClick={() => { putAway(); keepHomeFocus(); }}>Put away</Button>
        </div>
      </div>
    </section>
  );
}

/** On the Home of whoever wrote the list: somebody new had to look for something it does not say. The next one need not. */
function Missed() {
  const it = missedHere.value;
  useHomeCard("missed", it?.all[0]?.id);
  if (!it) return null;
  const { scope, all } = it, m = all[0];
  return (
    <section class="next-thing steps-missed" data-home-card="missed" aria-labelledby="steps-missed-title" aria-describedby="steps-missed-because">
      <h2 class="next-thing-title" id="steps-missed-title">{missedTitle(all)}</h2>
      <p class="next-thing-because" id="steps-missed-because">“{m.text}”{all.length > 1 && `, and ${all.length - 1} more`}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => addToSteps(scope, m.id)}>Add it to the steps…</Button>
        <Button size="sm" kind="ghost" label={`Put “${m.text}” away`} onClick={() => { void putMissingAway(scope, m); keepHomeFocus(); }}>Put it away</Button>
      </div>
    </section>
  );
}
