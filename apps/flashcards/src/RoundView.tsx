// A live round on screen (round.ts): people come in, answer the same card, see the answer together, and go on.
import { Button, ErrorNote, Icon, IconButton, Kbd, PresenceStack, Skeleton, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { counted } from "./days";
import { CountDone, Counted, useSettled } from "./motion";
import { useEscape, Words } from "./parts";
import { answerEntry, type Entry, hadIt, leader, mine, ROUND, type Round, roundProblem, roundRoom, type RoundValue, type Seen, type Table, tableOf } from "./round";
import { useTeamRoom } from "./teamRoom";
import { roundPad, roundPress } from "./roundPhone";
import type { TeamDecks } from "./useTeamDecks";
import { useWays } from "./useWays";
import { LeaveWay, WayCards } from "./WaysView";

/** What others in the room hear of this window. */
const HERE = { round: true };
const MEET_MS = 1500;
const NEXT_CARD = { opacity: 0.2 };
const ONLY_LOOK = new Set(["viewer", "guest"]);
const chosenSays = (chosen: number, of: number) => `${chosen} of ${of} have chosen.`;
const listOf = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** `again`: starts another one, for someone who has the deck. */
export function RoundView({ id, name, team, again, onLeave }: { id: string; name: string; team: TeamDecks; again?: () => Promise<void>; onLeave: () => void }) {
  const { room, rs, unopened } = useTeamRoom<RoundValue>(roundRoom(id), team.key, roundProblem, HERE);
  const me = room?.scope.self?.id ?? "";
  const [error, setError] = useState(""), busy = useRef(false);
  const read = useMemo(() => tableOf(rs.entries as Entry[]), [rs.entries]);
  // What a round came to stays on screen for whoever is still reading it.
  const kept = useRef<Table>();
  if (read) kept.current = read;
  // Who else is here is known a moment after coming in. Until then nobody but who started the round goes on for all.
  const [met, setMet] = useState(false);
  useEffect(() => {
    if (!room) return;
    const t = setTimeout(() => setMet(true), MEET_MS);
    return () => { clearTimeout(t); setMet(false); };
  }, [room]);
  const table = read ?? (kept.current && { ...kept.current, round: { ...kept.current.round, over: true } });

  const others = [...new Map(rs.peers.filter((p) => p.id !== me && (p as { live?: { round?: unknown } }).live?.round === true).map((p) => [p.id, p])).values()];
  const playing = [...(rs.readOnly ? [] : [me]), ...others.filter((p) => !ONLY_LOOK.has(p.role)).map((p) => p.id)];
  const round = table?.round, n = round?.n ?? -1, card = table?.questions[n], picks = table?.picks[n], pick = picks?.get(me);
  const leads = !!round && !rs.readOnly && leader(round, playing) === me && (met || round.from === me);
  const chosen = playing.filter((p) => picks?.has(p)).length;

  // A conflict is no failure: another window went on with the round in the same moment, and this one follows it.
  const write = (work: () => Promise<unknown> | undefined) => Promise.resolve(work()).then(() => setError(""), (e) => setError((e as { collabCode?: string }).collabCode === "collab_conflict" ? "" : `${team.place} cannot be reached right now. Try again in a moment.`));
  /** For a button: a second press waits for the first. */
  const once = async (work: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    await write(work);
    busy.current = false;
  };
  const move = (to: Partial<Round>) => once(async () => {
    if (round) await room?.update(ROUND, { ...round, ...to });
    if (to.over) await team.endRound(id);
  });
  const next = () => (round && n + 1 < round.cards ? move({ n: n + 1, shown: false }) : move({ over: true }));
  const choose = (i: number) => { if (round && card && !round.shown && !rs.readOnly && i < card.choices.length && i !== pick) void write(() => room?.update(answerEntry(n, me), { tag: round.tag, pick: i })); };
  // Whoever leaves after the end clears it away, since each keeps what it came to, and before that the last one to go does:
  // not one who went again before it was known who else is here.
  const leave = () => { if (read && (read.round.over || (!others.length && (met || read.round.from === me))) && !rs.readOnly && rs.status === "live") void team.endRound(id, read.round.tag); onLeave(); };
  const more = () => once(async () => { await again?.(); });

  // Everyone has chosen: the answer shows by itself. One of them writes it.
  const allIn = met && !!round && !round.over && !round.shown && n >= 0 && playing.length > 0 && chosen === playing.length;
  useEffect(() => { if (allIn && leads) void write(() => room?.update(ROUND, { ...round, shown: true })); }, [allIn, leads, n]);

  const at = round ? `${round.tag}/${n}` : "", over = !!round?.over;
  const ways = useWays(team, over ? { id, place: team.key } : undefined), [leaving, setLeaving] = useState<Seen | null>(null);
  const stage = useRef<HTMLElement>(null), finish = useRef<HTMLDivElement>(null), go = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  useSettled(stage, at, NEXT_CARD);
  useSettled(finish, over);
  useEffect(() => {
    if (over || n < 0) title.current?.focus({ preventScroll: true });
    else if (round?.shown && leads) go.current?.querySelector("button")?.focus({ preventScroll: true });
    else if (!round?.shown) stage.current?.focus({ preventScroll: true });
  }, [at, over, round?.shown, leads, !!table]);
  useEffect(() => { mini.ui.setTitle("Flashcards", over || !round ? "Live round" : n < 0 ? "Live round" : `Live round, ${n + 1} of ${round.cards}`); }, [n, over, round?.cards]);

  useEscape(leave);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !card || over) return;
    const nth = /^[1-4]$/.test(e.key) ? Number(e.key) : Number(/^(?:Digit|Numpad)([1-4])$/.exec(e.code)?.[1] ?? 0);
    if (nth) { e.preventDefault(); choose(nth - 1); }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const starter = !round ? "" : others.find((p) => p.id === leader(round, playing))?.name ?? round.who;
  // The same card and buttons on the person's own phone while one is paired with this Mini (roundPhone.ts).
  const onPhone = JSON.stringify(table && round ? roundPad({ round, card, pick, leads, looks: rs.readOnly, starter, had: hadIt(table, n), chosen: chosenSays(chosen, playing.length) }) : null);
  useEffect(() => { mini.phone?.show(JSON.parse(onPhone)); }, [onPhone]);
  const pressed = useRef<(id: string) => void>(() => {});
  pressed.current = (id) => {
    const what = roundPress(id, n);
    if (what === "next") { if (leads && (n < 0 || round?.shown)) void next(); } else if (what === "show") { if (leads && round && !round.shown) void move({ shown: true }); } else if (what) choose(what.choose);
  };
  useEffect(() => {
    const stop = mini.phone?.onPress((id) => pressed.current(id));
    return () => { stop?.(); mini.phone?.show(null); };
  }, []);

  const slow = useDelayed(!table);
  if (!table || !round) {
    const gone = rs.status === "live" || unopened;
    return (
      <div class="column">
        {gone ? <><h1 ref={title} tabIndex={-1}>{unopened ? `${team.place} cannot be reached right now` : "This round is over"}</h1><div><Button kind="primary" onClick={() => { if (!unopened && !rs.readOnly) void team.endRound(id); onLeave(); }}>Done</Button></div></> : slow && <Skeleton height={240} radius={12} />}
      </div>
    );
  }

  if (over) {
    const own = mine(table, me), all = table.questions.filter((_, i) => hadIt(table, i) === "Everyone had it.").length;
    const few = own.few.filter((c) => c.card);
    return (
      <div class="column finish" ref={finish}>
        <header class="top"><h1 ref={title} tabIndex={-1}>{own.answered ? <>You had <CountDone text={`${own.had} of ${own.answered}`} /></> : "The round is over"}</h1></header>
        <ErrorNote error={error} />
        <p>{[all ? `Everyone had ${all === round.cards ? "all of them" : `${all} of them`}.` : "", "Your reviews are as they were."].filter(Boolean).join(" ")}</p>
        {own.missed.length > 0 && (
          <section>
            <h2>To look at again</h2>
            <WayCards label="Cards to look at again" cards={own.missed} ways={ways} onLeave={setLeaving} />
          </section>
        )}
        {ways?.mayWrite && few.length > 0 && (
          <section>
            <h2>You had these, and few others did</h2>
            <p class="muted">How do you remember them? The others see it with the answer.</p>
            <WayCards label="Cards few others had" cards={few} ways={ways} ask onLeave={setLeaving} />
          </section>
        )}
        <div class="do"><Button kind="primary" onClick={leave}>Done</Button>{again && <Button onClick={more}>Another round</Button>}</div>
        {leaving?.card && ways && <LeaveWay card={leaving.card} front={leaving.front} ways={ways} onClose={() => setLeaving(null)} onLeft={() => setLeaving(null)} />}
      </div>
    );
  }

  const top = (
    <header class="review-top">
      <IconButton icon="x" label="Leave the round" shortcut="Esc" onClick={leave} />
      <div class="progress">
        {n >= 0 && <><div class="meter" aria-hidden="true"><span style={{ transform: `scaleX(${(n + (round.shown ? 1 : 0)) / round.cards})` }} /></div><span class="num" aria-hidden="true"><Counted text={`${n + 1} of ${round.cards}`} /></span><span class="sr-only">{`Card ${n + 1} of ${round.cards}`}</span></>}
      </div>
      <PresenceStack peers={others} />
    </header>
  );
  if (!card) {
    return (
      <div class="review">
        {top}
        <div class="column first lobby">
          <h1 ref={title} tabIndex={-1}><Words>{name}</Words></h1>
          <p>{`${counted(round.cards, "card")}, the same one for everyone at a time. Choose the answer, then see it together.`}</p>
          <p class="muted">Everyone sees how many had a card, never who. Your reviews stay as they are.</p>
          <p role="status">{others.length ? `${listOf([...others.map((p) => p.name), "you"])} are here.` : met ? "Only you are here so far." : ""}</p>
          {met && !others.length && !!mini.shared && <p class="muted">To bring a teammate in, press their face at the top of Mini.</p>}
          <ErrorNote error={error} />
          <div class="do">{leads ? <Button kind="primary" size="lg" onClick={next}>{others.length ? "Start" : "Start alone"}</Button> : <p class="muted">{starter} starts the round.</p>}</div>
        </div>
      </div>
    );
  }

  const { shown } = round, had = hadIt(table, n);
  return (
    <div class="review">
      <h1 class="sr-only">{`Live round: ${name}`}</h1>
      {top}
      <section class="stage round-stage" ref={stage} key={at} tabIndex={-1} aria-label="Card">
        <div class="side" data-size={card.front.length <= 28 ? "l" : card.front.length <= 120 ? "m" : "s"}><Words lines>{card.front}</Words></div>
      </section>
      <footer class="answers-bar">
        <ErrorNote error={error} />
        <fieldset class="choices" aria-label="Which one is it?">
          {card.choices.map((c, i) => {
            const right = shown && i === card.right, own = i === pick;
            return (
              <button type="button" key={`${at}/${c}`} aria-pressed={own} aria-disabled={shown || rs.readOnly} data-right={right || undefined} data-own={own || undefined} data-out={(shown && !right && !own) || undefined} onClick={() => choose(i)}>
                <Kbd silent>{i + 1}</Kbd><Words lines>{c}</Words>
                {right && <><Icon name="check" size={16} /><span class="sr-only">Right answer</span></>}
              </button>
            );
          })}
        </fieldset>
        <div class="round-line" ref={go}>
          <p role="status" class={shown ? "" : "muted"}>
            {shown ? [pick === undefined ? "" : pick === card.right ? "You had it." : "Not this time.", had].filter(Boolean).join(" ")
              : rs.readOnly ? "You can look here." : pick === undefined && !others.length ? "Choose the answer." : chosenSays(chosen, playing.length)}
          </p>
          {leads ? (shown ? <Button kind="primary" onClick={next}>{n + 1 < round.cards ? "Next card" : "Finish"}</Button> : <Button onClick={() => move({ shown: true })}>Show the answer</Button>)
            : shown && <span class="muted">{`${starter} goes on to the next card.`}</span>}
        </div>
      </footer>
    </div>
  );
}
