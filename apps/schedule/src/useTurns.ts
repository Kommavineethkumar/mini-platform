// Take turns: what is written, in the room of what to talk about, and by whom (turns.ts has the rules, TurnsView.tsx draws).
//
// Whoever may edit the event chooses the people and their order. Whoever leads a date trades it for somebody else's, and either
// of the two can take that back. Somebody who is no longer on the event, or no longer in the workspace, is out from the next date
// on: everyone reads it so at once, and the first Schedule that may write puts it down.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { CollabConflictError, isCollabPermissionError, mini } from "@mini/sdk";
import { samePerson } from "./freeTime";
import { dayKeyOn, type Person, type ScheduleEvent } from "./model";
import type { TalkRoomView } from "./TalkView";
import { NAME_MAX, cut, linkId, type Link, type TalkEntry } from "./talk";
import { countedOn, heldId, nameOf, readTurns, swapId, turnsId, withOrder, type Offer, type Series, type Swap, type Taker, type Turn, type TurnDate, type Turns, type TurnsKept, type TurnsOp } from "./turns";

const PEOPLE = "teamboard.project.people.v1";
/** The people of a workspace change rarely. */
const FRESH = 10 * 60_000;
/** Turning it on does not wait longer than this to hear who is in the workspace. */
const TEAM_MS = 3000;
/** A swap made in this window is looked after for this long: one that somebody else was faster than is said. */
const WATCH_MS = 60_000;
export const LOST = "Someone else changed the turns at the same moment, so your swap does not count. Look at who leads now.";
const MOVED = "The turns changed a moment ago. Look at who leads now, then try again.";
/** The turns are not as they were when the change of them began. */
export class TurnsChanged extends Error { constructor(who: string | null) { super(who ? `${who} changed the turns a moment ago. Yours are still here: save them to use them instead, or cancel to keep what is there.` : "The turns changed a moment ago. Yours are still here: save them to use them instead, or cancel to keep what is there."); } }

export const turnsExplain = (e: unknown): string => (isCollabPermissionError(e) ? "Your role can see whose turn it is, but not change it." : e instanceof Error ? e.message : String(e));

/** Who can change things here: null while that is not known. `ask` answers soon, or with null. */
export interface Team { ids: ReadonlySet<string> | null; ask: () => Promise<ReadonlySet<string> | null> }

export interface TurnsRoom {
  team: Team;
  /** This person may change things here, and it reaches the others now. */
  canWrite: boolean;
  offline: boolean;
  /** This person's role only looks. */
  readOnly: boolean;
  ahead: Turns["ahead"];
  me: Person | null;
  series: (event: string) => Series | null;
  of: (event: string, day: string) => Turn | null;
  offers: (turn: Turn) => Offer[];
  /** This person leads that date. */
  mine: (event: string, day: string) => boolean;
  /** `seq`: the version the choice was made from, 0 when there was none. */
  save: (event: string, people: readonly Person[], seq: number) => Promise<void>;
  /** Answers what turns it on again. */
  stop: (event: string) => Promise<() => Promise<void>>;
  swap: (turn: Turn, offer: Offer) => Promise<void>;
  unswap: (turn: Turn) => Promise<void>;
  /** The swap of this window that somebody else was faster than, and in which series. */
  lost: string | null;
  forget: () => void;
  /** Before one date becomes an event by itself, or with `later` a series with every later date: it keeps its turn. False when there are none, or this could not be written. */
  follow: (from: { event: string; series: ScheduleEvent; at: number }, to: { id: string; value: ScheduleEvent; later: boolean }) => Promise<boolean>;
  /** Before a date that has begun is deleted: its turn was taken. */
  held: (event: string, day: string) => Promise<void>;
}

const readIds = (answer: unknown): string[] => {
  const list = (answer as { people?: unknown } | null)?.people;
  return Array.isArray(list) ? list.flatMap((p: { id?: unknown } | null) => (typeof p?.id === "string" ? [p.id] : [])) : [];
};

