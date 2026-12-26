// "Make tasks…" (WhatNext.tsx, and the bar over selected cards, PickedBar.tsx): the session's cards, each ticked, on a sheet like the
// one a new session is offered on (StartOffer.tsx). With the Board installed its main button makes them there at once, one after another
// (taskRun.ts), each linked to its card as one card's own dialog does it (CardTask.tsx), and for whom and when the card says unless the
// person changes it; a card that has a task already is not offered again. Send to… hands their words to any other app, and is all there is without the Board.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon, IconButton, LinkButton, Select, Spinner } from "@mini/kit";
import { OPEN_ITS_TASK, takenWords, whoOptions, type BoardMaking, type TaskAsk, type TaskPerson } from "./CardTask";
import type { NextCard } from "./nextJobs";
import { Picks } from "./StartOffer";
import { endWords, makeLabel, progressWords, runTasks, type RowState } from "./taskRun";
import { addressOf, dayOf, dayWords, dueLong } from "./whoWhen";

const willBecome = (n: number, all: number): string => (n === 0 ? "Pick at least one card." : n === 1 ? "1 card will become a task." : n === all ? `All ${all} cards will become tasks.` : `${n} of ${all} cards will become tasks.`);

/** What the sheet knows of the Board: how to make a task there, and where the cards of the last press are. */
interface BoardSide {
  making: BoardMaking;
  rows: ReadonlyMap<string, RowState>; running: boolean;
  /** What came of the last press, until something else is ticked. */
  ended: string | null; settle(): void;
  /** Whom the person picked, by card: nobody is "". */
  who: ReadonlyMap<string, string>; setWho(card: string, id: string): void;
  /** Cards whose day is left out. */
  noDay: ReadonlySet<string>; dropDay(card: string): void;
  make(cards: readonly NextCard[], ask: (card: string) => TaskAsk): void;
}
type People = readonly TaskPerson[] | "loading" | "failed";

export function MakeTasks({ cards, board, onSend, onClose }: {
  cards: readonly NextCard[];
  /** Absent without the Board, or where this person can make nothing. */
  board?: BoardSide;
  /** Sends the picked ones; true once they were taken, and the sheet closes. */
  onSend: (picked: readonly NextCard[]) => Promise<boolean>;
  onClose: () => void;
}) {
  // By card, so a teammate's change while the sheet is open keeps what this person picked.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const [people, setPeople] = useState<People>("loading");
  const load = () => {
    if (!board || board.making.where === null) return;
    setPeople("loading");
    board.making.people().then((list) => { if (here.current) setPeople(list); }, () => { if (here.current) setPeople("failed"); });
  };
  const shared = !!board && board.making.where !== null;
  useEffect(() => { here.current = true; load(); }, [shared]);
  /** Who does it: whom the person picked, else whom the card says, once the people here are known. */
  const whoOf = (card: string): TaskPerson | null => {
    if (!board || !Array.isArray(people)) return null;
    const id = board.who.get(card);
    return id === undefined ? board.making.says(card).who(people) : people.find((p) => p.id === id) ?? null;
  };
  const dayFor = (card: string): string | null => (board && !board.noDay.has(card) ? board.making.says(card).due : null);
  const askOf = (card: string): TaskAsk => {
    const who = whoOf(card), due = dayFor(card);
    return { ...(who ? { to: addressOf(who.id), owner: { id: who.id, name: who.name } } : board?.who.has(card) ? { owner: null } : {}), ...(due ? { due } : {}) };
  };
  const running = !!board?.running, state = (c: NextCard) => board?.rows.get(c.id), link = (c: NextCard) => board?.making.taskOf(c.id);
  // The ones just made stay in the list with their tick until all are through; then they stand with the others that have a task.
  const has = (c: NextCard) => link(c)?.state === "made" && !(running && state(c));
  const there = cards.filter(has), rest = cards.filter((c) => !has(c) && (running || state(c)?.is !== "made"));
  /** Somebody is making one from it at this moment. */
  const held = (c: NextCard) => !(running && state(c)) && link(c)?.state === "making";
  const isOn = (c: NextCard) => (running ? state(c) !== undefined : !held(c) && (changed.get(c.id) ?? (state(c)?.is === "refused" || c.on)));
  const picked = rest.filter(isOn);
  const pick = (c: NextCard | undefined, v: boolean) => { if (c) { setChanged((was) => new Map(was).set(c.id, v)); board?.settle(); } };
  const send = async () => {
    if (busy || running || !picked.length) return;
    setBusy(true);
    const ok = await onSend(picked);
    if (!here.current) return;
    setBusy(false);
    if (ok) onClose();
  };
  const where = board?.making.where, all = rest.length === 0;
  const again = !running && picked.length > 0 && picked.every((c) => state(c)?.is === "refused");
  return (
    <Dialog title="Make tasks" sub={!board || all ? undefined : where === null ? "They go on your own Board, on this device." : `They go on the Board in ${where}, where everyone can see them.`} class="creative-offer" width={board && where !== null ? 560 : 480} onClose={onClose}
      footer={<>
        <span class="grow" />
        <Button onClick={onClose}>{all || running ? "Close" : "Cancel"}</Button>
        {!all && <Button kind={board ? undefined : "primary"} icon="send" disabled={!picked.length || busy || running} onClick={() => { void send(); }}>Send to…</Button>}
        {/* Busy and not disabled, so the keyboard stays on it for a second try. */}
        {!all && board && <Button kind="primary" busy={running} disabled={!picked.length || busy} onClick={() => { if (!running) board.make(picked, askOf); }}>{running ? "Making…" : again ? "Try again" : makeLabel(picked.length)}</Button>}
      </>}>
      <div class="offer">
        {!board ? <Picks legend="Cards" cards={cards.map((c) => c.text)} picked={cards.map(isOn)} say={willBecome} onPick={(i, v) => pick(cards[i], v)} /> : <>
          {all ? <p class="offer-count" role="status">{cards.length === 1 ? "This card is already on the Board." : "Every card here is already on the Board."}</p>
            : <BoardRows cards={rest} board={board} isOn={isOn} held={held} count={picked.length} onPick={pick} people={people} load={load} whoOf={whoOf} dayFor={dayFor} />}
          {there.length > 0 && (
            <section class="offer-there" aria-labelledby="offer-there">
              <h3 id="offer-there" class="offer-label">Already on the Board</h3>
              <ul class="offer-list">
                {there.map((c) => { const l = link(c); return l?.state !== "made" ? null : (
                  <li key={c.id}>
                    <button type="button" class="offer-there-row" title={OPEN_ITS_TASK} onClick={() => { onClose(); board.making.open(l.task); }}>
                      <span class="ell">{c.text}</span><span class="muted">{board.making.standsAt(c.id)}</span>
                    </button>
                    {state(c)?.is === "taken" && <p class="muted offer-count">{takenWords(l, board.making.me)}</p>}
                  </li>
                ); })}
              </ul>
            </section>
          )}
        </>}
      </div>
    </Dialog>
  );
}

