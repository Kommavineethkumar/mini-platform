// A round that each person takes in their own time (round.ts): the line that leads to it, the question until when, and the round.
import { Button, DateField, ErrorNote, IconButton, Skeleton, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";
import { clockOf } from "./calendar";
import { counted, dateText, dayOf } from "./days";
import { Ask } from "./dialogs";
import { dayWords } from "./KnowBy";
import { CountDone, Counted, useSettled } from "./motion";
import { More, useEscape, Words } from "./parts";
import { answered, answerEntry, type Entry, hadIt, mine, nextFor, ownRoom, roundProblem, type RoundValue, tableOf, THREE } from "./round";
import { choiceOf, Choices, ToLookAt } from "./roundParts";
import { useTeamRoom } from "./teamRoom";
import type { TeamDecks } from "./useTeamDecks";
import { useWays } from "./useWays";

type OwnOf = TeamDecks["ownRounds"][number];
const DAY_MS = 86_400_000;
const WEEK = 7;
const AHEAD_DAYS = 366;
const NEXT_CARD = { opacity: 0.2 };

/** The round of a shared deck as its room has it. `tag`: only this one, and not one that came before it. */
function useOwnRoom(id: string, place: string, tag: string | undefined) {
  const { room, rs, unopened } = useTeamRoom<RoundValue>(ownRoom(id), place, roundProblem);
  const read = useMemo(() => tableOf(rs.entries as Entry[]), [rs.entries]);
  return { room, rs, unopened, table: read && (tag === undefined || read.round.tag === tag) ? read : undefined };
}

/** Rounds to take in one's own time. In the list of decks only those that still wait for the person, on a deck's page also how it went. */
export function OwnRounds({ team, only, tell, onOpen, onChange }: { team: TeamDecks; only?: string; tell: Tell; onOpen: (round: { id: string; name: string }) => void; onChange?: () => void }) {
  if (!team.mayWrite) return null;
  return (
    <div class="own-rounds" data-list={!only || undefined}>
      {team.ownRounds.filter((r) => !only || r.id === only).map((r) => <OwnLine key={`${r.id} ${r.tag}`} round={r} team={team} page={!!only} tell={tell} onOpen={onOpen} onChange={onChange} />)}
    </div>
  );
}
function OwnLine({ round, team, page, tell, onOpen, onChange }: { round: OwnOf; team: TeamDecks; page: boolean; tell: Tell; onOpen: (round: { id: string; name: string }) => void; onChange?: () => void }) {
  const { table } = useOwnRoom(round.id, team.key, round.tag), today = dayOf(Date.now());
  if (!table) return null;
  const over = round.day < today, at = nextFor(table, team.me), all = table.round.cards, own = mine(table, team.me), done = at === all;
  if (page ? over && !own.answered : over || done) return null;
  const when = over ? "Round in your own time, now over" : `Round in your own time, until ${dayWords(round.day, today)}`;
  const word = done || over ? "See how it went" : own.answered ? "Go on" : `Answer ${counted(all, "card")}`;
  const takeAway = async () => {
    try { const back = await team.changeOwn(round.id, null); tell("The round is taken away.", back); } catch (e) { tell(words(e)); }
  };
  return (
    <section class="due-now live" aria-label={`${when}: ${round.name}`}>
      <div>
        <p class="due-title">{page ? when : <Words>{round.name}</Words>}</p>
        <p class="muted">{page ? "" : `${when}. `}Started by <bdi>{round.who}</bdi>. {done || over ? `You had ${own.had} of ${own.answered}.` : own.answered ? `${counted(all - own.answered, "card")} left.` : ""}</p>
      </div>
      <Button size="lg" label={`${word}: ${round.name}`} onClick={() => onOpen(round)}>{word}</Button>
      {page && !over && <More label="More for this round" items={[
        ...(onChange ? [{ label: "Change the last day", icon: "cal" as const, onSelect: onChange }] : []),
        { label: "Take it away", icon: "x", onSelect: takeAway },
      ]} />}
    </section>
  );
}

/** Asks until when people can answer. `was`: the last day it has now. */
export function OwnUntil({ team, deck, was, tell, onStart, onClose }: { team: TeamDecks; deck: { id: string; name: string }; was?: number; tell: Tell; onStart: (day: number) => Promise<void>; onClose: () => void }) {
  const today = dayOf(Date.now()), first = useRef(dateText(was ?? today + WEEK)).current, [date, setDate] = useState(first);
  const save = () => {
    const day = Date.parse(`${date}T00:00:00Z`) / DAY_MS;
    if (!Number.isInteger(day)) return "Choose a day.";
    if (day < today) return "Choose a day that is still to come.";
    if (day > today + AHEAD_DAYS) return "Choose a day within a year.";
    if (was === undefined) return onStart(day);
    return team.changeOwn(deck.id, day).then((back) => { onClose(); tell(`People can answer until ${dayWords(day, today)}.`, back); });
  };
  return (
    <Ask title={was === undefined ? "Start a round for any time" : "Change the last day"} sub={deck.name} verb={was === undefined ? "Start the round" : "Save the day"} onClose={onClose} act={save}>
      {(submit) => <>
        <fieldset class="when" aria-label="When" onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); submit(); } }}><DateField label="Last day to answer" value={date} min={clockOf(Date.now()).date} onInput={setDate} /></fieldset>
        <p class="muted">{was === undefined ? `Everyone in ${team.place} sees it in Flashcards and answers the same cards when it suits them. ` : ""}It shows how many had a card, never who. Nobody gets a message.</p>
      </>}
    </Ask>
  );
}

