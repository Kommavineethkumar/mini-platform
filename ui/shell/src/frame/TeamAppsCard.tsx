// The line Home shows when the team works in an app here that is not on this computer: which, what cannot be opened without it, and one
// press to add it. What counts is in state/teamApps.ts. It looks like the other suggestions and waits behind the team's news; the
// welcome for somebody new has a button of its own for it.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { addWords, appsWords, whyWords } from "../state/teamApps";
import { addTeamApps, addingApps, appsOffered, lookTeamApps, notThese, usedKey } from "../state/teamAppsStore";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./teamApps.css";

/** `quiet`: titles are held back, because Mini is locked or the person is presenting. */
export function TeamAppsCard({ quiet }: { quiet: boolean }) {
  const key = usedKey.value, some = appsOffered.value, busy = addingApps.value;
  useEffect(() => { lookTeamApps(); }, [key]);
  useHomeCard("apps", some.length > 0 && "some", quiet);
  if (!some.length || quiet) return null;
  return (
    <section class="next-thing team-apps" data-home-card="apps" aria-labelledby="team-apps-title" aria-describedby="team-apps-because">
      <h2 class="next-thing-title" id="team-apps-title">Your team works in {appsWords(some)} here</h2>
      <p class="next-thing-because" id="team-apps-because">{whyWords(some)}</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" disabled={busy} busy={busy} onClick={() => { void addTeamApps(some).then(keepHomeFocus); }}>{busy ? "Adding…" : addWords(some)}</Button>
        <Button size="sm" kind="ghost" disabled={busy} label={`Not now: ${appsWords(some)}`} onClick={() => { notThese(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
