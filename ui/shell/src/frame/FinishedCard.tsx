// On Home, in a project: that it is finished, with what was said about how it went, for everybody in it until "Got it"; or, for those who
// look after it, that nothing in it is open any more and it can be wrapped up. When either shows is state/wrapUpStore.ts.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon, agoInline, markWords } from "@mini/kit";
import { teamPlace } from "../state/homeTeamStore";
import { openStory, placeName } from "../state/starters";
import { connection } from "../state/store";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { mayWrite, openLooks } from "../state/lookBackStore";
import { countWords } from "../state/wrapUp";
import { finished, gotFinished, lookWrap, mayWrap, notYet, openWrap, ready, wrapCame } from "../state/wrapUpStore";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./nextThing.css";
import "./wrapUp.css";

/** `quiet`: words and titles are held back, because Mini is locked or the person is presenting. */
export function FinishedCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = finished.value;
  useHomeTaps(place, wrapCame);
  useEffect(() => { void lookWrap(); }, [place, online]);
  const [all, setAll] = useState(false);
  useHomeCard("finished", it?.scope.key, quiet);
  if (!it || quiet) return null;
  const { said } = it.facts, name = placeName(it.scope), long = (said?.body.length ?? 0) > 280;
  return (
    <section class="finished-place" data-home-card="finished" aria-labelledby="finished-title">
      <div class="finished-top">
        <span class="finished-mark"><Icon name="flag" size={18} /></span>
        <div class="finished-head"><h2 id="finished-title">{name} is finished</h2><p>{countWords(it.facts)}</p></div>
      </div>
      {said && <div class="finished-said">
        <p data-cut={long && !all ? "" : undefined}>{markWords(said.body || said.title, wordsIn(it.scope), openWord)}</p>
        <small>{said.by}{said.at ? `, ${agoInline(said.at)}` : ""}</small>
      </div>}
      <div class="finished-acts">
        <Button size="sm" onClick={() => openStory(it.scope)}>Read the story so far</Button>
        {mayWrite(it.scope) && <Button size="sm" kind="ghost" onClick={() => openLooks(it.scope, { start: name })}>Look back on it…</Button>}
        {long && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all of it"}</Button>}
        {mayWrap(it.scope) && it.facts.open > 0 && <Button size="sm" kind="ghost" onClick={() => openWrap(it.scope)}>Move what is still open…</Button>}
        <Button size="sm" kind="ghost" label={`Got it: ${name} is finished`} onClick={() => { gotFinished(); keepHomeFocus(); }}>Got it</Button>
      </div>
    </section>
  );
}

/** Mini's guess, so it looks like the other suggestions and waits its turn. */
export function ReadyCard({ quiet }: { quiet: boolean }) {
  const it = ready.value;
  useHomeCard("wrap", it?.scope.key, quiet);
  if (!it || quiet) return null;
  return (
    <section class="next-thing wrap-ready" data-home-card="wrap" aria-labelledby="wrap-ready-title" aria-describedby="wrap-ready-because">
      <h2 class="next-thing-title" id="wrap-ready-title">Nothing in {placeName(it.scope)} is open any more</h2>
      <p class="next-thing-because" id="wrap-ready-because">{countWords(it.facts)} If that was all of it, tell everyone how it went.</p>
      <div class="next-thing-acts">
        <Button size="sm" kind="primary" onClick={() => openWrap(it.scope)}>Wrap it up…</Button>
        <Button size="sm" kind="ghost" onClick={() => { notYet(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}
