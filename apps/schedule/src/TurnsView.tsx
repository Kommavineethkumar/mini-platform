// Take turns, in the dialog of a repeating shared event: who leads this date, a trade of it for somebody else's, and who takes
// turns in which order (turns.ts has the rules, useTurns.ts writes). Off, it is one quiet button for whoever may edit the event.
// A viewer reads who leads and has nothing to press.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, ErrorNote, Icon, MenuItem, Popover } from "@mini/kit";
import type { Away } from "./away";
import { samePerson } from "./freeTime";
import { OWN_ESCAPE } from "./EditLine";
import type { Person, ScheduleEvent } from "./model";
import { RowMenu } from "./OutcomeRows";
import { TAKERS_MAX, nameOf, namesSaid, onDay, type Offer, type Turn } from "./turns";
import { LOST, TurnsChanged, turnsExplain, type TurnsRoom } from "./useTurns";

const MENU_WIDTH = 240;

interface Row { person: Person; on: boolean }
interface Choice { /** The version it was made from. */ seq: number; rows: Row[] }

/** The people of the event, each once; those who take turns now first, in their order. */
function rowsOf(event: ScheduleEvent, taking: readonly Person[], started: boolean): Row[] {
  const rest = [event.host, ...event.attendees].filter((p, i, all) => all.findIndex((q) => samePerson(p, q)) === i && !taking.some((q) => samePerson(p, q)));
  return [...taking.map((person) => ({ person, on: true })), ...rest.map((person, i) => ({ person, on: !started && i < TAKERS_MAX }))];
}

