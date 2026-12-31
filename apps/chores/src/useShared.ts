// The shared chores of the team workspace or project in front (shared.ts has the rules), and every change to them. In a personal
// workspace nothing is opened.
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { nameTaken, newChore, parseLater, parseNote, parsePast, problem, putOffTo, withFields, type ChoreFields, type PutOffBy } from "./core";
import {
  awayId, awayOf, awayTimes, checkRoom, doneAgain, doneId, doneOps, entryProblem, factsBack, factsId, factsOf, factsSince, goneOps, handId, keyOf, myName, noteId, onItId, outWith, partners, partsId, readParts, readShared, ROOM, thanksId, turnId, unknownOf,
  type Away, type AwayValue, type DoneValue, type FactsValue, type PartsValue, type Person, type SharedChore, type SharedEntry, type SharedOp, type SharedValue, type TurnValue,
} from "./shared";
import { told } from "./told";
import { placeName, useTeamRoom } from "./useTeamRoom";

export type Back = () => Promise<void>;
/** What comes along of a chore that was a person's own: the days it was done, and the day it was put off to. */
export interface Past { days: readonly string[]; putOff?: string }
/** `parts`: one on each line. */
export type SharedFields = ChoreFields & { parts?: string };
export interface Shared {
  /** Whose list it is: a workspace or a project. */
  listKey: string;
  /** The workspace's or project's name. */
  place: string;
  me: Person;
  /** Null until the Portal, or what this device kept, has answered. */
  list: SharedChore[] | null;
  /** What the list is read from, to look further ahead than today. */
  entries: readonly SharedEntry[];
  /** Taken off the list in the last 30 days. */
  gone: { id: string; name: string; on: string }[];
  mayWrite: boolean;
  /** The room can take a chore that is about to leave its own list. */
  live: boolean;
  offline: boolean;
  unreachable: boolean;
  /** Each answers with the way to take it back. */
  add(fields: SharedFields & { lastDone?: unknown }): Promise<{ id: string; name: string; back: Back }>;
  /** Several in one go: all of them or none. */
  addMany(all: readonly (ChoreFields & { past?: Past })[]): Promise<{ ids: string[]; back: Back }>;
  /** Changes the fields given, and leaves the others as they are now. `c` is the chore as the person saw it when they began: a field that somebody else changed since is not written over. */
  edit(c: SharedChore, fields: SharedFields): Promise<Back>;
  putOff(c: SharedChore, by: PutOffBy | { to: string } | null): Promise<Back>;
  /** Due for nobody until someone turns it on again. */
  pause(c: SharedChore, yes: boolean): Promise<Back>;
  done(c: SharedChore, day?: string, note?: string): Promise<Back>;
  /** Ticks or unticks a part this person did. With the last part the chore is done: only then there is something to take back. */
  tick(c: SharedChore, part: string, yes: boolean): Promise<Back | undefined>;
  /** Changes, or with no `to` removes, a time this person did it. */
  changeDone(c: SharedChore, day: string, to: { day: string; note: string } | null): Promise<Back>;
  join(c: SharedChore): Promise<Back>;
  leave(c: SharedChore): Promise<Back>;
  /** Takes somebody else out of the turns, who left the household or the team. They can join again. */
  takeOut(c: SharedChore, who: Person): Promise<Back>;
  pass(c: SharedChore, to: Person): Promise<Back>;
  /** Asks whoever is there to take this person's turn, or with null no more. */
  askForHand(c: SharedChore, note: string | null): Promise<Back>;
  /** Does it this time for whoever asked, or after all not. */
  help(c: SharedChore, yes: boolean): Promise<Back>;
  /** Says that this person is doing it now, or after all not. */
  onIt(c: SharedChore, yes: boolean): Promise<Back>;
  /** The days this person is away, now or soon. */
  away?: Away;
  /** This person takes turns on something here. */
  takesTurns: boolean;
  setAway(to: Away | null): Promise<Back>;
  /** Leaves a note for whoever does it next, or takes this person's own away. */
  leaveNote(c: SharedChore, note: string | null): Promise<Back>;
  thank(c: SharedChore, day: string): Promise<Back>;
  takeOff(c: SharedChore): Promise<Back>;
  bringBack(id: string): Promise<void>;
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
const FIRST = "Someone else just changed this. Look at it again, then try once more.";
/** What an Undo says that gives way to a teammate. */
const CHANGED = "It was changed again since, so it was left as it is.";
const lost = (e: unknown): boolean => (e as { code?: string } | null)?.code === "conflict";
/** What went wrong, for a person. The room's own errors speak of entries. */
const plain = (e: unknown): Error => {
  const { collabCode, code } = (e ?? {}) as { collabCode?: string; code?: string };
  if (collabCode === "collab_conflict") return problem(FIRST, "conflict");
  if (collabCode === "collab_forbidden") return problem("You can look at these chores but not change them.");
  if (collabCode === "collab_offline" || code === "network_error") return problem("Mini cannot reach your team just now. Try again when you are back online.");
  return e instanceof Error ? e : new Error("That did not work. Try again.");
};

/** What was taken off the list lately, the newest first. */
export const goneOf = (entries: readonly SharedEntry[]): Shared["gone"] =>
  entries.flatMap((e) => { const f = e.value as FactsValue; return keyOf(e.id)?.kind === "c" && f.gone ? [{ id: e.id.slice(2), name: f.name, on: f.gone }] : []; }).sort((a, b) => (a.on < b.on ? 1 : -1));

/** Undefined in a personal workspace. `today` is "" until the page knows the day. */
export function useShared(team: CollabScope | undefined, today: string): Shared | undefined {
  const { room, rs, unopened } = useTeamRoom<SharedValue>(ROOM, team?.key, entryProblem);
  const entries = rs.entries as readonly SharedEntry[], meId = team?.self?.id;
  const list = useMemo(() => (room && today && rs.status !== "loading" ? readShared(entries, meId, today) : null), [room, entries, meId, today, rs.status]);
  const gone = useMemo(() => goneOf(entries), [entries]);

  const away = useMemo(() => (today ? awayOf(entries, meId, today) : undefined), [entries, meId, today]);

  // What was taken off a month ago is cleared once by whoever has Chores open; a refusal is not tried round and round.
  const swept = useRef<unknown>(null);
  useEffect(() => {
    if (!room || !today || rs.readOnly || rs.status !== "live" || swept.current === room) return;
    swept.current = room;
    const ops = goneOps(room.entries() as SharedEntry[], today), chores = ops.filter((o) => keyOf(o.id)?.kind === "c");
    // The chore first, and only as it reads here: one that a teammate brings back just then keeps its days and turns.
    void (async () => {
      if (chores.length) await room.batch(chores.map(({ id }) => ({ op: "del", id, ifSeq: room.get(id)?.seq ?? 0 }))).catch(() => {});
      const stay = new Set(chores.flatMap(({ id }) => (room.get(id) ? [id.slice(2)] : []))), rest = ops.filter((o) => { const k = keyOf(o.id); return k?.kind !== "c" && !stay.has(k?.chore ?? ""); });
      if (rest.length) await room.batch(rest);
    })().catch(() => {});
  }, [room, today, rs.readOnly, rs.status]);

  if (!team?.self) return undefined;
  const me = { id: team.self.id, name: myName(team.self.name) };
  return {
    listKey: team.key, place: placeName(team), me, list, entries, gone,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    live: rs.status === "live", offline: rs.status === "offline", unreachable: unopened,
    ...(away ? { away } : {}), takesTurns: !!list?.some((c) => c.line.some((p) => p.id === me.id)),
    ...sharedChanges({ room, me, list, entries, gone, today }),
  };
}

/** What a change is made to: the page's room and what was read from it, or those an agent's request opened (teamAction.ts). */
export interface ChangesOn {
  /** An agent did it, not a hand on this page: nothing is said of it as what the person does here. */
  quiet?: boolean;
  room: ChoresRoom | undefined;
  me: Person;
  list: readonly SharedChore[] | null;
  entries: readonly SharedEntry[];
  gone: Shared["gone"];
  today: string;
}
export type ChoresRoom = Pick<CollabRoom<SharedValue, never>, "batch" | "get" | "entries">;
export type SharedChanges = Omit<Shared, "listKey" | "place" | "me" | "list" | "entries" | "gone" | "mayWrite" | "live" | "offline" | "unreachable" | "away" | "takesTurns">;

/** Every change to the shared chores. Each goes to the room first, and answers with the way back. */
export function sharedChanges({ quiet, room, me, list, entries, gone, today }: ChangesOn): SharedChanges {
  const say: typeof told = quiet ? () => {} : told;
  const run = async (ops: SharedOp[]) => {
    if (!room) throw problem("The shared chores are still opening. Try again in a moment.");
    try { await room.batch(ops); } catch (e) { throw plain(e); }
  };
  const now = (id: string) => room?.get(id)?.value;
  /** Writes `value`, and gives the way back to what was there. */
  const put = async (id: string, value: SharedValue): Promise<Back> => {
    const was = now(id);
    await run([{ op: "set", id, value }]);
    return () => run([was === undefined ? { op: "del", id } : { op: "set", id, value: was }]);
  };
  const take = async (id: string): Promise<Back> => {
    const was = now(id);
    if (was === undefined) return async () => {};
    await run([{ op: "del", id }]);
    return () => run([{ op: "set", id, value: was }]);
  };
  /** Changes what the chore is. The base lets the Portal keep what someone else changed beside it. */
  const change = async (id: string, make: (f: FactsValue) => FactsValue, seen?: FactsValue): Promise<Back> => {
    const at = factsId(id), cur = now(at) as FactsValue | undefined, base = seen ?? cur;
    if (!cur || !base) throw problem("That chore is not shared any more.", "not_found");
    const value = make(base);
    await run([{ op: "set", id: at, value, base }]);
    return async () => {
      const cur = now(at) as FactsValue | undefined;
      if (!cur) throw problem("That chore is not shared any more.", "not_found");
      const { mine, theirs } = factsSince(base, value, cur);
      try { if (mine.length > theirs.length) await run([{ op: "set", id: at, value: factsBack(base, value, cur), base: cur }]); } catch (e) { throw lost(e) ? problem(CHANGED, "conflict") : e; }
      if (theirs.length) throw problem(theirs.length === mine.length ? CHANGED : "Some of it was changed again since, and that stays.", "conflict");
    };
  };
  /** Takes new chores off again. One that somebody else changed, takes turns on or did since is theirs too by now. */
  const takeBack = (made: readonly string[]): Back => async () => {
    const all = (room?.entries() ?? []) as readonly SharedEntry[], used = new Set(all.flatMap((e) => { const k = keyOf(e.id); return k?.chore && e.by !== me.id ? [k.chore] : []; })), here = made.filter((id) => now(factsId(id))), ours = here.filter((id) => !used.has(id));
    try { if (ours.length) await run(ours.map((id) => { const e = room?.get(factsId(id)); return { op: "del", id: factsId(id), ...(e && !e.pending ? { ifSeq: e.seq } : {}) }; })); } catch (e) { if (!lost(e)) throw e; }
    const kept = here.length - ours.filter((id) => !now(factsId(id))).length;
    if (kept) throw problem(made.length === 1 ? "Someone else has used it since, so it stays on the list." : `Others have used ${kept} of them since, so ${kept === 1 ? "it stays" : "they stay"} on the list.`, "conflict");
  };
  /** One of this person's own days, as it can be put back. */
  const day = (id: string): DoneValue | undefined => { const e = room?.get(id); return e && doneAgain(e); };
  const taken = (name: string, but?: string) => { if (nameTaken((list ?? []).map((c) => c.chore), name, but)) throw problem(`There already is a shared chore called “${name}”.`, "conflict"); };
  const noteOf = (c: SharedChore, day: string) => c.history.find((h) => h.mine && h.day === day)?.note ?? "";

  return {
    setAway: (to) => {
      const at = awayId(me.id), times = awayTimes(now(at) as AwayValue | undefined, to, today);
      return times.length ? put(at, { name: me.name, times }) : take(at);
    },
    async add(fields) {
      const chore = newChore(newId(), fields, today);
      taken(chore.name);
      checkRoom((list?.length ?? 0) + gone.length);
      const parts = readParts(fields.parts ?? "");
      await run([{ op: "set", id: factsId(chore.id), value: { ...factsOf(chore), ...(parts.length ? { parts } : {}) } }]);
      say(chore.id, "", "added a chore");
      return { id: chore.id, name: chore.name, back: takeBack([chore.id]) };
    },
    async addMany(all) {
      const made = all.map(({ past, ...f }) => {
        const c = newChore(newId(), f, today), log = past ? [...past.days].sort() : c.log;
        return { ...c, log, ...(past?.putOff ? { putOff: { to: past.putOff, from: log[log.length - 1] ?? null } } : {}) };
      });
      for (const c of made) taken(c.name);
      checkRoom((list?.length ?? 0) + gone.length, made.length);
      await run(made.map((c) => ({ op: "set", id: factsId(c.id), value: factsOf(c) })));
      say("", "", made.length === 1 ? "added a chore" : `added ${made.length} chores`);
      const ids = made.map((c) => c.id);
      return { ids, back: takeBack(ids) };
    },
    edit: async (c, fields) => {
      const next = withFields(c.chore, fields, today), typed = fields.parts === undefined ? undefined : readParts(fields.parts);
      taken(next.name, c.chore.id);
      // "Every 2" of one and "months" of the other would be what nobody meant.
      const cur = now(factsId(c.chore.id)) as FactsValue | undefined;
      if (fields.rhythm !== undefined && cur && (cur.every !== c.facts.every || cur.unit !== c.facts.unit || cur.fixed?.unit !== c.facts.fixed?.unit || cur.fixed?.day !== c.facts.fixed?.day)) throw problem(FIRST, "conflict");
      const back = await change(c.chore.id, (f) => { const had = typed ?? f.parts; return { ...unknownOf(f), ...factsOf(next), log: f.log, ...(had?.length ? { parts: had } : {}), ...(f.putOff ? { putOff: f.putOff } : {}), ...(f.gone ? { gone: f.gone } : {}) }; }, c.facts);
      say(c.chore.id, "changed it", "changed a chore");
      return back;
    },
    putOff: async (c, by) => {
      const to = by && (typeof by === "string" ? putOffTo(c.row, by, today) : parseLater(c.chore, by.to, today));
      const back = await change(c.chore.id, ({ putOff: _was, ...f }) => (to ? { ...f, putOff: { to, from: c.round || null } } : f));
      say(c.chore.id, to ? "put it off" : "put it back on its usual day", to ? "put a chore off" : "put a chore back on its usual day");
      return back;
    },
    pause: async (c, yes) => {
      const back = await change(c.chore.id, ({ paused: _p, pausedBy: _b, ...f }) => (yes ? { ...f, paused: true, pausedBy: { ...me, day: today } } : f));
      say(c.chore.id, yes ? "paused it" : "turned it on again", yes ? "paused a chore" : "turned a chore on again");
      return back;
    },
    done: async (c, when = today, words = "") => {
      const note = parseNote(words), on = parsePast(when, today), id = doneId(c.chore.id, on, me.id), was = day(id);
      // Done on a day before the last one: the parts ticked since are not of that time.
      await run(doneOps(entries, c.chore.id, on, me, note || noteOf(c, on), on === today || on > c.round ? partners(c, me.id) : was?.with));
      say(c.chore.id, "did it", "did a chore");
      return () => run([was === undefined ? { op: "del", id } : { op: "set", id, value: was }]);
    },
    tick: async (c, part, yes) => {
      const id = partsId(c.chore.id, me.id), was = now(id) as PartsValue | undefined;
      // The page may be a moment behind, and the last part is only the last if the others are still ticked.
      const newest = () => room && readShared(room.entries() as SharedEntry[], me.id, today).find((x) => x.chore.id === c.chore.id);
      let at = newest() || c;
      const mine = at.parts.filter((p) => (p.name === part ? yes : p.by.some((x) => x.id === me.id))).map((p) => p.name);
      const value: PartsValue = { name: me.name, round: at.round, parts: mine };
      if (!yes || !at.parts.every((p) => p.by.length || mine.includes(p.name))) {
        if (mine.length) await put(id, value); else await take(id);
        if (!yes) return undefined;
        // Two people may tick the last two parts at once, each before they saw the other's. Whoever's tick came last finishes it for both.
        const seen = newest(), last = room?.entries().filter((e) => { const k = keyOf(e.id); return k?.kind === "p" && k.chore === c.chore.id; }).sort((a, b) => b.seq - a.seq)[0];
        if (seen?.round !== at.round || last?.id !== id || !seen.parts.every((p) => p.by.length)) {
          say(c.chore.id, "did a part of it", "did a part of a chore");
          return undefined;
        }
        at = seen;
      }
      const doneAt = doneId(c.chore.id, today, me.id), had = day(doneAt);
      await run([{ op: "set", id, value }, ...doneOps(entries, c.chore.id, today, me, noteOf(c, today), partners(at, me.id))]);
      say(c.chore.id, "did it", "did a chore");
      return () => run([was === undefined ? { op: "del", id } : { op: "set", id, value: was }, had === undefined ? { op: "del", id: doneAt } : { op: "set", id: doneAt, value: had }]);
    },
    changeDone: async (c, of, to) => {
      const from = doneId(c.chore.id, of, me.id), was = day(from);
      if (!to) { await take(from); return async () => { if (was) await run([{ op: "set", id: from, value: was }]); }; }
      const on = parsePast(to.day, today), note = parseNote(to.note), at = doneId(c.chore.id, on, me.id), moved = on !== of;
      if (moved && now(at) !== undefined) throw problem("You already marked it done on that day. Pick another day, or remove this entry.", "conflict");
      const { note: _old, ...rest } = was ? doneAgain({ value: was, at: 0 }, moved ? { was: of, now: on } : undefined) : { note: "" };
      await run([...(moved ? [{ op: "del" as const, id: from }] : []), { op: "set", id: at, value: { ...rest, name: me.name, ...(note ? { note } : {}) } }]);
      // Back on its old day, it keeps what was said of the other one too.
      return () => run([...(moved ? [{ op: "del" as const, id: at }] : []), ...(was ? [{ op: "set" as const, id: from, value: moved ? doneAgain({ value: was, at: 0 }, { was: on, now: of }) : was }] : [])]);
    },
    async join(c) {
      const back = await put(turnId(c.chore.id, me.id), { name: me.name, since: Date.now() });
      say(c.chore.id, "takes turns now", "takes turns on a chore now");
      return back;
    },
    leave: (c) => take(turnId(c.chore.id, me.id)),
    takeOut: async (c, who) => {
      const since = (id: string) => (now(turnId(c.chore.id, id)) as TurnValue | undefined)?.since;
      if (since(who.id) === undefined) throw problem(`${who.name} does not take turns on this one any more.`, "conflict");
      const back = await change(c.chore.id, (f) => ({ ...f, out: outWith(f, who.id, since) }));
      say(c.chore.id, "changed who takes turns", "changed who takes turns on a chore");
      return back;
    },
    pass: async (c, to) => {
      const id = turnId(c.chore.id, me.id), mine = now(id) as TurnValue | undefined;
      if (!mine) throw problem("You do not take turns on this one.");
      const { ask: _asked, ...rest } = mine;
      const back = await put(id, { ...rest, name: me.name, to: { id: to.id, name: to.name, round: c.round, at: Date.now() } });
      say(c.chore.id, "passed the turn on", "passed a turn on");
      return back;
    },
    askForHand: async (c, words) => {
      const id = turnId(c.chore.id, me.id), mine = now(id) as TurnValue | undefined;
      if (!mine) throw problem("You do not take turns on this one.");
      const { ask: _asked, ...rest } = mine, note = words === null ? "" : parseNote(words);
      const back = await put(id, words === null ? rest : { ...rest, name: me.name, ask: { round: c.round, ...(note ? { note } : {}) } });
      if (words !== null) say(c.chore.id, "asks for a hand", "asks for a hand with a chore");
      return back;
    },
    help: async (c, yes) => {
      const id = handId(c.chore.id, me.id);
      if (!yes) return take(id);
      // The page may be a moment behind: someone else has offered, it is done, or it is not asked any more.
      const at = room ? readShared(room.entries() as SharedEntry[], me.id, today).find((x) => x.chore.id === c.chore.id) : c;
      if (!at?.asks) throw problem(at?.helps ? `${at.turn?.name} does it already.` : "Nobody asks for a hand with this any more.", "conflict");
      const back = await put(id, { name: me.name, for: at.asks.by.id, round: at.round });
      say(c.chore.id, "does it this time", "does a chore for someone");
      return back;
    },
    onIt: async (c, yes) => {
      const id = onItId(c.chore.id, me.id);
      if (!yes) return take(id);
      // The page may be a moment behind: someone else has begun.
      const at = (room && readShared(room.entries() as SharedEntry[], me.id, today).find((x) => x.chore.id === c.chore.id)) || c;
      if (at.on && at.on.id !== me.id) throw problem(`${at.on.name} is on it already.`, "conflict");
      const back = await put(id, { name: me.name, day: today, round: at.round });
      say(c.chore.id, "is on it", "is on a chore");
      return back;
    },
    leaveNote: async (c, words) => {
      const id = noteId(c.chore.id, me.id);
      if (words === null) return take(id);
      const note = parseNote(words);
      if (!note) throw problem("Write what the next person should know.");
      const back = await put(id, { name: me.name, day: today, note });
      say(c.chore.id, "left a note for next time", "left a note on a chore");
      return back;
    },
    thank: (c, day) => put(thanksId(c.chore.id, day, me.id), { name: me.name }),
    async takeOff(c) {
      const back = await change(c.chore.id, (f) => ({ ...f, gone: today }));
      // Not on its own page: there is nothing left to open there.
      say(c.chore.id, "", "took a chore off the list");
      return back;
    },
    bringBack: async (id) => { checkRoom(list?.length ?? 0); await change(id, ({ gone: _g, ...f }) => f); },
  };
}
