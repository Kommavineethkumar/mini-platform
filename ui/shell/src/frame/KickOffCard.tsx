// On Home, in a project: that a teammate has kicked it off, with what it is for, by when, and when everybody first meets; until "Got it".
// Or, for those who look after a new project that others are in, that nothing says what it is for. When either shows is
// state/kickOffStore.ts.
import { useEffect } from "preact/hooks";
import { Button, Icon, ago, markWords } from "@mini/kit";
import { teamPlace } from "../state/homeTeamStore";
import { gotKick, kickCame, kicked, lookKick, mayStart, notKick, openKick } from "../state/kickOffStore";
import { whenMeet } from "../state/newHereStore";
import { openShared } from "../state/sharedItems";
import { STARTER_APPS } from "../state/starterApps";
import { dayFromKey } from "../state/starterSets";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { focusFrontView } from "./focusReturn";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./kickOff.css";

const day = (key: string): string => dayFromKey(key)?.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long" }) ?? key;

/** When something was, in the middle of a sentence. */
export const since = (at: number): string => { const t = ago(at); return /^\p{Lu}\p{Ll}+ now$|^Yesterday$/u.test(t) ? t.toLowerCase() : t; };

/** `quiet`: words and titles are held back, because Mini is locked or the person is presenting. */
export function KickOffCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = kicked.value;
  useHomeTaps(place, kickCame);
  useEffect(() => { void lookKick(); }, [place, online]);
  useHomeCard("kicked", it?.scope.key, quiet);
  if (!it || quiet) return null;
  const { kick, scope } = it, name = placeName(scope), meets = it.meets && it.meets.end > Date.now() ? it.meets : null;
  return (
    <section class="kicked-off" data-home-card="kicked" aria-labelledby="kicked-title">
      <div class="kicked-top">
        <span class="kicked-mark"><Icon name="flag" size={18} /></span>
        <div class="kicked-head"><h2 id="kicked-title">{name} has started</h2><p>{kick.by.name} kicked it off {since(kick.at)}.</p></div>
      </div>
      {kick.aim && <p class="kicked-aim">{markWords(kick.aim, wordsIn(scope), openWord)}</p>}
      {(kick.due || meets) && <dl class="kicked-when">
        {meets && <div><dt>First meeting</dt><dd>{whenMeet(meets.start, Date.now())}</dd></div>}
        {kick.due && <div><dt>Done by</dt><dd>{day(kick.due)}</dd></div>}
      </dl>}
      <div class="kicked-acts">
        {meets && <Button size="sm" onClick={() => { if (openShared(STARTER_APPS.event.id, meets.id) !== null) focusFrontView(); }}>Open the meeting</Button>}
        <Button size="sm" kind="ghost" label={`Got it: ${name} has started`} onClick={() => { gotKick(); keepHomeFocus(); }}>Got it</Button>
      </div>
    </section>
  );
}

/** Mini's guess, so it looks like the other suggestions and waits its turn. */
export function KickReadyCard({ quiet }: { quiet: boolean }) {
  const it = mayStart.value;
  useHomeCard("kick", it?.scope.key, quiet);
  if (!it || quiet) return null;
  return (
    <section class="next-thing kick-ready" data-home-card="kick" aria-labelledby="kick-ready-title" aria-describedby="kick-ready-because">
      <h2 class="next-thing-title" id="kick-ready-title">Nothing says what {placeName(it.scope)} is for yet</h2>
      <p class="next-thing-because" id="kick-ready-because">Others are in it already. Say what it is for and by when, and find a first time to meet.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openKick(it.scope)}>Kick it off…</Button>
        <Button size="sm" kind="ghost" onClick={() => { notKick(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