/** The cards that can become tasks: each ticked or not, with its day and who does it beside a ticked one, and where it is while they are made. */
function BoardRows({ cards, board, isOn, held, count, onPick, people, load, whoOf, dayFor }: {
  cards: readonly NextCard[]; board: BoardSide; isOn: (c: NextCard) => boolean; held: (c: NextCard) => boolean; count: number; onPick: (c: NextCard, v: boolean) => void;
  people: People; load(): void; whoOf(card: string): TaskPerson | null; dayFor(card: string): string | null;
}) {
  const { making, rows, running, ended } = board, shared = making.where !== null, today = dayOf(Date.now());
  const options = whoOptions(Array.isArray(people) ? people : [], making.me);
  const told = cards.some((c) => { const who = isOn(c) ? whoOf(c.id) : null; return who !== null && who.id !== making.me; });
  return (
    // biome-ignore lint/a11y/useSemanticElements: no fieldset here either (StartOffer.tsx, Picks): WebKit counts a legend's line twice in the height of one laid out as a column.
    <div role="group" aria-labelledby="offer-cards-named" class="offer-cards">
      <span id="offer-cards-named" class="offer-label">Cards</span>
      {/* Seen and not said while they are made: a screen reader hears the end, once. */}
      {running && <p class="muted offer-count">{progressWords(rows)}</p>}
      <p class="muted offer-count" role="status">{running ? "" : ended ?? willBecome(count, cards.length)}</p>
      <ul class="offer-list">
        {cards.map((c) => {
          const r = rows.get(c.id), l = held(c) ? making.taskOf(c.id) : undefined, on = isOn(c);
          const why = l ? takenWords(l, making.me) : r?.is === "refused" ? r.why : null, day = on && !running ? dayFor(c.id) : null;
          return (
            <li key={c.id} class="offer-task">
              <Checkbox label={c.text} sub={why ?? undefined} checked={on} disabled={running || !!l} onChange={(v) => onPick(c, v)} />
              {day && <span class="offer-task-day">{dayWords(day, today)}<IconButton icon="x" size={12} label={`Leave out ${dueLong(day)}`} onClick={(e) => {
                // The keyboard stays on the row.
                (e.currentTarget as HTMLElement).closest("li")?.querySelector("input")?.focus();
                board.dropDay(c.id);
              }} /></span>}
              {running ? (r?.is === "made" || r?.is === "making") && <span class="offer-task-is" data-made={r.is === "made" ? "" : undefined}>{r.is === "made" ? <><Icon name="check" size={12} />Added</> : <><Spinner size={12} label="" />Making…</>}</span>
                : shared && on && <Select ariaLabel={`Who does “${c.text}”`} value={whoOf(c.id)?.id ?? ""} options={options} disabled={!Array.isArray(people)} onChange={(v) => board.setWho(c.id, v)} />}
            </li>
          );
        })}
      </ul>
      {people === "failed" && <p class="muted offer-count" role="status">The people here could not be read. You can still make the tasks, for nobody yet. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
      {shared && told && <p class="muted offer-count">Whoever you pick will be told it is theirs.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ the session

interface Run { room: object | null; rows: ReadonlyMap<string, RowState>; on: boolean; ended: string | null; who: ReadonlyMap<string, string>; noDay: ReadonlySet<string> }
const idle = (room: object | null): Run => ({ room, rows: new Map(), on: false, ended: null, who: new Map(), noDay: new Set() });

/** The sheet and what it is making. The making belongs to the session and not to the sheet, so closing the sheet stops nothing. */
export function useMakeTasks(o: {
  room: object | null; making: BoardMaking | null;
  /** What What next offers, and only the cards selected on the board. */
  all: readonly NextCard[]; pick: (ids: ReadonlySet<string>) => readonly NextCard[];
  send: (picked: readonly NextCard[]) => Promise<boolean>;
  /** Said to a screen reader; a failure shown at the top of the session. */
  said(text: string): void; failed(text: string): void;
}): { open: (ids?: ReadonlySet<string>) => void; sheet: preact.ComponentChild } {
  const { room, making } = o;
  const [asked, setAsked] = useState<{ room: object | null; ids: ReadonlySet<string> | null } | null>(null);
  const [held, setRun] = useState<Run>(() => idle(room)), run = held.room === room ? held : idle(room);
  const now = useRef({ ...o, asked }), going = useRef<object | null>(null), alive = useRef(true);
  now.current = { ...o, asked };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const put = (of: object | null, change: (was: Run) => Partial<Run>) => setRun((was) => { const from = was.room === of ? was : idle(of); return { ...from, ...change(from) }; });
  // What failed is still there to try again the next time it is opened, with its reason and without the day that was left out.
  const open = useCallback((ids?: ReadonlySet<string>) => {
    const at = now.current.room;
    if (going.current !== at) put(at, (was) => ({ rows: new Map([...was.rows].filter(([, r]) => r.is === "refused")), noDay: new Set([...was.noDay].filter((c) => was.rows.get(c)?.is === "refused")), ended: null }));
    setAsked({ room: at, ids: ids ?? null });
  }, []);
  const close = () => setAsked(null);

  const make = async (cards: readonly NextCard[], askOf: (card: string) => TaskAsk) => {
    if (!making || !room || going.current === room || !cards.length) return;
    going.current = room;
    // As the sheet shows them at this moment.
    const from = asked, asks = new Map(cards.map((c) => [c.id, askOf(c.id)]));
    put(room, () => ({ rows: new Map(cards.map((c) => [c.id, { is: "waiting" as const }])), on: true, ended: null }));
    const end = await runTasks(cards, (card) => making.make(card, asks.get(card) ?? {}), (card, is) => put(room, (was) => {
      const rows = new Map(was.rows);
      if (is) rows.set(card, is); else rows.delete(card);
      return { rows };
    }), () => alive.current && now.current.room === room);
    if (going.current === room) going.current = null;
    if (!end) return;
    const left = end.taken + end.refused.length > 0, sheet = now.current.asked;
    put(room, () => ({ on: false, ended: endWords(end) || null }));
    // Told once: on the sheet while it is open and has more to do, else in the session.
    if (left) { if (!sheet) now.current.failed(endWords(end, true)); }
    else if (end.made > 0 && (!sheet || sheet === from)) { close(); now.current.said(endWords(end)); }
  };

  const cards = !asked || asked.room !== room ? [] : asked.ids ? o.pick(asked.ids) : o.all;
  const board: BoardSide | undefined = making ? {
    making, rows: run.rows, running: run.on, ended: run.ended, who: run.who, noDay: run.noDay,
    settle: () => { if (run.ended) put(room, () => ({ ended: null })); },
    setWho: (card, id) => put(room, (was) => ({ who: new Map(was.who).set(card, id) })),
    dropDay: (card) => put(room, (was) => ({ noDay: new Set(was.noDay).add(card) })),
    make: (picked, askOf) => { void make(picked, askOf); },
  } : undefined;
  return { open, sheet: cards.length > 0 ? <MakeTasks cards={cards} board={board} onSend={o.send} onClose={close} /> : null };
}
