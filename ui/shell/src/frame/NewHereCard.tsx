// The welcome Home shows someone who has just been added to a team's workspace or project: who is here, what matters now, and one
// thing to do first. When it shows is in state/newHereStore.ts. It is for the reader alone, goes with "Got it" or after three days,
// and the page's other suggestions wait while it is up (newHere.css).
import { useEffect } from "preact/hooks";
import { AppIcon, Avatar, Button, Icon, markWords } from "@mini/kit";
import { api } from "../api/client";
import { openCanDo } from "../state/canDoStore";
import { teamPlace } from "../state/homeTeamStore";
import type { Thing } from "../state/newHere";
import { crewCameHere, gotIt, helloCame, joinThem, lookIfNew, newHere, openThing, takeThing } from "../state/newHereStore";
import { STARTER_APPS } from "../state/starterApps";
import { openStarters, openStory, placeName, starterOffer } from "../state/starters";
import { appById, connection } from "../state/store";
import { aboutOf, abouts, lookAbout, notSaidYet, openTeam } from "../state/aboutStore";
import { aboutWords, topicsOf } from "../state/whoToAsk";
import { explained } from "../state/teamWords";
import { openWord, openWords, teamWords, wordsIn } from "../state/teamWordsStore";
import { addAllWords } from "../state/teamApps";
import { addTeamApps, addingApps, appsMissing } from "../state/teamAppsStore";
import { finished } from "../state/wrapUpStore";
import { asks, lookAsk, openAsk } from "../state/whoToAskStore";
import { focusFrontView } from "./focusReturn";
import { since } from "./KickOffCard";
import { LookOnly } from "./LookOnly";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import { useHomeCard } from "./homeMoves";
import "./newHere.css";

