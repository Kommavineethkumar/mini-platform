// The handovers of a shared project, kept open while Check-ins shows it, and the one being written. See handover.ts for the room.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { askable } from "./askHelp";
import type { Context, Update } from "./core";
import { dayStart, dayString, plusDays } from "./days";
import { AHEAD_DAYS, answerId, awaySoon, DAY_ACTION, givenTo, handoverId, handoversOf, handProblem, isTaker, MOST, openOf, outdated, owedSignoffs, readDraft, ROOM, type AnswerValue, type Away, type DraftLine, type Handover, type HandEntry, type HandoverValue, type HandValue, type Offered, type Row } from "./handover";
import { nameToKeep } from "./replies";
import type { Person } from "./round";
import { key, milestones, type Client } from "./service";
import { ROOM as SIGNOFFS, signProblem, type SignEntry, type SignValue } from "./signoffs";
import type { Way } from "./useOpenBlockers";
import { usePeople } from "./usePeople";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const HAND: RoomSpec = { name: ROOM, validate: handProblem, failed: "What people hand over could not be opened.", maxEntryBytes: COLLAB_LIMITS.entryBytesMax };
const CHECKLIST: RoomSpec = { name: SIGNOFFS, validate: signProblem, failed: "The shared checklist could not be opened." };
const FULL = "This project cannot hold any more handovers right now.";
const OFFLINE = "You are offline. Try again when you are back online.";
/** How long the release checklists are waited for before the list of what is mine is shown without them. */
const LOOK_MS = 6000;
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
/** What I say about a line of somebody else's. Null takes back that anything came of it. */
export type Say = "have" | "cant" | "done" | "left";
/** `over`: the handover it changes, as it was when this was begun. 0 for a new one. `took`: what was taken out or offered already. */
export interface Draft { ctx: Context; back: string; lines: DraftLine[]; over: number; fresh: boolean; took: string[]; looking: boolean; /** The person has changed something in it. */ touched?: true }
export interface Handovers {
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What everyone who sees it is in: "Launch", or "this project". */
  place: string; today: string;
  problem: string | null; retry(): void;
  list: Handover[]; own: Handover | undefined;
  /** Mine, and those I have something of: at the top, or lower down when they came while the person was writing in the form. */
  top: Handover[]; below: Handover[];
  /** Puts one above the form and opens it, because the person asked for it. */
  raise(who: string): void; raised: { who: string; n: number } | null;
  /** Between other people. */
  others: Handover[];
  /** Said once when something new is there for me. */
  heard: string;
  /** Who can take something; undefined while they are being read. */
  people: Person[] | undefined;
  draft: Draft | null;
  /** Begins one, or a change of the one I have. */
  begin(back?: string): void;
  edit(change: (d: Draft) => Draft): void;
  cancel(): void;
  share(): Went;
  give(line: string, to: Person): Went;
  /** Ends it for everyone. What it was comes back with `putBack`. */
  close(): Promise<{ problem: string } | { was: HandoverValue }>;
  putBack(was: HandoverValue): Went;
  say(h: Handover, r: Row, say: Say, words?: string): Went;
  /** The handover I answered in last, and when. */
  pressed: { who: string; at: number } | null;
  /** A few words being written under a line, for each line. They come back when they could not be sent. */
  words: ReadonlyMap<string, string>;
  /** Null closes the box. */
  write(line: string, text: string | null): void;
  /** What was pressed offline and then refused, once Mini was back online. */
  lost: string | null;
  /** Schedule has whole days ahead, and there is no handover yet. */
  offer: Away | null;
  notNow(): void;
}

