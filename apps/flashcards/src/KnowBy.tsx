// A day by which a deck is to be known. A person sets one for a deck of their own, an exam say, and gets as many new cards a day as it
// takes. A shared deck has one for everyone: anyone who may write there sets it, and everyone sees it. What it takes to get
// there is counted from the person's own cards, and only they see that. Nobody gets more new cards than they chose until they say so.
import { Button, DateField } from "@mini/kit";
import { mini } from "@mini/sdk";
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, words } from "./api";
import { clockOf } from "./calendar";
import { counted, dateText, dayOf } from "./days";
import { type DeckRow, paceFor } from "./decks";
import { Ask } from "./dialogs";
import { More } from "./parts";
import type { TeamDecks } from "./useTeamDecks";

const DAY_MS = 86_400_000;
const WEEK = 7;
const AHEAD_DAYS = 366;

/** "today", "tomorrow", "Friday", "Fri, Jan 8": what comes after "by". */
export function dayWords(day: number, today: number): string {
  const away = day - today, say = (how: Intl.DateTimeFormatOptions) => new Date(day * DAY_MS).toLocaleDateString([], { ...how, timeZone: "UTC" });
  return away === 0 ? "today" : away === 1 ? "tomorrow" : away > 1 && away < WEEK ? say({ weekday: "long" }) : say({ weekday: "short", month: "short", day: "numeric" });
}

/** The line on the deck's page. `limit`: how many new cards a day the person chose. */
export function KnowByLine({ deck, team, limit, tell, refresh, onChange }: { deck: DeckRow; team: TeamDecks; limit: number; tell: Tell; refresh: () => Promise<void>; onChange: () => void }) {
  const link = deck.team, by = link && team.dayFor(link.id);
  if (!link || !by) return null;
  const today = dayOf(Date.now()), when = dayWords(by.day, today), pace = paceFor(link.fresh + link.begun, by.day, today), yes = link.by === by.day;
  const take = async (day: number | undefined) => { await call("flashcards.team.pace.v1", { deck: deck.id, ...(day === undefined ? {} : { by: day }) }); };
  async function run(work: () => Promise<void>) {
    try { await work(); } catch (e) { tell(words(e)); }
    await refresh();
  }
  const learn = () => run(async () => { await take(by.day); tell(`You get ${counted(pace, "new card")} a day until ${when}.`, () => take(undefined)); });
  const usual = () => run(async () => { await take(undefined); tell(`Back to ${counted(limit, "new card")} a day.`, () => take(by.day)); });
  const takeBack = () => run(async () => { tell("The day is taken back.", await team.setDay(link.id, deck.name, null)); });
  const known = by.known ?? [], mine = known.some((k) => k.from === team.me), who = [...(mine ? ["You"] : []), ...known.filter((k) => k.from !== team.me).map((k) => k.who)];
  const say = (on: boolean) => run(async () => { await team.knowIt(link.id, on); tell(on ? `${team.place} sees that you know it.` : "It no longer says that you know it.", () => team.knowIt(link.id, !on)); });
  /** The one button here: more cards a day where that is what it takes, or that the person knows it once they have begun every card. */
  const faster = link.fresh > 0 && pace > limit && !yes && !mine, done = link.fresh === 0 && !mine && team.mayWrite;
  const items = [
    ...(!team.mayWrite || done ? [] : [mine ? { label: "I do not know it yet", icon: "undo" as const, onSelect: () => say(false) } : { label: "I know it", icon: "check" as const, onSelect: () => say(true) }]),
    ...(yes && pace > limit ? [{ label: `Learn ${limit} a day as usual`, icon: "history" as const, onSelect: usual }] : []),
    ...(team.mayWrite ? [{ label: "Change the day", icon: "cal" as const, onSelect: onChange }, { label: "Take the day back", icon: "x" as const, onSelect: takeBack }] : []),
  ];
  return (
    <div class="news">
      <p>
        <strong>Know it by {when}</strong><span class="muted">, set by <bdi>{by.who}</bdi>. {mine ? "" : link.fresh === 0 ? "You have begun every card." : `${counted(link.fresh, "card")} left to begin${pace <= limit ? `: your ${limit} a day get you there.` : yes ? `, ${pace} a day.` : `: that takes ${pace} a day.`}`}</span>
        {who.length > 0 && <> <Knowers who={who} /></>}
      </p>
      <span class="do">
        {done && <Button size="sm" icon="check" onClick={() => say(true)}>I know it</Button>}
        {faster && <Button size="sm" onClick={learn}>Learn {pace} a day</Button>}
        {items.length > 0 && <More label="More for this day" items={items} />}
      </span>
    </div>
  );
}