/** `quiet`: titles are held back, because Mini is locked or the person is presenting. */
export function NewHereCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = newHere.value;
  useHomeTaps(place, helloCame, crewCameHere);
  useEffect(() => { void lookIfNew(); }, [place, online]);
  const up = !!it;
  useEffect(() => { if (up) { void lookAsk(); void lookAbout(); } }, [up, place, online]);
  useHomeCard("welcome", it?.scope.key, quiet);
  if (!it || quiet) return null;
  const { scope, started, people, words, things, first, join, past, guest } = it;
  const others = (abouts.value ?? []).some((a) => a.who !== scope.self?.id) || people.shown.some((p) => p.on);
  const nothingYet = abouts.value !== null && !others && !first && !join && !past && !asks.value.length && !appsMissing.value.length;
  const start = first || join || things.length ? null : starterOffer.value;
  const open = (t: Thing) => { if (openThing(t)) focusFrontView(); };
  return (
    <section class="new-here" data-home-card="welcome" aria-labelledby="new-here-title">
      <h2 class="new-here-title" id="new-here-title">Welcome to {placeName(scope)}</h2>
      <p class="new-here-sub">
        {it.description || (scope.kind === "project" ? `A project in ${scope.label.workspace}` : `A workspace at ${scope.label.org ?? "your organisation"}`)}
        {started && <span>{started.by.name} started it with “{started.name}” {since(started.at)}.</span>}
      </p>
      {words.length > 0 && <ul class="new-here-words" aria-label="From your teammates">{words.map((w) => <li key={w.key}>{markWords(w.words, wordsIn(scope), openWord)}<small>{w.by}</small></li>)}</ul>}
      <ul class="new-here-people" aria-label="Who is here">
        {people.shown.map((p) => {
          const about = aboutWords(topicsOf(asks.value, p.id)), does = aboutOf(p.id)?.does;
          return (
            <li key={p.id}>
              <Avatar name={p.name} size={28} />
              <span class="new-here-who">
                <button type="button" class="new-here-name" title={`More about ${p.name}`} onClick={() => openTeam({ who: p.id })}>{p.name}</button>
                {(p.here || (p.word && !about && !does && !p.on)) && <small data-here={p.here ? "" : undefined}>{p.here ? "Here now" : p.word}</small>}
                {does ? <small>{markWords(does, wordsIn(scope), openWord)}</small> : about && <small>Ask about {about}</small>}
                {p.on && <small class="new-here-on">{p.on}</small>}
              </span>
            </li>
          );
        })}
        {people.more > 0 && <li class="new-here-more">and {people.more} more</li>}
      </ul>
      {things.length > 0 && (
        <ul class="home-list new-here-things" aria-label="What matters now">
          {things.map((t) => (
            <li key={t.key}>
              <button type="button" class="home-row" onClick={() => open(t)}>
                <span class="home-row-icon">{t.kind === "task" ? <AppIcon src={api.iconUrl(STARTER_APPS.task.id)} size={18} fallback="check" /> : t.kind === "hello" ? <AppIcon src={api.iconUrl(STARTER_APPS.event.id)} size={18} fallback="calendar" />
                  : t.kind === "meeting" ? <Icon name="cal" size={18} /> : t.kind === "item" ? (appById.value.get(t.app) ? <AppIcon src={api.iconUrl(t.app)} size={18} fallback="note" /> : <Icon name="note" size={18} />) : t.kind === "app" ? <Icon name="layers" size={18} /> : <Icon name="bookmark" size={18} />}</span>
                <span class="home-row-text"><span class="home-row-title">{t.title}</span><span class="home-row-sub">{t.sub}</span></span>
                {t === first && <span class="new-here-first">Start here</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* On a first day this is how the place works, not something that is missing: what they can do comes first. */}
      {!scope.capabilities.canWrite && <LookOnly scope={scope} class="in-welcome">{guest ? `You are a guest of ${scope.label.org ?? "this organisation"}. You can open and read everything that is shared here, but not change it or write messages.` : "You can open and read everything that is shared here, but not change it."}</LookOnly>}
      {scope.capabilities.canWrite && <p class="new-here-own"><Icon name="lock" size={13} />Notes, tasks and meetings you make here are for everyone in {placeName(scope)}. Your own workspace stays on this computer.</p>}
      <div class="new-here-acts">
        {first && <Button size="sm" kind="primary" onClick={() => { if (first.kind !== "task" || !first.take) open(first); else if (takeThing(first)) focusFrontView(); }}>{first.kind === "item" ? "Open what the team made last" : first.kind === "app" ? (first.app ? `Add ${first.title}` : "See the apps your team shared") : first.kind !== "task" ? "Read what the team keeps" : first.take ? "Take the first task" : "Open the first task"}</Button>}
        {join && <Button size="sm" kind="primary" onClick={() => { if (joinThem(join.id)) focusFrontView(); }}>See what {join.name} has open</Button>}
        {/* Nobody has made anything here yet: one way to begin, the same as the line this card holds back. */}
        {start && <Button size="sm" kind="primary" onClick={() => openStarters(start)}>Start with first tasks and notes…</Button>}
        {/* A finished project's own card, under this one, has the same button. */}
        {past && !finished.value && <Button size="sm" onClick={() => openStory(scope)}>Read the story so far</Button>}
        {appsMissing.value.length > 0 && <Button size="sm" disabled={addingApps.value} onClick={() => void addTeamApps()}>{addingApps.value ? "Adding…" : addAllWords(appsMissing.value)}</Button>}
        {/* The list of people says who to ask about what too, so one of the two is enough here. */}
        {others ? <Button size="sm" onClick={() => openTeam()}>Meet your team</Button> : asks.value.length > 0 && <Button size="sm" onClick={() => openAsk(scope)}>See who to ask</Button>}
        {/* Nothing here to open, read or ask about yet: say once what a team does in Mini. Somebody who may only look finds what is theirs to do there, whatever else is here. */}
        {(nothingYet || !scope.capabilities.canWrite) && <Button size="sm" onClick={() => openCanDo()}>{scope.capabilities.canWrite ? "See what your team can do" : "See what you can do here"}</Button>}
        {/* Meeting the team begins with it, so it has a button of its own only where there is nobody to read about. */}
        {notSaidYet.value && !others && <Button size="sm" onClick={() => openTeam({ write: true })}>Introduce yourself</Button>}
        {explained(teamWords.value ?? []).length > 0 && <Button size="sm" onClick={() => openWords()}>Look up the words we use</Button>}
        <Button size="sm" kind="ghost" onClick={() => { gotIt(); keepHomeFocus(); }}>Got it</Button>
      </div>
    </section>
  );
}