/** Who takes turns, in which order: the first leads the next date. */
function TurnsForm({ rows, me, dates, started, busy, canSave, offline, onRows, onSave, onStop, onClose }: {
  rows: Row[]; me: Person | null; /** The next dates, one for each who could be ticked. */ dates: readonly { start: number }[]; started: boolean; busy: boolean; canSave: boolean; offline: boolean;
  onRows: (rows: Row[]) => void; onSave: () => void; onStop: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLFieldSetElement>(null), wanted = useRef<string | null>(null);
  const [said, setSaid] = useState("");
  const rowOf = (id: string) => [...(box.current?.querySelectorAll<HTMLElement>("[data-person]") ?? [])].find((r) => r.dataset.person === id);
  useLayoutEffect(() => { box.current?.querySelector<HTMLElement>("input")?.focus(); }, []);
  // A row that moves takes the focus along.
  useLayoutEffect(() => { const id = wanted.current; if (id) { wanted.current = null; rowOf(id)?.querySelector<HTMLElement>("input")?.focus(); } });
  const on = rows.filter((r) => r.on);
  const move = (row: Row, by: number) => {
    const at = on.indexOf(row), to = by === -Infinity ? 0 : at + by;
    if (at < 0 || to < 0 || to >= on.length || to === at) return;
    const next = on.filter((r) => r !== row);
    next.splice(to, 0, row);
    wanted.current = row.person.id;
    setSaid(`${me && samePerson(row.person, me) ? "You are" : `${nameOf(row.person)} is`} now ${to + 1} of ${on.length}.`);
    onRows([...next, ...rows.filter((r) => !r.on)]);
  };
  const tick = (row: Row, take: boolean) => {
    const rest = rows.filter((r) => r !== row), changed = { ...row, on: take };
    wanted.current = row.person.id;
    // Whoever is added comes last, and whoever is taken out goes under those who stay.
    onRows([...rest.filter((r) => r.on), changed, ...rest.filter((r) => !r.on)]);
  };
  const enough = on.length >= 2;
  return (
    <fieldset ref={box} class="talk-add" aria-label="Who takes turns" {...{ [OWN_ESCAPE]: "" }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <p class="who-say">Each date is led by the next person in this order.{started ? " Dates that have begun stay as they are." : ""}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" class="talk-list" aria-label="People on this event">
        {rows.map((row) => {
          const { person } = row, at = on.indexOf(row), mine = !!me && samePerson(person, me), name = mine ? "You" : nameOf(person), first = at < 0 ? undefined : dates[at];
          return (
            <li key={person.id} data-person={person.id} class="talk-row"
              onKeyDown={(e) => {
                if (at < 0 || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                move(row, e.key === "ArrowUp" ? -1 : 1);
              }}>
              <div class="talk-point">
                <Checkbox checked={row.on} disabled={!row.on && on.length >= TAKERS_MAX} onChange={(take) => tick(row, take)}
                  label={<><bdi>{name}</bdi>{first && <span class="who-more"> · {at === 0 ? `next, ${onDay(first.start)}` : onDay(first.start)}</span>}</>} />
              </div>
              {at >= 0 && on.length > 1 && <RowMenu label={`Move ${mine ? "yourself" : nameOf(person)}`} name="Where in the order" groups={[[
                ...(at > 1 ? [{ icon: "up", words: "Lead next", run: () => move(row, -Infinity) }] : []),
                ...(at > 0 ? [{ icon: "up", words: "Move up", run: () => move(row, -1), shortcut: "Alt+ArrowUp" }] : []),
                ...(at < on.length - 1 ? [{ icon: "down", words: "Move down", run: () => move(row, 1), shortcut: "Alt+ArrowDown" }] : []),
              ]]} />}
            </li>
          );
        })}
      </ul>
      {on.length >= TAKERS_MAX && <p class="who-say">Up to {TAKERS_MAX} people can take turns.</p>}
      <div class="talk-foot">
        <Button size="sm" disabled={!enough || !canSave || busy} onClick={onSave}>{started ? "Save the order" : "Start taking turns"}</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
        {started && <Button size="sm" kind="ghost" disabled={!canSave || busy} onClick={onStop}>Stop taking turns</Button>}
      </div>
      <p class="who-say">{offline ? OFFLINE : enough ? "Everyone here sees who leads each date." : "Choose at least two people."}</p>
      <p class="sr-only" role="status">{said}</p>
    </fieldset>
  );
}

const OFFLINE = "You are offline. The turns can be changed when you are back online.";

/** "Swap with Ben" where there is one other person, a menu of them where there are more. Each says the date that comes in return. */
function SwapWith({ offers, busy, onSwap }: { offers: Offer[]; busy: boolean; onSwap: (offer: Offer) => void }) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const [one] = offers;
  if (!one) return null;
  if (offers.length === 1) return <Button size="sm" kind="ghost" class="turns-swap" disabled={busy} onClick={() => onSwap(one)}>Swap with {nameOf(one.person)} for {onDay(one.date.start)}</Button>;
  return (
    <>
      <Button size="sm" kind="ghost" class="turns-swap" disabled={busy} haspopup="menu" expanded={!!open} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setOpen(open ? null : { x: Math.max(8, r.left), y: r.bottom + 4 });
      }}>Swap with…</Button>
      {open && (
        <Popover x={open.x} y={open.y} width={MENU_WIDTH} label="Swap this date for theirs" onClose={() => setOpen(null)}>
          {offers.map((x) => <MenuItem key={x.person.id} icon="users" sub={onDay(x.date.start)} onClick={() => { setOpen(null); onSwap(x); }}>{nameOf(x.person)}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

export interface TurnsAboutProps {
  turns: TurnsRoom;
  /** The event as it is stored, and which of its dates is open. */
  id: string; event: ScheduleEvent; day: string;
  /** That date is over. */
  over: boolean;
  /** Whether somebody said they are away on the day of an instant (away.ts). */
  awayAt?: (person: Person, at: number) => Away | null;
}

export function TurnsAbout({ turns, id, event, day, over, awayAt }: TurnsAboutProps) {
  const root = useRef<HTMLElement>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; shown?: boolean; undo?: () => Promise<void> } | null>(null);
  const [busy, setBusy] = useState(false);
  const going = useRef(false), alive = useRef(true), wanted = useRef<string[] | null>(null), pressed = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // What was pressed or typed since the press that is being worked on: then the focus is where it was meant to be.
  const acts = useRef(0), actsThen = useRef(0);
  useEffect(() => {
    const act = () => { acts.current++; };
    document.addEventListener("pointerdown", act, true);
    document.addEventListener("keydown", act, true);
    return () => { document.removeEventListener("pointerdown", act, true); document.removeEventListener("keydown", act, true); };
  }, []);
  // Focus goes to what took the place of the pressed button, never into nothing.
  useLayoutEffect(() => {
    if (busy) return;
    const was = pressed.current, on = document.activeElement, nowhere = !on || on === document.body;
    pressed.current = null;
    if (wanted.current) {
      const to = wanted.current.map((q) => root.current?.querySelector<HTMLElement>(q)).find((el) => el);
      wanted.current = null;
      if (nowhere || acts.current === actsThen.current || root.current?.contains(on)) (to ?? root.current)?.focus();
    // A button that was off while it worked let go of the focus.
    } else if (was?.isConnected && nowhere) was.focus();
  });

  const { me } = turns, series = turns.series(id), kept = series?.kept ?? null, turn = turns.of(id, day), repeats = (event.repeat ?? "none") !== "none";
  const isMe = (p: Person | null | undefined): boolean => !!p && !!me && samePerson(p, me);
  const lost = !!series && turns.lost === series.event;
  const people = rowsOf(event, [], false).length;
  // From one date that was changed alone the order of the others is not in sight, so it is changed from one of those.
  const canChoose = turns.canWrite && repeats && !!series?.next && !over && (!!kept || people >= 2);

  const run = async (work: () => Promise<void>, failed: string) => {
    if (going.current) return;
    going.current = true;
    pressed.current = document.activeElement as HTMLElement | null;
    actsThen.current = acts.current;
    setBusy(true); setProblem(null); setSaid(null); turns.forget();
    try { await work(); }
    catch (e) { if (alive.current) setProblem(`${failed} ${turnsExplain(e)}`); }
    finally { going.current = false; if (alive.current) setBusy(false); }
  };
  const open = () => { setProblem(null); setSaid(null); turns.forget(); setChoice({ seq: kept?.seq ?? 0, rows: rowsOf(event, series?.people ?? [], !!kept) }); };
  const close = () => { actsThen.current = acts.current; wanted.current = [".turns-change"]; setProblem(null); setChoice(null); };
  const save = () => {
    if (!choice) return;
    const chosen = choice.rows.filter((r) => r.on).map((r) => r.person);
    void run(async () => {
      try { await turns.save(id, chosen, choice.seq); }
      // The next press is made knowing it. What is there now is under it.
      catch (e) { if (e instanceof TurnsChanged && alive.current) setChoice((c) => c && { ...c, seq: turnsNow.current.series(id)?.kept?.seq ?? 0 }); throw e; }
      if (!alive.current) return;
      wanted.current = [".turns-change"];
      setChoice(null);
      setSaid({ text: `${kept ? "Saved" : "Started"}. ${namesSaid(chosen.map((p) => (isMe(p) ? { ...p, name: "You" } : p)))} take turns.`, shown: true });
    }, "The turns were not saved.");
  };
  const turnsNow = useRef(turns);
  turnsNow.current = turns;
  const stop = () => void run(async () => {
    const undo = await turns.stop(id);
    if (!alive.current) return;
    wanted.current = [".turns-change"];
    setChoice(null);
    setSaid({ text: "Nobody takes turns any more.", shown: true, undo });
  }, "The turns were not stopped.");
  const swap = (t: Turn) => (offer: Offer) => void run(async () => {
    await turns.swap(t, offer);
    wanted.current = [".turns-back", ".turns-change"];
    if (alive.current) setSaid({ text: `Swapped. ${nameOf(offer.person)} leads ${onDay(t.date.start)}, and you lead ${onDay(offer.date.start)}.` });
  }, "Nothing was swapped.");
  const unswap = (t: Turn) => void run(async () => {
    await turns.unswap(t);
    wanted.current = [".turns-swap", ".turns-change"];
    if (alive.current) setSaid({ text: "The swap was taken back." });
  }, "The swap was not taken back.");

  if (!kept && !choice && !canChoose && !said && !problem) return null;

  const leader = turn?.leader, mine = isMe(leader), name = leader ? nameOf(leader) : "";
  const now = !kept ? null
    : !turn ? series?.begins && !over ? `Taking turns begins ${onDay(series.begins.start)}` : null
    : !leader ? over ? null : "Nobody is left to take turns, so nobody leads this one"
    : turn.absent ? `${over ? "It was" : "It is"} ${mine ? "your" : `${name}’s`} turn, but ${mine ? "you are" : `${name} is`} not on this event, so nobody ${over ? "led" : "leads"} it`
    : mine ? `You ${over ? "led" : "lead"} this one` : `${name} ${over ? "led" : "leads"}`;
  const traded = turn?.swap && leader ? turn.swap : null;
  const partner = traded && leader ? (traded.from.id === leader.id ? traded.to : traded.from) : null;
  // The other date can have gone on to somebody else since.
  const their = traded?.other && partner && turns.of(traded.other.event, traded.other.day)?.leader?.id === partner.id ? onDay(traded.other.start) : null;
  const tradedSaid = !partner ? null : isMe(partner) ? `Swapped with you${their ? `: you lead ${their}` : ""}.` : `Swapped with ${nameOf(partner)}${their ? `, who leads ${their}` : ""}.`;
  const canUndo = !!turn && !!traded?.undo && turns.canWrite && (isMe(traded.from) || isMe(traded.to));
  const could = turn && mine && turn.ahead && !turn.absent && turns.canWrite && series?.gone.length === 0 ? turns.offers(turn) : [];
  // A trade that puts one of the two on a day they are away helps nobody.
  const offers = !awayAt || !turn || !leader ? could : could.filter((x) => !awayAt(x.person, turn.date.start) && !awayAt(leader, x.date.start));
  const out = turn && leader && !turn.absent && !over ? awayAt?.(leader, turn.date.start) ?? null : null;
  const outSaid = !out || !leader ? null
    : mine ? `You are away that day.${offers.length > 0 ? " Swap it with somebody who is here:" : could.length > 0 ? " Everyone who could swap is away on one of the two days." : ""}`
    : `${name} is away that day.${turn?.ahead && !turns.readOnly ? ` ${name} can swap it with somebody else.` : ""}`;
  const alone = kept && !over && series?.next && series.people.length === 1 ? series.people[0] : null;
  if (kept && !now && !choice && !canChoose && !said && !problem && !lost) return null;
  return (
    <section ref={root} class="who turns" aria-label="Who leads" tabIndex={-1}>
      {now && <p class="turns-now"><bdi>{now}</bdi></p>}
      {outSaid && <p class="turns-away"><Icon name="info" size={12} /><span><bdi>{outSaid}</bdi></span></p>}
      {tradedSaid && <p class="who-say"><bdi>{tradedSaid}</bdi></p>}
      {alone && <p class="who-say"><bdi>{isMe(alone) ? "You are" : `${nameOf(alone)} is`}</bdi> the only one left taking turns.</p>}
      {choice ? (
        <TurnsForm rows={choice.rows} me={me} dates={turns.ahead(id, TAKERS_MAX)} started={!!kept} busy={busy} canSave={canChoose} offline={turns.offline}
          onRows={(rows) => setChoice((c) => c && { ...c, rows })} onSave={save} onStop={stop} onClose={close} />
      ) : (canUndo || offers.length > 0 || canChoose) && (
        <div class="talk-quiet">
          {turn && offers.length > 0 && <SwapWith offers={offers} busy={busy} onSwap={swap(turn)} />}
          {turn && canUndo && <Button size="sm" kind="ghost" class="turns-back" disabled={busy} onClick={() => unswap(turn)}>Undo the swap</Button>}
          {canChoose && <Button size="sm" kind="ghost" icon={kept ? undefined : "users"} class="turns-change" disabled={busy} onClick={open}>{kept ? "Change who takes turns" : "Take turns leading"}</Button>}
        </div>
      )}
      {kept && turns.offline && !turns.readOnly && !choice && !over && <p class="who-say">{OFFLINE}</p>}
      {lost && !problem && <ErrorNote error={LOST} />}
      {problem && <ErrorNote error={problem} />}
      <div class={said?.shown ? "talk-said" : "sr-only"}>
        <p class="who-say" role="status">{lost ? "" : said?.text ?? ""}</p>
        {said?.undo && <Button size="sm" kind="ghost" disabled={busy} onClick={() => { const { undo } = said; if (undo) void run(async () => { await undo(); wanted.current = [".turns-change"]; if (alive.current) setSaid({ text: "Undone." }); }, "This could not be undone."); }}>Undo</Button>}
      </div>
    </section>
  );
}
