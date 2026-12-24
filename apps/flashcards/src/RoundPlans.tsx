// A time for a live round: set by anyone who may write in the workspace, seen by everyone in Flashcards, on their own clock.
import { BusyButton, Button, DateField, TimeField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";
import { clockOf, putInSchedule, useCalendar } from "./calendar";
import { dayOf, onDay } from "./days";
import { Ask } from "./dialogs";
import { More, Words } from "./parts";
import { EARLY_MS, LATE_MS } from "./round";
import type { TeamDecks } from "./useTeamDecks";

type Plan = TeamDecks["plans"][number];
/** In the list of decks: more than these would push the decks away. Each is on its deck's page. */
const LIST_MAX = 2;
const AHEAD_MS = 366 * 86_400_000;
const LONGEST_WAIT = 2 ** 31 - 1;

/** "today at 3:00 PM", "on Friday at 15:00", "on Thu, Jan 8 at 3:00 PM". */
export function whenWords(at: number, now: number): string {
  const day = dayOf(at), today = dayOf(now), away = day - today, d = new Date(at);
  const on = away === 0 ? "today" : away >= 1 && away <= 6 ? onDay(day, today) : `on ${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`;
  return `${on} at ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

/** "Live round on Friday at 3:00 PM" for a deck's row, or "". One of today has a place of its own above the decks. */
export function laterRound(team: TeamDecks, id: string): string {
  const now = Date.now(), at = team.plans.find((p) => p.id === id)?.at ?? 0;
  return dayOf(at) > dayOf(now) ? `Live round ${whenWords(at, now)}` : "";
}

/** Now, looked at again when one of these moments comes, and at midnight, which changes "tomorrow" to "today". */
function useNow(moments: readonly number[]): number {
  const [now, setNow] = useState(() => Date.now());
  const d = new Date(now), next = Math.min(...moments.filter((m) => m > now), new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), Math.min(LONGEST_WAIT, Math.max(0, next - Date.now()) + 50));
    return () => clearTimeout(t);
  }, [now, next]);
  return now;
}

const keyOf = (p: Plan) => `${p.id} ${p.at}`;
/** What a person can do about a round that is to be. */
function usePlanActs(team: TeamDecks, tell: Tell) {
  const calendar = useCalendar(), [adding, setAdding] = useState(""), [added, setAdded] = useState<ReadonlySet<string>>(new Set()), [change, setChange] = useState<Plan | null>(null);
  async function add(p: Plan) {
    if (adding) return;
    setAdding(keyOf(p));
    try { await putInSchedule(p); setAdded((was) => new Set(was).add(keyOf(p))); tell(`The live round is in your Schedule, ${whenWords(p.at, Date.now())}.`); } catch (e) { tell(words(e)); }
    setAdding("");
  }
  async function callOff(p: Plan) {
    try { await team.planRound(p.id, p.name, null); tell("The live round is called off.", async () => { await team.planRound(p.id, p.name, p.at); }); } catch (e) { tell(words(e)); }
  }
  const more = (p: Plan) => [
    { label: "Change the time", icon: "clock" as const, onSelect: () => setChange(p) },
    { label: "Call it off", icon: "x" as const, onSelect: () => callOff(p) },
  ];
  return { calendar, adding, added, add, more, dialog: change && <PlanRound team={team} deck={change} was={change.at} tell={tell} onClose={() => setChange(null)} /> };
}

/** In the row of a deck the person does not have, which has no page of theirs: what they can do about its later round. */
export function LaterRoundMenu({ team, id, tell }: { team: TeamDecks; id: string; tell: Tell }) {
  const { calendar, added, add, more, dialog } = usePlanActs(team, tell), p = laterRound(team, id) ? team.plans.find((x) => x.id === id) : undefined;
  const items = p ? [...(calendar && !added.has(keyOf(p)) ? [{ label: "Add it to my Schedule", icon: "calendar" as const, onSelect: () => add(p) }] : []), ...(team.mayWrite ? more(p) : [])] : [];
  return <>{p && items.length > 0 && <More label={`More for the live round of ${p.name}`} items={items} />}{dialog}</>;
}

/** Rounds that are to be. One of today comes first, and a `later` one is a line on the page of its deck (`only`), and in its row (laterRound). `onStart` is there for a deck the person has, from shortly before the time on. */
export function RoundPlans({ team, only, when: part, tell, onStart }: {
  team: TeamDecks; only?: string; when: "today" | "later"; tell: Tell; onStart?: (id: string) => (() => Promise<void>) | undefined;
}) {
  const now = useNow(team.plans.flatMap((p) => [p.at - EARLY_MS, p.at + LATE_MS])), { calendar, adding, added, add, more, dialog } = usePlanActs(team, tell);
  const plans = team.plans.filter((p) => (!only || p.id === only) && now < p.at + LATE_MS && ((part === "today") === dayOf(p.at) <= dayOf(now)) && !team.rounds.some((r) => r.id === p.id)).slice(0, only ? 1 : LIST_MAX);
  return (
    <>
      {plans.map((p) => {
        const key = keyOf(p), soon = now >= p.at - EARLY_MS, start = soon && team.mayWrite ? onStart?.(p.id) : undefined;
        const when = `Live round ${whenWords(p.at, now)}`;
        const keep = calendar && !soon && (added.has(key) ? <span class="muted">In your Schedule</span> : <BusyButton size={part === "later" ? "sm" : undefined} busy={adding === key} label={`Add the live round of ${p.name} to my Schedule`} onClick={() => void add(p)}>Add to my Schedule</BusyButton>);
        const menu = team.mayWrite && <More label={`More for the live round of ${p.name}`} items={more(p)} />;
        if (part === "later") return <div class="news" key={p.id}><p><strong>{when}</strong><span class="muted">, set by <bdi>{p.who}</bdi>.</span></p><span class="do">{keep}{menu}</span></div>;
        return (
          <section class="due-now live" key={p.id} aria-label={`${when}: ${p.name}`}>
            <div>
              <p class="due-title">{only ? when : <Words>{p.name}</Words>}</p>
              <p class="muted">{only ? "" : `${when}. `}Set by <bdi>{p.who}</bdi>.</p>
            </div>
            {start ? <Button size="lg" label={`Start the live round of ${p.name}`} onClick={() => void start()}>Start</Button> : keep}
            {menu}
          </section>
        );
      })}
      {dialog}
    </>
  );
}

/** Asks for the day and the time. `was`: the time it has now. */
export function PlanRound({ team, deck, was, tell, onClose }: { team: TeamDecks; deck: { id: string; name: string }; was?: number; tell: Tell; onClose: () => void }) {
  const first = useRef(clockOf(was ?? tomorrowAtTen())).current;
  const [date, setDate] = useState(first.date), [time, setTime] = useState(first.time);
  async function keep(at: number) {
    const before = await team.planRound(deck.id, deck.name, at);
    onClose();
    tell(`The live round is ${whenWords(at, Date.now())}.`, async () => { await team.planRound(deck.id, deck.name, before); });
  }
  const save = () => {
    const at = new Date(`${date}T${time}`).getTime(), now = Date.now();
    if (!Number.isFinite(at)) return "Choose a day and a time.";
    if (at <= now) return "Choose a time that is still to come.";
    return at > now + AHEAD_MS ? "Choose a day within a year." : keep(at);
  };
  return (
    <Ask title={was === undefined ? "Set a time for a live round" : "Change the time"} sub={deck.name} verb={was === undefined ? "Set the time" : "Save the time"} typed={[date, time]} onClose={onClose} act={save}>
      {(submit) => <>
        <fieldset class="when" aria-label="When" onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); submit(); } }}><DateField label="Day" value={date} min={clockOf(Date.now()).date} onInput={setDate} /><TimeField label="Time" value={time} onInput={setTime} /></fieldset>
        <p class="muted">Everyone in {team.place} sees it in Flashcards, in their own local time. Nobody gets a message.</p>
      </>}
    </Ask>
  );
}
function tomorrowAtTen(): number {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 10).getTime();
}
