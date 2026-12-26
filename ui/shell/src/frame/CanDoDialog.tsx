// "What your team can do here": the everyday jobs a team has in Mini, each one press from the thing that does it. The lines and when
// they show are in state/canDoStore.ts.
import { useEffect } from "preact/hooks";
import { Button, Dialog, ListRow } from "@mini/kit";
import { canDoHere, closeCanDo, openTeamLabs, teamJobs } from "../state/canDoStore";
import { placeName } from "../state/starters";
import "./teamSheet.css";
import "./canDo.css";

export function CanDoDialog() {
  const scope = canDoHere.value, groups = teamJobs.value, gone = !scope || !groups.length;
  useEffect(() => { if (gone) closeCanDo(); }, [gone]);
  if (gone) return null;
  const go = (then: () => void) => () => { closeCanDo(); then(); };
  return (
    <Dialog class="can-do" title={`What your team can do in ${placeName(scope)}`} width={480} onClose={closeCanDo}
      footer={<><Button class="flush" kind="ghost" onClick={go(openTeamLabs)}>Try new things for teams…</Button><Button onClick={closeCanDo}>Close</Button></>}>
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 class="can-do-head">{g.title}</h3>
          <ul class="team-list">{g.jobs.map((j) => <li key={j.id}><ListRow size="lg" wrap icon={j.icon} title={j.title} sub={j.sub} onClick={go(j.open)} /></li>)}</ul>
        </section>
      ))}
    </Dialog>
  );
}