export function useTurns({ talk, now, pending }: { talk: TalkRoomView; now: number; /** That event has a change that is not stored yet. */ pending: (event: string) => boolean }): TurnsRoom {
  const { entries, events, names, live } = talk.kept, me = talk.me;
  // Who can change things in this workspace, as the Board lists them. Someone who could when they were chosen and is not there now has left.
  const [team, setTeam] = useState<{ of: string; ids: ReadonlySet<string> } | null>(null);
  const context = mini.context, place = JSON.stringify([context?.account, context?.org, context?.workspace, context?.project, me?.id]);
  const placeNow = useRef(place);
  placeNow.current = place;
  const asked = useRef<{ of: string; at: number; answer: Promise<ReadonlySet<string> | null> } | null>(null);
  const askTeam = (): Promise<ReadonlySet<string> | null> => {
    const had = asked.current;
    if (had?.of === place && Date.now() - had.at < FRESH) return had.answer;
    const answer = (async () => {
      const can = await actionsHere<{ actions?: { id?: string }[] } | null>(mini);
      if (!can?.actions?.some((a) => a.id === PEOPLE)) return null;
      const ids = new Set(readIds(await mini.call(PEOPLE, {}, context ? { context } : {})));
      // A list without this person, who may write here, is not the list of this place.
      if (!me || !ids.has(me.id) || placeNow.current !== place) return null;
      setTeam({ of: place, ids });
      return ids;
    })().catch(() => null);
    asked.current = { of: place, at: Date.now(), answer };
    return answer;
  };
  const askSoon = () => Promise.race([askTeam(), new Promise<null>((go) => { setTimeout(() => go(null), TEAM_MS); })]);
  const ids = team?.of === place ? team.ids : null;
  const left = useMemo(() => (p: Taker) => !!p.team && !!ids && !ids.has(p.id), [ids]);
  const turns = useMemo(() => readTurns(entries, events, { now, left, names }), [entries, events, now, left, names]);
  const knows = live && turns.all.some((s) => s.next && s.people.some((p) => p.team)), hour = Math.floor(now / FRESH);
  useEffect(() => { if (knows) void askTeam(); }, [knows, place, hour]);

  /** The room as it is now, read again at each press. */
  const here = () => {
    const at = talk.kept.at();
    return { ...at, turns: readTurns(at.mine.entries() as TalkEntry[], at.events, { now: Date.now(), left, names }) };
  };
  const current = useRef(here);
  current.current = here;
  const write = (mine: ReturnType<typeof here>["mine"], ops: TurnsOp[]) => mine.batch(ops);
  const versionOf = (s: Series | null) => (s?.kept && !s.kept.pending ? { ifSeq: s.kept.seq } : s?.kept ? {} : { ifSeq: 0 });

  // Somebody who is gone comes out of what is stored, once for each version of it and each of them.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!live || !me) return;
    for (const s of turns.all) {
      const e = events.get(s.event);
      if (s.gone.length === 0 || !s.from || !s.kept || s.kept.pending || !e || pending(s.event)) continue;
      const once = `${place}/${s.event}/${s.kept.seq}/${s.gone.map((p) => p.id).join()}`;
      if (tried.current.has(once)) continue;
      tried.current.add(once);
      try {
        const at = current.current();
        // Refused, somebody else's Schedule was first with the same.
        write(at.mine, [{ op: "set", id: turnsId(s.event), value: withOrder(s, e, s.people, { key: crypto.randomUUID(), name: me.name, now: Date.now(), place: s.from }), ifSeq: s.kept.seq }]).catch(() => {});
      } catch { /* another place by now */ }
    }
  }, [turns, live]);

  // Of two swaps that cross only the first counts, and which that was is known once both have come in.
  const watched = useRef<{ id: string; until: number; gave: TurnDate; got: TurnDate; swap: Swap }[]>([]);
  const [lost, setLost] = useState<string | null>(null);
  useEffect(() => {
    watched.current = watched.current.filter((w) => {
      const entry = entries.find((e) => e.id === w.id);
      if (!entry || entry.pending) return w.until > Date.now();
      const holds = turns.of(w.gave.event, w.gave.day)?.leader?.id === w.swap.to.id && turns.of(w.got.event, w.got.day)?.leader?.id === w.swap.from.id;
      if (holds) return w.until > Date.now();
      setLost(turns.of(w.gave.event, w.gave.day)?.series ?? w.gave.event);
      if (!turns.counts(w.id)) try { write(current.current().mine, [{ op: "del", id: w.id }]).catch(() => { /* it counts for nothing, and goes another time */ }); } catch { /* another place by now */ }
      return false;
    });
  }, [turns]);
  useEffect(() => () => { watched.current = []; setLost(null); }, [place]);

  return {
    team: { ids, ask: askSoon },
    canWrite: live && talk.state === "ready", offline: talk.offline, readOnly: talk.readOnly, ahead: turns.ahead, me,
    series: turns.series, of: turns.of, offers: turns.offers,
    mine: (event, day) => { const t = turns.of(event, day); return !!me && !!t?.leader && !t.absent && samePerson(t.leader, me); },
    save: async (event, people, seq) => {
      here();
      const known = await askSoon();
      const at = current.current(), s = at.turns.series(event), e = at.events.get(event);
      if (!s?.from || !e) throw new Error("There is no date left to take turns on.");
      if ((s.kept?.seq ?? 0) !== seq) throw new TurnsChanged(s.kept ? nameOf(s.kept.value) : null);
      const value = withOrder(s, e, people.map((p) => ({ id: p.id, name: p.name, ...(known?.has(p.id) ? { team: true as const } : {}) })), { key: crypto.randomUUID(), name: at.self.name, now: Date.now(), place: s.from });
      try { await at.mine.update(turnsId(event), value, versionOf(s)); }
      catch (err) {
        if (!(err instanceof CollabConflictError)) throw err;
        const theirs = current.current().turns.series(event)?.kept;
        throw new TurnsChanged(theirs ? nameOf(theirs.value) : null);
      }
    },
    stop: async (event) => {
      const at = here(), id = turnsId(event), s = at.turns.series(event), value = at.mine.get(id)?.value as TurnsKept | undefined;
      if (!s?.kept || !value) return async () => {};
      try { await write(at.mine, [{ op: "del", id, ...versionOf(s) }]); }
      catch (err) { throw err instanceof CollabConflictError ? new Error(MOVED) : err; }
      return async () => {
        const back = current.current();
        if (back.mine !== at.mine) throw new Error("This schedule changed. Open the event again.");
        // Never over what somebody chose since.
        if (back.mine.get(id)) throw new Error("Someone chose the turns again a moment ago, so those stay.");
        await back.mine.update(id, value, { ifSeq: 0 });
      };
    },
    swap: async (turn, offer) => {
      const at = here(), is = at.turns.of(turn.date.event, turn.date.day), who = is?.leader;
      const still = is && who && is.key === turn.key && is.n === turn.n && who.id === turn.leader?.id ? at.turns.offers(is).find((x) => x.person.id === offer.person.id && x.turn === offer.turn && x.date.day === offer.date.day) : null;
      if (!is || !who || !still) throw new Error(MOVED);
      const person = (p: Person): Person => ({ id: p.id, name: cut(p.name, NAME_MAX) }), id = swapId(crypto.randomUUID(), at.self.id);
      const swap: Swap = { turns: is.key, a: is.n, b: still.turn, from: person(who), to: person(still.person), name: cut(at.self.name, NAME_MAX), at: Date.now() };
      setLost(null);
      watched.current.push({ id, until: Date.now() + WATCH_MS, gave: is.date, got: still.date, swap });
      try { await write(at.mine, [{ op: "set", id, value: swap }]); }
      catch (err) { watched.current = watched.current.filter((w) => w.id !== id); throw err; }
    },
    unswap: async (turn) => {
      const swap = turn.swap, at = here();
      // The other one took it back first: it is as this press wanted it.
      if (!swap || !at.mine.get(swap.id)) return;
      if (at.turns.of(turn.date.event, turn.date.day)?.swap?.id !== swap.id || !at.turns.of(turn.date.event, turn.date.day)?.swap?.undo) throw new Error(MOVED);
      watched.current = watched.current.filter((w) => w.id !== swap.id);
      try { await write(at.mine, [{ op: "del", id: swap.id, ...(swap.pending ? {} : { ifSeq: swap.seq }) }]); }
      catch (err) { if (current.current().mine.get(swap.id)) throw err; }
    },
    lost, forget: () => setLost(null),
    follow: async (from, to) => {
      if (talk.state !== "ready" || talk.readOnly || !turns.series(from.event)?.kept) return false;
      const at = here(), start = from.at, link: Link = { event: from.event, start, of: from.series.start, ...(to.later ? { onwards: true as const } : {}) };
      const goesOn = to.later && (to.value.repeat ?? "none") !== "none" ? countedOn(at.turns, { event: from.event, series: from.series, day: dayKeyOn(from.series, start) }, to.value.start, crypto.randomUUID()) : null;
      await write(at.mine, [{ op: "set", id: linkId(to.id), value: link }, ...(goesOn ? [{ op: "set" as const, id: turnsId(to.id), value: goesOn, ifSeq: 0 }] : [])]);
      return true;
    },
    held: async (event, day) => {
      if (talk.state !== "ready" || talk.readOnly) return;
      const at = here(), turn = at.turns.of(event, day), e = at.events.get(event), single = at.turns.alone(event);
      if (!turn || turn.ahead || !e) return;
      const place = single?.place ?? { event, start: turn.date.start, of: e.start };
      await write(at.mine, [{ op: "set", id: heldId(place.event, place.start), value: place }]);
    },
  };
}
