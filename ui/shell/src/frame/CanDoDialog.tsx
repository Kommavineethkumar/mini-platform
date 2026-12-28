// "What your team can do here": the everyday jobs a team has in Mini, each one press from the thing that does it. The lines and when
// they show are in state/canDoStore.ts. Somebody who may only look reads why, and can ask for more, above a list of what is theirs to do.
import { useEffect } from "preact/hooks";
import { Button, Dialog, ListRow } from "@mini/kit";
import { canDoHere, closeCanDo, looksOnly, openTeamLabs, teamJobs } from "../state/canDoStore";
import { placeName } from "../state/starters";
import { whyLookHere } from "../state/whoCanSeeStore";
import { LookOnly } from "./LookOnly";
import "./teamSheet.css";
import "./canDo.css";

export function CanDoDialog() {
  const scope = canDoHere.value, groups = teamJobs.value, gone = !scope || !groups.length;
  useEffect(() => { if (gone) closeCanDo(); }, [gone]);
  if (gone) return null;
  const look = looksOnly(scope);
  const go = (then: () => void) => () => { closeCanDo(); then(); };
  return (
    <Dialog class="can-do" title={`What ${look ? "you" : "your team"} can do in ${placeName(scope)}`} width={480} onClose={closeCanDo}
      footer={<>{!look && <Button class="flush" kind="ghost" onClick={go(openTeamLabs)}>Try new things for teams…</Button>}<Button onClick={closeCanDo}>Close</Button></>}>
      {/* The question has its own dialog, which takes the place of this one. */}
      {look && <LookOnly scope={scope} class="in-welcome" onAsk={closeCanDo}>{whyLookHere(scope)}</LookOnly>}
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 class="can-do-head">{g.title}</h3>
          <ul class="team-list">{g.jobs.map((j) => <li key={j.id}><ListRow size="lg" wrap icon={j.icon} title={j.title} sub={j.sub} onClick={go(j.open)} /></li>)}</ul>
        </section>
      ))}
    </Dialog>
  );
}