export function OwnRoundView({ id, name, team, onLeave }: { id: string; name: string; team: TeamDecks; onLeave: () => void }) {
  const today = dayOf(Date.now()), on = team.ownRounds.find((r) => r.id === id), closed = !on || on.day < today;
  const { room, rs, unopened, table } = useOwnRoom(id, team.key, on?.tag);
  const { me } = team;
  const [error, setError] = useState("");
  /** The card just answered: its right answer stays on screen until the person goes on. */
  const [held, setHeld] = useState<number | null>(null);
  const at = table ? nextFor(table, me) : -1, n = held ?? at, card = table?.questions[n], pick = table?.picks[n]?.get(me);
  const shown = held !== null && pick !== undefined, over = !!table && held === null && (closed || at === table.round.cards), cards = table?.round.cards ?? 0;

  const choose = (i: number) => {
    if (!table || !card || shown || held !== null || closed || rs.readOnly || i >= card.choices.length) return;
    setHeld(n);
    room?.update(answerEntry(n, me), { tag: table.round.tag, pick: i }).then(() => setError(""), () => { setHeld(null); setError(`${team.place} cannot be reached right now. Try again in a moment.`); });
  };
  const ways = useWays(team, over ? { id, place: team.key } : undefined);
  const stage = useRef<HTMLElement>(null), finish = useRef<HTMLDivElement>(null), go = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  const step = table ? `${table.round.tag}/${n}` : "";
  useSettled(stage, step, NEXT_CARD);
  useSettled(finish, over);
  useEffect(() => {
    if (shown) go.current?.querySelector("button")?.focus({ preventScroll: true });
    else if (card && !over) stage.current?.focus({ preventScroll: true });
    else title.current?.focus({ preventScroll: true });
  }, [step, over, shown, !!table]);
  useEffect(() => { mini.ui.setTitle("Flashcards", over || !card ? "Round in your own time" : `Round, ${n + 1} of ${cards}`); }, [n, over, cards]);

  useEscape(onLeave);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => { const i = choiceOf(e); if (i !== undefined && card && !over) { e.preventDefault(); choose(i); } };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const slow = useDelayed(!table), own = table && mine(table, me);
  if (!table || !own || (over && !own.answered)) {
    const gone = !!table || unopened || rs.status === "live";
    return (
      <div class="column">
        {gone ? <><h1 ref={title} tabIndex={-1}>{unopened ? `${team.place} cannot be reached right now` : "This round is over"}</h1><div><Button kind="primary" onClick={onLeave}>Done</Button></div></> : slow && <Skeleton height={240} radius={12} />}
      </div>
    );
  }

  if (over) {
    const people = answered(table), all = table.questions.filter((_, i) => hadIt(table, i) === "Everyone had it.").length;
    const had = (c: { front: string }) => hadIt(table, table.questions.findIndex((q) => q.front === c.front));
    const others = people >= THREE ? `${counted(people, "person", "people")} have answered${closed ? "" : " so far"}.${all ? ` Everyone had ${all === cards ? "all of them" : `${all} of them`}.` : ""}`
      : closed || !own.missed.length ? "" : "Once three people have answered, you see here how many had each card you missed.";
    return (
      <div class="column finish" ref={finish}>
        <header class="top"><h1 ref={title} tabIndex={-1}>You had <CountDone text={`${own.had} of ${own.answered}`} /></h1></header>
        <p>{[others, "Your reviews are as they were."].filter(Boolean).join(" ")}</p>
        <ToLookAt own={own} ways={ways} had={had} />
        <div class="do"><Button kind="primary" onClick={onLeave}>Done</Button></div>
      </div>
    );
  }
  if (!card) return null;
  const last = at === cards || closed;
  return (
    <div class="review">
      <h1 class="sr-only">{`Round in your own time: ${name}`}</h1>
      <header class="review-top">
        <IconButton icon="x" label="Leave the round" shortcut="Esc" onClick={onLeave} />
        <div class="progress">
          <div class="meter" aria-hidden="true"><span style={{ transform: `scaleX(${(n + (shown ? 1 : 0)) / cards})` }} /></div><span class="num" aria-hidden="true"><Counted text={`${n + 1} of ${cards}`} /></span><span class="sr-only">{`Card ${n + 1} of ${cards}`}</span>
        </div>
      </header>
      <section class="stage round-stage" ref={stage} key={step} tabIndex={-1} aria-label="Card">
        <p class="muted from"><Words>{name}</Words></p>
        <div class="side" data-size={card.front.length <= 28 ? "l" : card.front.length <= 120 ? "m" : "s"}><Words lines>{card.front}</Words></div>
      </section>
      <footer class="answers-bar">
        <ErrorNote error={error} />
        <Choices at={step} card={card} pick={pick} shown={shown} still={held !== null} onChoose={choose} />
        <div class="round-line" ref={go}>
          <p role="status" class={shown ? "" : "muted"}>{shown ? [pick === card.right ? "You had it." : "Not this time.", hadIt(table, n)].filter(Boolean).join(" ") : "Choose the answer. The others see how many had it, never who."}</p>
          {shown && <Button kind="primary" onClick={() => setHeld(null)}>{last ? "Finish" : "Next card"}</Button>}
        </div>
      </footer>
    </div>
  );
}