/** `busy`: the person is writing in the form, so nothing may move under their hands. */
export function useHandovers({ on, seen, ctx, client, feed, way, busy }: { on: boolean; /** The check-ins are on the page. */ seen: boolean; ctx: Context; client: Client; feed: Update[] | null; way: Way; busy(): boolean }): Handovers {
  const { room, problem, retry } = useRoom<HandValue>(on, ctx, HAND);
  const state = useCollabRoom<HandValue, never>(room);
  const same = !!room && state.room === room, entries = same ? state.entries as HandEntry[] : [];
  const self = room?.scope.self, me = self?.id ?? "me";
  const ready = same && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const canWrite = ready && !state.readOnly && state.status !== "closed";

  // A new day begins while the page is open.
  const [, tick] = useState(0), today = dayString(Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => tick(n => n + 1), dayStart(plusDays(today, 1)) - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [on, today]);

  const [drafts, setDrafts] = useState<Draft | null>(null), draft = drafts?.ctx === ctx && on ? drafts : null;
  const has = entries.some(e => e.id === handoverId(me) && e.by === me && e.value.kind === "handover" && !e.value.closed);
  const names = useNames(ctx, client, feed, entries.flatMap(e => e.value.kind === "handover" ? [e.by, ...e.value.lines.flatMap(l => l.to ? [l.to.id] : [])] : []), self);
  const members = usePeople(ctx, client, feed, canWrite && (!!draft || has));
  const people = useMemo(() => askable(members, feed ?? [], me, Date.now()), [members, feed, me]);
  const list = useMemo(() => handoversOf(entries, me, id => names.get(id), today, members), [entries, me, names, today, members]);
  const own = list.find(h => h.mine);

  // ---- where each shows: at the top, or lower down when it came while the person was writing.
  const place = useRef(new Map<string, "top" | "below">()), offerWaits = useRef(false), [turn, setTurn] = useState(0);
  if (ready) for (const h of list) if ((h.mine || isTaker(h)) && !place.current.has(h.who)) place.current.set(h.who, !h.mine && busy() ? "below" : "top");
  useEffect(() => mini.on("visibility", v => { if (v) { place.current.clear(); offerWaits.current = false; setTurn(n => n + 1); } }), []);
  useEffect(() => { place.current.clear(); setRaised(null); }, [ctx]);
  const [raised, setRaised] = useState<Handovers["raised"]>(null);

  const last = useRef<Map<string, string> | null>(null), [heard, setHeard] = useState("");
  useEffect(() => {
    const now = new Map<string, string>();
    for (const h of list) for (const r of h.rows) {
      if (h.mine && r.to && r.state !== "waits") now.set(`${r.id} ${r.n} ${r.state} ${r.words ?? ""}`, `${r.to.name} ${r.state === "have" ? "has" : r.state === "cant" ? "cannot take" : r.state === "done" ? "did" : "left"} “${r.text}”`);
      else if (!h.mine && r.to?.mine && r.state === "waits") now.set(`${h.who} ${r.id} ${r.n}`, `${h.name} hands you something: “${r.text}”`);
    }
    const before = last.current, came = before && ready ? [...now].filter(([k]) => !before.has(k)).at(-1)?.[1] : undefined;
    last.current = ready ? now : null;
    if (came) setHeard(came);
  }, [ready, list]);

  // ---- writing
  /** My writes go one after the other: the next one starts from what the last one left. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <T,>(go: () => Promise<T>): Promise<T> => { const went = line.current.then(go, go); line.current = went.catch(() => {}); return went; };
  /**
   * Changes my own handover, starting again once from what another window of mine put there meanwhile. `make` says null when there
   * is nothing to do, and a sentence when it cannot be done.
   */
  const writeOwn = (r: Room<HandValue>, make: (was: HandoverValue | undefined, seq: number) => HandoverValue | string | null, what: string): Went => inTurn(async () => {
    if (r.status !== "live") return `${what} ${OFFLINE}`;
    const id = handoverId(me), mine = (e: { by?: unknown; value?: unknown } | undefined): HandoverValue | undefined => e?.by === me && !handProblem(id, e.value) ? e.value as HandoverValue : undefined;
    let there = r.get(id) as { by?: unknown; value?: unknown; seq: number } | undefined;
    for (let again = true; ; again = false) {
      const next = make(mine(there), there?.seq ?? 0);
      if (!next || typeof next === "string") return next;
      try { await r.update(id, next, { ifSeq: there?.seq ?? 0 }); return null; }
      catch (e) {
        const now = (e as { current?: { by?: unknown; value?: unknown; seq?: unknown } }).current;
        if (codeOf(e) !== "collab_conflict" || !again) return whyNot(e, what, FULL, "It changed in the same moment. Try again.");
        there = typeof now?.seq === "number" ? { ...now, seq: now.seq } : r.get(id);
      }
    }
  });
  const myName = nameToKeep(self?.name);

  const [typed, setTyped] = useState<{ ctx: Context; words: ReadonlyMap<string, string> }>({ ctx, words: new Map() }), words = typed.ctx === ctx ? typed.words : new Map<string, string>();
  const write = (id: string, text: string | null) => setTyped(t => {
    const next = new Map(t.ctx === ctx ? t.words : []);
    if (text === null) next.delete(id); else next.set(id, text);
    return { ctx, words: next };
  });

  // An answer of mine that was made offline and then refused. One another window of mine has said since is not lost.
  const awaited = useRef(new Map<string, number>()), pressed = useRef<{ who: string; at: number } | null>(null);
  const [lost, setLost] = useState<{ room: Room<HandValue>; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    const gone = (id: string, wanted: HandValue | undefined) => {
      if (awaited.current.has(id) || JSON.stringify(room.get(id)?.value) === JSON.stringify(wanted)) return;
      const words = wanted?.kind === "answer" && wanted.words ? ` You wrote: “${wanted.words}”.` : "";
      setLost({ room, text: `Something you pressed while offline could not be saved. This is what the project has.${words}` });
    };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine as HandValue | undefined)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op !== "arr") gone(w.id, w.op === "set" ? w.value as HandValue : undefined);
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  const tidied = useRef<{ room: Room<HandValue>; today: string } | null>(null);
  useEffect(() => {
    if (!room || !canWrite || state.status !== "live" || (tidied.current?.room === room && tidied.current.today === today)) return;
    tidied.current = { room, today };
    const old = outdated(entries, me, today, Date.now(), COLLAB_LIMITS.roomEntries);
    if (old.length) void room.batch(old.map(o => ({ op: "del" as const, id: o.id, ifSeq: o.seq }))).catch(() => { /* tried again the next time */ });
  }, [room, canWrite, state.status, entries, me, today]);

  // ---- what is mine and open, for a new one. The release checklists are only read for it, once somebody begins.
  const looking = !!draft?.looking;
  const signs = useRoom<SignValue>(looking, ctx, CHECKLIST), signState = useCollabRoom<SignValue, never>(signs.room);
  const [releases, setReleases] = useState<{ ctx: Context; list: { id: string; title: string }[] } | null>(null);
  useEffect(() => {
    if (!looking) return;
    let live = true;
    const done = (found: { id: string; title: string }[]) => { if (live) setReleases({ ctx, list: found }); };
    milestones(client, ctx).then(done, () => done([]));
    const timer = setTimeout(() => setDrafts(d => d && settled(d)), LOOK_MS);
    return () => { live = false; clearTimeout(timer); setReleases(null); };
  }, [looking, ctx, client]);
  const signsRead = signs.room && signState.room === signs.room && signState.status !== "loading";
  const found = (d: Draft, more: readonly Offered[]): Draft => add(add(d, openOf(way.open, way.needs, list)), more);
  const settled = (d: Draft): Draft => ({ ...d, looking: false, lines: d.lines.length ? d.lines : [{ id: crypto.randomUUID(), text: "" }] });
  const add = (d: Draft, found: readonly Offered[]): Draft => {
    const took = new Set(d.took), more = found.filter(o => !took.has(o.key)).slice(0, Math.max(0, MOST - d.lines.length));
    return !more.length ? d : { ...d, took: [...took, ...more.map(o => o.key)], lines: [...d.lines, ...more.map(o => ({ id: crypto.randomUUID(), text: o.text }))] };
  };
  useEffect(() => {
    if (!looking || !releases || releases.ctx !== ctx || (!signs.problem && !signsRead) || (!way.ready && !way.problem)) return;
    const owed = signsRead ? owedSignoffs(signState.entries as SignEntry[], releases.list, signs.room?.scope.self?.id ?? "me", Date.now()) : [];
    setDrafts(d => d && settled(found(d, owed)));
  }, [looking, releases, signs.problem, signsRead, signState.entries, way.ready, way.problem]);

  const begin = (back = "") => {
    if (!room || !canWrite) return;
    const e = room.get(handoverId(me)), was = e?.by === me && e.value.kind === "handover" && !e.value.closed ? e.value : undefined;
    if (was) { setDrafts({ ctx, back: was.back, lines: was.lines.map(({ n: _, ...l }) => l), over: e?.seq ?? 0, fresh: false, took: [], looking: false }); return; }
    setDrafts(found({ ctx, back, lines: [], over: e?.seq ?? 0, fresh: true, took: [], looking: true }, []));
  };
  const share = async (): Went => {
    if (!room || !draft) return null;
    const what = draft.fresh ? "Nothing was shared." : "Your changes were not saved.";
    const failed = await writeOwn(room, (was, seq) => {
      const open = was?.closed ? undefined : was;
      // Another window of mine wrote one, or changed or closed this one. What stands here is kept, to look over and save again.
      if (seq !== draft.over && (open || !draft.fresh)) {
        setDrafts(d => d && { ...d, over: seq, fresh: !open });
        return `${what} You ${open ? "changed your handover" : "closed it"} in another window. What stands here is still yours to share: look it over, then press again.`;
      }
      const read = readDraft(draft.back, draft.lines, open, today);
      if ("problem" in read) return read.problem;
      return { kind: "handover", name: myName, back: read.back, lines: read.lines.map(l => l.to ? { ...l, to: { id: l.to.id, name: nameToKeep(l.to.name) } } : l) };
    }, what);
    if (!failed) setDrafts(d => (d?.ctx === draft.ctx ? null : d));
    return failed;
  };

  // ---- whole days on Schedule. Asked when the page is opened or shown again, and never while there is a handover.
  const [away, setAway] = useState<{ ctx: Context; today: string; turn: number; found: Away | null } | null>(null);
  const ask = seen && canWrite && !has && !draft && state.status !== "offline", here = away?.ctx === ctx && away.today === today, known = here && away.turn === turn;
  const choice = key(ctx, `handover-offer:${me}`);
  useEffect(() => {
    if (!ask || known) return;
    let live = true;
    void Promise.all([client.invoke<unknown>(DAY_ACTION, { from: today, to: plusDays(today, AHEAD_DAYS), limit: 100 }), client.get<unknown>(choice)])
      .then(([out, put]) => { const found = awaySoon(out, today); return found && put !== `${found.from} ${found.end}` ? found : null; }, () => null)
      .then(found => { if (!live) return; offerWaits.current = !!found && busy(); setAway({ ctx, today, turn, found }); });
    return () => { live = false; };
  }, [ask, known, ctx, client, today, turn, choice]);
  const offer = ask && here && !offerWaits.current ? away.found : null;
  const noOffer = () => setAway(a => a && { ...a, found: null });

  const at = (where: "top" | "below" | undefined) => list.filter(h => place.current.get(h.who) === where);
  return {
    ready, canWrite, offline: state.status === "offline", place: room?.scope.label.project || "this project", today, problem, retry, list, own, heard, people, draft,
    top: at("top"), below: at("below"), others: at(undefined),
    raised, raise: who => { if (place.current.has(who)) place.current.set(who, "top"); setRaised(r => ({ who, n: (r?.n ?? 0) + 1 })); },
    words, write, begin, edit: change => setDrafts(d => d && { ...change(d), touched: true }), cancel: () => setDrafts(null), share,
    give: (id, to) => room ? writeOwn(room, was => (was && !was.closed && givenTo(was, id, { id: to.id, name: nameToKeep(to.name) })) || `${to.name} was not asked. That line is not in your handover any more.`, `${to.name} was not asked.`) : Promise.resolve(null),
    close: async () => {
      let was: HandoverValue | undefined;
      const failed = room ? await writeOwn(room, now => { was = now; return !now || now.closed ? null : { ...now, lines: [], closed: true }; }, "It was not closed.") : "It was not closed.";
      return failed || !was ? { problem: failed ?? "It is closed already." } : { was };
    },
    putBack: was => room ? writeOwn(room, now => now && !now.closed ? "You have written another one since." : was, "It was not put back.") : Promise.resolve(null),
    say: async (h, r, say, words) => {
      if (!room) return "Your answer was not saved. The list is not open.";
      const id = answerId(r.id, me), text = words?.trim();
      const value: AnswerValue = { kind: "answer", who: h.who, line: r.id, n: r.n, name: myName, say: say === "cant" ? "cant" : "have", ...(say === "done" || say === "left" ? { came: say } : {}), ...(text ? { words: text } : {}) };
      setLost(null);
      pressed.current = { who: h.who, at: Date.now() };
      awaited.current.set(id, (awaited.current.get(id) ?? 0) + 1);
      try { await room.update(id, value); return null; }
      catch (e) {
        const now = room.get(id);
        return codeOf(e) === "collab_conflict" && JSON.stringify(now?.value) === JSON.stringify(value) ? null : whyNot(e, `${h.name} was not told.`, FULL, "It changed in the same moment. Try again.");
      } finally {
        const left = (awaited.current.get(id) ?? 1) - 1;
        if (left) awaited.current.set(id, left); else awaited.current.delete(id);
      }
    },
    pressed: pressed.current,
    lost: lost && lost.room === room ? lost.text : null,
    offer, notNow: () => { if (offer) void client.set(choice, `${offer.from} ${offer.end}`).catch(() => { /* offered again the next time */ }); noOffer(); },
  };
}