/** The same on a deck of the person's own. They set the day themselves, so what it takes is what they get. */
export function OwnDayLine({ deck, limit, tell, refresh, onChange }: { deck: DeckRow; limit: number; tell: Tell; refresh: () => Promise<void>; onChange: () => void }) {
  if (!deck.own) return null;
  const { by, fresh, begun } = deck.own, today = dayOf(Date.now()), pace = paceFor(fresh + begun, by, today);
  const drop = async () => {
    try { const { undo } = await call("flashcards.deck.day.v1", { deck: deck.id, day: "" }); tell("The day is taken back.", undo ? () => mini.call(undo.action, undo.input) : undefined); } catch (e) { tell(words(e)); }
    await refresh();
  };
  return (
    <div class="news">
      <p><strong>Know it by {dayWords(by, today)}</strong><span class="muted">. {fresh === 0 ? "You have begun every card." : `${counted(fresh, "card")} left to begin${pace <= limit ? `: your ${limit} a day get you there.` : `, ${pace} a day.`}`}</span></p>
      <span class="do"><More label="More for this day" items={[{ label: "Change the day", icon: "cal", onSelect: onChange }, { label: "Take the day back", icon: "x", onSelect: drop }]} /></span>
    </div>
  );
}

const NAMED = 3;
/** "Ben and Cy know it." Whoever is not in it is not spoken of. */
function Knowers({ who }: { who: string[] }) {
  const more = who.length - NAMED, named = more > 1 ? who.slice(0, NAMED) : who;
  return (
    <span class="muted">
      {named.map((name, i) => <Fragment key={`${i} ${name}`}>{i === 0 ? "" : i === named.length - 1 && more <= 1 ? " and " : ", "}<bdi>{name}</bdi></Fragment>)}
      {more > 1 && ` and ${more} others`} {who.length === 1 && who[0] !== "You" ? "knows" : "know"} it.
    </span>
  );
}

interface DayAsk { deck: { id: string; name: string }; tell: Tell; onClose: () => void }
export const SetDay = ({ team, deck, tell, onClose }: DayAsk & { team: TeamDecks }) => (
  <AskDay deck={deck} was={team.dayFor(deck.id)?.day} note={`Everyone in ${team.place} sees it with the deck, and how many cards a day it takes them. How far each of you is stays yours, unless you say that you know it.`}
    save={(day, when) => team.setDay(deck.id, deck.name, day).then((back) => { onClose(); tell(`Everyone sees it: know it by ${when}.`, back); })} onClose={onClose} />
);
export const SetOwnDay = ({ deck, was, tell, refresh, onClose }: DayAsk & { was?: number; refresh: () => Promise<void> }) => (
  <AskDay deck={deck} was={was} note="An exam, a trip, a test. You get as many new cards a day as it takes to begin them all by then."
    save={async (day, when) => {
      const { perDay, undo } = await call("flashcards.deck.day.v1", { deck: deck.id, day: dateText(day) });
      onClose();
      tell(`Know it by ${when}: ${counted(perDay, "new card")} a day.`, undo ? () => mini.call(undo.action, undo.input) : undefined);
      await refresh();
    }} onClose={onClose} />
);

/** Asks for the day. */
function AskDay({ deck, was, note, save: keep, onClose }: { deck: { name: string }; was?: number; note: string; save: (day: number, when: string) => Promise<void>; onClose: () => void }) {
  const today = dayOf(Date.now()), text = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const first = useRef(text(was ?? today + WEEK)).current, [date, setDate] = useState(first);
  const save = () => {
    const day = Date.parse(`${date}T00:00:00Z`) / DAY_MS;
    if (!Number.isInteger(day)) return "Choose a day.";
    if (day < today) return "Choose a day that is still to come.";
    if (day > today + AHEAD_DAYS) return "Choose a day within a year.";
    return keep(day, dayWords(day, today));
  };
  return (
    <Ask title={was === undefined ? "Set a day to know it by" : "Change the day"} sub={deck.name} verb={was === undefined ? "Set the day" : "Save the day"} typed={[date]} onClose={onClose} act={save}>
      {(submit) => <>
        <fieldset class="when" aria-label="When" onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); submit(); } }}><DateField label="Know it by" value={date} min={clockOf(Date.now()).date} onInput={setDate} /></fieldset>
        <p class="muted">{note}</p>
      </>}
    </Ask>
  );
}
