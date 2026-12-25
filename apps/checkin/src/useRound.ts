// The project's shared round of its check-ins, kept open while Check-ins shows a shared project. See round.ts for what is in it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { todayHere, type DaysAway, type Off } from "./away";
import { authorId } from "./checkinBody";
import type { Context, Update } from "./core";
import { nameToKeep } from "./replies";
import { canGoRound, dayStart, GRACE_MS, isGoing, KEY, newcomers, ROOM, roundProblem, step, stepTo, takeNow, todays, whoToAsk, type Person, type RoundEntry, type RoundValue } from "./round";
import { useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const ROUND: RoomSpec = { name: ROOM, validate: roundProblem, failed: "The round could not be opened.", presenceMs: 20_000 };
const OFFLINE = "You are offline. Try again when you are back online.";
const FULL = "This project cannot hold a round right now.";
/** After I leave as the last one, how long I listen for somebody who has only just joined before the round is ended. */
const LAST_MS = 4000;
/** How long a refused start waits for the round that was first. Long enough for a slow line: giving up leaves the press unanswered. */
const NEWS_MS = 10_000;
const READERS = new Set(["viewer", "guest"]);
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

/** The entry once it is no longer the one at `seq`, or as it is when nothing has come for a while. */
const newer = (room: Room<RoundValue>, seq: number) => new Promise<RoundEntry | undefined>(done => {
  const now = () => room.get(KEY) as RoundEntry | undefined, moved = () => (now()?.seq ?? 0) !== seq;
  if (moved()) return done(now());
  const end = () => { clearTimeout(timer); off(); done(now()); };
  const timer = setTimeout(end, NEWS_MS), off = room.subscribe("change", () => { if (moved()) end(); });
});

/** Null once it is done, or when somebody else was first and the page already shows it. Else why not. */
type Went = Promise<string | null>;
export interface Round {
  /** Somebody goes round in this project now. */
  going: boolean;
  /** I joined. `aside`: my page shows the check-ins meanwhile, as I asked. */
  inside: boolean; aside: boolean;
  /** It ended while I was in it, and I have not closed it yet. */
  over: boolean;
  /** The round shown: the one I am in, else the one that is going. */
  value: RoundValue | null; began: number; until: number | undefined;
  leader: { id: string; name: string; me: boolean; here: boolean };
  /** The others who joined, each once. */
  others: Person[];
  me: string; offline: boolean;
  /** Viewers follow and cannot lead. */
  canLead: boolean; canStart: boolean;
  nameOf(p: Person): string;
  /** Away today by Schedule, neither here nor with a check-in of the day. */
  away(p: Person): Off | undefined;
  /** Who comes after somebody, or undefined for nobody. Whoever is away is passed over. */
  after(at: number): number | undefined; before(at: number): boolean;
  /** Their turn now, although they are away or were passed over. */
  take(p: Person): Went;
  /** They joined. */
  here(p: Person): boolean;
  /** That person's latest check-in of the round's day. Undefined while there is none. */
  checkin(who: string): Update | undefined;
  start(): Went; join(): void; leave(): void;
  move(by: 1 | -1): Went; end(): Went; lead(): Went;
  stepAside(): void; comeBack(): void;
  /** The round this person joined or left, so that nobody asks them into it again. */
  known: string | undefined;
}

export function useRound({ on, ctx, feed, out, refresh }: { on: boolean; ctx: Context; feed: Update[] | null; /** Who is away, by Schedule. */ out: DaysAway; refresh(): void }): Round {
  const [joined, setJoined] = useState<{ ctx: Context; id: string; aside: boolean } | null>(null);
  const mine = on && joined?.ctx === ctx ? joined : null, inId = mine?.id;
  const told = useRef<Room<RoundValue> | null>(null);
  // Before the room closes, so the others see me go at once. It stands above useRoom, whose own clean-up closes it.
  useEffect(() => () => { told.current?.setPresence({ live: null }); told.current = null; }, [ctx, on]);
  const { room } = useRoom<RoundValue>(on, ctx, ROUND);
  const state = useCollabRoom<RoundValue, never>(room);
  const same = !!room && state.room === room, ready = same && state.status !== "loading" && state.status !== "access-removed" && state.status !== "closed";
  const entry = same ? (state.entries as RoundEntry[]).find(e => e.id === KEY) : undefined;
  const self = room?.scope.self, me = self?.id ?? "me", live = state.status === "live";
  const canLead = ready && !state.readOnly;

  // The round I am in, as it last was here. It outlives the entry, which the next round is written over.
  const last = useRef<RoundEntry | null>(null);
  if (entry && entry.value.id === inId) last.current = entry;
  const kept = inId !== undefined && last.current?.value.id === inId ? last.current : null;
  const over = !!kept && (kept.value.over === true || (ready && live && entry?.value.id !== inId));

  const about = kept ?? entry, aboutId = about?.value.id;
  const peers = (same ? state.peers : []) as ReturnType<Room<RoundValue>["presence"]>;
  const inIt = useMemo(() => peers.filter(p => aboutId !== undefined && p.live?.round === aboutId), [peers, aboutId]);
  const [left, setLeft] = useState<string | null>(null), entryId = entry?.value.id;
  const heard = peers.some(p => p.live?.round === entryId);
  const going = !!entry && (entryId !== left || entryId === inId || heard) && isGoing(entry, (entryId === inId && !over) || heard, Date.now());

  // Nobody writes when the last one closes their laptop, so the page looks again by itself.
  const [, tick] = useState(0), entryAt = entry?.at;
  useEffect(() => {
    if (!going || entryAt === undefined) return;
    const left = entryAt + GRACE_MS - Date.now();
    if (left < 0) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.min(left, GRACE_MS) + 500);
    return () => clearTimeout(timer);
  }, [going, entryAt]);

  // This app is not told when a check-in is posted. So whoever is in the round also says which is the newest they have read, and
  // a page that does not know that one reads the list again, once.
  const newest = useMemo(() => (feed ?? []).reduce<Update | null>((n, u) => (n && n.createdAt >= u.createdAt ? n : u), null)?.id, [feed]);
  const again = useRef(refresh), asked = useRef(new Set<string>());
  again.current = refresh;
  useEffect(() => {
    if (inId === undefined || !feed) return;
    const unknown = inIt.flatMap(p => { const id = p.live?.newest; return typeof id === "string" && !asked.current.has(id) && !feed.some(u => u.id === id) ? [id] : []; });
    if (!unknown.length) return;
    for (const id of unknown) asked.current.add(id);
    again.current();
  }, [inId, inIt, feed]);
  useEffect(() => {
    if (!room || (inId === undefined && told.current !== room)) return;
    const say = () => room.setPresence({ live: inId === undefined ? null : { round: inId, ...(newest ? { newest } : {}) } });
    told.current = inId === undefined ? null : room;
    say();
    // Whoever has just opened the page hears of us now, and not at the next heartbeat.
    return inId === undefined ? undefined : room.subscribe("presence", e => { if (e.joined.length) say(); });
  }, [room, inId, newest]);
  // A step that was made offline and then refused is of no use to anyone later.
  useEffect(() => room?.subscribe("unsent", e => { if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {}); }), [room]);

  const names = useMemo(() => {
    const all = new Map<string, string>();
    for (const u of feed ?? []) { const id = authorId(u), name = u.author?.name.trim(); if (id && name && !all.has(id)) all.set(id, name); }
    for (const p of peers) if (p.name.trim()) all.set(p.id, p.name.trim());
    if (self?.name) all.set(self.id, self.name);
    return all;
  }, [feed, peers, self?.id, self?.name]);
  const nameOf = useCallback((p: Person) => names.get(p.id) || p.name || "Someone", [names]);
  const others = useMemo(() => [...new Map(inIt.filter(p => p.id !== me).map(p => [p.id, { id: p.id, name: p.name.trim() || "Someone" }])).values()], [inIt, me]);
  const writers = useMemo(() => new Set(inIt.filter(p => !READERS.has(p.role)).map(p => p.id)), [inIt]);

  const since = about?.value.since, today = useMemo(() => since === undefined ? new Map<string, Update>() : todays(feed ?? [], since), [feed, since]);
  const here = (id: string) => (!!kept && id === me) || inIt.some(p => p.id === id);
  const awayNow = (id: string) => today.has(id) || here(id) ? undefined : out.on(id, todayHere()), gone = (id: string) => !!awayNow(id);
  const leading = !!kept && !over && kept.by === me && canLead, name = nameToKeep(self?.name);

  const busy = useRef<Went | null>(null);
  const flight = (write: () => Went): Went => { const went = write().finally(() => { busy.current = null; }); busy.current = went; return went; };
  // Someone who is not in the round may have posted a moment ago, so the list is read once more when it comes to them.
  const turn = kept && !over ? kept.value.stops[kept.value.at]?.id : undefined, without = turn !== undefined && !today.has(turn);
  useEffect(() => { if (without) again.current(); }, [turn, without]);
  /** Written only over the entry that was on the page when the person pressed, so a second press on the same page does nothing. */
  const change = async (make: (v: RoundValue) => RoundValue | null, what: string): Went => {
    if (!room || !kept || over) return null;
    if (room.status !== "live") return `${what} ${OFFLINE}`;
    let from = kept;
    if (kept.pending) {
      // The page already shows my last step, which is still on its way. This one was meant from there, so it goes after it.
      await busy.current;
      const e = room.get(KEY) as RoundEntry | undefined;
      if (!e || e.pending || e.by !== me || e.value.id !== kept.value.id || e.value.over) return null;
      from = e;
    }
    const next = busy.current ? null : make(from.value);
    if (!next) return null;
    return flight(async () => {
      try { await room.update(KEY, { ...next, name, began: from.value.began ?? from.at }, { ifSeq: from.seq }); return null; }
      catch (e) { return codeOf(e) === "collab_conflict" ? null : whyNot(e, what, FULL); }
    });
  };
  const changeNow = useRef(change);
  changeNow.current = change;

  // The leader's page adds whoever joined or posted since. Once for each state of the round, so a refusal is not repeated.
  const added = useRef<number | null>(null);
  const seq = kept?.seq, extra = leading && live && !kept?.pending && kept && feed ? newcomers(kept.value, feed, [...(self ? [self] : []), ...others.filter(p => writers.has(p.id))]) : [];
  useEffect(() => {
    if (!extra.length || seq === undefined || added.current === seq) return;
    if (busy.current) { void busy.current.then(() => tick(n => n + 1)); return; }
    added.current = seq;
    void changeNow.current(v => ({ ...v, stops: [...v.stops, ...extra] }), "");
  });

  const enter = (id: string) => { asked.current.clear(); setJoined({ ctx, id, aside: false }); again.current(); };
  // The round ends with its last person who could lead it, for a viewer who still follows too.
  const alone = !!left && left === entryId && left !== inId && !entry?.value.over && canLead && !writers.size;
  useEffect(() => {
    if (!alone || !room) return;
    const timer = setTimeout(() => {
      const e = room.get(KEY);
      if (!e || e.pending || e.value.id !== left || e.value.over || room.status !== "live") return;
      void room.update(KEY, { ...e.value, name, began: e.value.began ?? e.at, over: true }, { ifSeq: e.seq }).catch(() => { /* it ends by itself */ });
    }, LAST_MS);
    return () => clearTimeout(timer);
  }, [alone, room, left]);

  const start = async (): Went => {
    const what = "The round did not start.";
    if (!room || !canLead || !feed) return null;
    if (busy.current) {
      // My end of the last round, or my first press, is still on its way. A round that is there after it is the one I asked for.
      while (busy.current) await busy.current;
      const now = room.get(KEY);
      if (now && !now.value.over && now.value.id !== entry?.value.id) { enter(now.value.id); return null; }
    }
    if (room.status !== "live") return `${what} ${OFFLINE}`;
    if (going && entry) { enter(entry.value.id); return null; }
    const from = dayStart(Date.now()), here = self ? [{ id: self.id, name: self.name }] : [];
    const value: RoundValue = { kind: "round", id: crypto.randomUUID(), since: from, stops: whoToAsk(feed, here, from), at: 0, far: 0, name };
    const put = async (ifSeq: number) => {
      try { return await room.update(KEY, value, { ifSeq }); }
      catch (e) {
        // What is there cannot be read here (another version of this app wrote it), so it is no round of ours: written over.
        const unread = !room.get(KEY) && codeOf(e) === "collab_conflict" ? (e as { current?: { seq?: unknown } }).current?.seq : undefined;
        if (typeof unread !== "number") throw e;
        return room.update(KEY, value, { ifSeq: unread });
      }
    };
    return flight(async () => {
      for (let again = true; ; again = false) {
        const over = room.get(KEY)?.seq ?? 0;
        try {
          const made = await put(over);
          // Taken back only while nobody started one in the meantime: theirs would end for everyone.
          if (made.pending) { await room.remove(KEY, { ifSeq: over }).catch(() => {}); return `${what} ${OFFLINE}`; }
          enter(value.id);
          return null;
        } catch (e) {
          // Someone pressed in the same moment. Theirs is the round, and this press asked for one. The refusal can be here before it.
          const refused = codeOf(e) === "collab_conflict", there = refused ? await newer(room, over) : room.get(KEY);
          if (there && there.seq !== over && !there.value.over) { enter(there.value.id); return null; }
          // Only the last round's end came in between, so the press still stands.
          if (refused && again && there && there.seq !== over) continue;
          return whyNot(e, what, FULL);
        }
      }
    });
  };

  const by = about?.by ?? "";
  return {
    going, inside: !!kept, aside: !!kept && mine?.aside === true, over,
    value: kept?.value ?? (going ? entry?.value : undefined) ?? null, began: about ? about.value.began ?? about.at : 0, until: kept?.value.over ? kept.at : undefined,
    leader: { id: by, name: names.get(by) || about?.value.name || "Someone", me: !!kept && by === me, here: (!!kept && by === me) || inIt.some(p => p.id === by) },
    others, me, offline: state.status === "offline", canLead,
    canStart: canLead && !kept && !going && !!feed && canGoRound(feed, me, peers.some(p => p.id !== me), Date.now()),
    nameOf, checkin: who => today.get(who),
    start,
    join: () => { if (going && entry) enter(entry.value.id); },
    leave: () => {
      setJoined(null);
      if (kept && !over) setLeft(kept.value.id);
    },
    move: by => change(v => step(v, by, gone), "The round did not move."),
    take: p => change(v => takeNow(v, p.id), "The round did not move."),
    away: p => awayNow(p.id), here: p => here(p.id),
    after: at => { const i = kept ? stepTo({ ...kept.value, at }, 1, gone) : -1; return i < 0 ? undefined : i; }, before: at => !!kept && stepTo({ ...kept.value, at }, -1, gone) >= 0,
    end: () => change(v => ({ ...v, over: true }), "The round did not end."),
    lead: () => change(v => v, "You are not leading yet."),
    known: inId ?? left ?? undefined,
    stepAside: () => setJoined(j => j && { ...j, aside: true }), comeBack: () => setJoined(j => j && { ...j, aside: false }),
  };
}
