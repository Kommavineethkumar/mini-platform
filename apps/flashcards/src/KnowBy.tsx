// A day by which people want to know a shared deck. Anyone who may write there sets it, and everyone sees it. What it takes to get
// there is counted from the person's own cards, and only they see that. Nobody gets more new cards than they chose until they say so.
import { Button, DateField } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, words } from "./api";
import { clockOf } from "./calendar";
import { counted, dayOf } from "./days";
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
  const takeBack = () => run(async () => { await team.setDay(link.id, deck.name, null); tell("The day is taken back.", async () => { await team.setDay(link.id, deck.name, by.day); }); });
  const items = [
    ...(yes && pace > limit ? [{ label: `Learn ${limit} a day as usual`, icon: "history" as const, onSelect: usual }] : []),
    ...(team.mayWrite ? [{ label: "Change the day", icon: "cal" as const, onSelect: onChange }, { label: "Take the day back", icon: "x" as const, onSelect: takeBack }] : []),
  ];
  return (
    <div class="news">
      <p>
        <strong>Know it by {when}</strong><span class="muted">, set by <bdi>{by.who}</bdi>. {link.fresh === 0 ? "You have begun every card." : `${counted(link.fresh, "card")} left to begin${pace <= limit ? `: your ${limit} a day get you there.` : yes ? `, ${pace} a day.` : `: that takes ${pace} a day.`}`}</span>
      </p>
      <span class="do">
        {link.fresh > 0 && pace > limit && !yes && <Button size="sm" onClick={learn}>Learn {pace} a day</Button>}
        {items.length > 0 && <More label="More for this day" items={items} />}
      </span>
    </div>
  );
}

/** Asks for the day. */
export function SetDay({ team, deck, tell, onClose }: { team: TeamDecks; deck: { id: string; name: string }; tell: Tell; onClose: () => void }) {
  const today = dayOf(Date.now()), was = team.dayFor(deck.id)?.day, text = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const first = useRef(text(was ?? today + WEEK)).current, [date, setDate] = useState(first);
  const save = () => {
    const day = Date.parse(`${date}T00:00:00Z`) / DAY_MS;
    if (!Number.isInteger(day)) return "Choose a day.";
    if (day < today) return "Choose a day that is still to come.";
    if (day > today + AHEAD_DAYS) return "Choose a day within a year.";
    return team.setDay(deck.id, deck.name, day).then((before) => { onClose(); tell(`Everyone sees it: know it by ${dayWords(day, today)}.`, async () => { await team.setDay(deck.id, deck.name, before); }); });
  };
  return (
    <Ask title={was === undefined ? "Set a day to know it by" : "Change the day"} sub={deck.name} verb={was === undefined ? "Set the day" : "Save the day"} typed={[date]} onClose={onClose} act={save}>
      {(submit) => <>
        <fieldset class="when" aria-label="When" onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); submit(); } }}><DateField label="Know it by" value={date} min={clockOf(Date.now()).date} onInput={setDate} /></fieldset>
        <p class="muted">Everyone in {team.place} sees it with the deck, and how many cards a day it takes them. How far each of you is stays yours.</p>
      </>}
    </Ask>
  );
}
