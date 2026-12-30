// The highlights of what is shown: a project's shared room, kept open while Check-ins shows the project, or one's own marks on this
// device. See highlights.ts for what is in them and ownHighlights.ts for one's own.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { explain, type Context, type Update } from "./core";
import {
  answersOf, highlightProblem, markId, momentsOf, newsFor, newsTo, ONLY_ME, outdated, reactId, readSeen, ROOM, SAYS, thanksId, writerOf,
  type Answered, type DoneLine, type HighlightEntry, type HighlightValue, type Moment, type News, type Say, type ThanksValue,
} from "./highlights";
import { addOwn, asEntries, dropOwn, followOwn, KEPT, readOwn, type OwnMark } from "./ownHighlights";
import { nameToKeep } from "./replies";
import { key, type Client } from "./service";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const SPEC: RoomSpec = { name: ROOM, validate: highlightProblem, failed: "Highlights could not be opened." };
const FULL = "This project holds as many highlights as it can. Taking back some of your own makes room.";
const NO_ENTRIES: HighlightEntry[] = [], NOBODY: Answered[] = [];

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
/** What was taken back, to put it back as it was. */
export type TakenBack = readonly (readonly [string, HighlightValue])[];
/** Words of thanks being written for one check-in. `words`: the line they are for, empty for all of it. */
export interface Writing { words: string; text: string }

export interface Highlights {
  shared: boolean;
  /** They can be read. */
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What everyone who sees them is in: "Launch", or "this project". */
  place: string; me: string;
  problem: string | null; retry(): void;
  moments: readonly Moment[];
  /** What is marked and thanked for in one check-in, and the short answers to it. */
  of(on: string): readonly Moment[]; answers(on: string): readonly Answered[];
  /** Gives or takes back one short answer. */
  answer(u: Update, say: Say): Went;
  thank(u: Update, line: DoneLine | null, text: string): Went;
  /** Marks a finished line. Taking it off is `takeBack`, or `unmark` on one's own line, which takes everybody's mark off it. */
  mark(u: Update, line: DoneLine): Went;
  unmark(m: Moment): Went;
  takeBack(m: Moment, entry: string): Promise<{ undo: TakenBack } | { why: string }>;
  putBack(what: TakenBack): Went;
  writing(on: string): Writing | undefined; write(on: string, what: Writing | null): void;
  /** What others said of my lines since I last looked. It stays for this visit until it is put away. */
  news: readonly News[]; seen(): void; putAway(): void;
  /** Something written offline that could not go after all. */
  lost: string | null;
  /** One of one's own check-ins was reworded. */
  reworded(was: Update, now: Update): void;
}

export function useHighlights({ on, ctx, client, feed }: { /** A project is shown, so they are everyone's. */ on: boolean; ctx: Context; client: Client; feed: Update[] | null }): Highlights {
  const { room, problem, retry } = useRoom<HighlightValue>(on, ctx, SPEC);
  const state = useCollabRoom<HighlightValue, never>(room);
  const open = !!room && state.room === room, self = room?.scope.self, me = on ? self?.id ?? "me" : ONLY_ME;
  const own = useOwn(!on, ctx, client);
  const entries = on ? open ? state.entries as HighlightEntry[] : NO_ENTRIES : own.entries;
  const names = useNames(ctx, client, on ? feed : null, on ? entries.map(e => e.by) : [], self);
  const nameOf = useCallback((id: string) => id === ONLY_ME ? "You" : names.get(id), [names]);
  const moments = useMemo(() => momentsOf(entries, { feed, me, shared: on, nameOf }), [entries, feed, me, on, nameOf]);
  const answers = useMemo(() => answersOf(entries, { me, nameOf }), [entries, me, nameOf]);
  const byCheckin = useMemo(() => { const all = new Map<string, Moment[]>(); for (const m of moments) all.set(m.on, [...(all.get(m.on) ?? []), m]); return all; }, [moments]);

  const ready = on ? open && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead : own.ready;
  const canWrite = on ? !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed" : own.ready;

  // ---------------------------------------------------------------- words of thanks that are not sent yet
  const [, tick] = useState(0), drafts = useRef(new Map<string, Writing>());
  const at = (checkin: string) => `${room?.scope.key ?? ""}\n${me}\n${checkin}`;
  const write = (checkin: string, what: Writing | null) => { if (what) drafts.current.set(at(checkin), what); else drafts.current.delete(at(checkin)); tick(n => n + 1); };

  // ---------------------------------------------------------------- writing to the room
  /** Writes whose own answer is still awaited: they say themselves what went wrong. */
  const awaited = useRef(new Set<string>());
  const [lost, setLost] = useState<{ room: Room<HighlightValue>; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    const gone = (id: string, value: unknown) => {
      if (awaited.current.has(id) || highlightProblem(id, value)) return;
      const v = value as HighlightValue;
      if (v.kind === "thanks" && v.text) write(v.on, { words: v.words, text: v.text });
      setLost({ room, text: v.kind === "thanks" ? `Your thanks to ${v.toName || "a teammate"} could not be sent. Press Thank under their check-in to try again.` : "Something you pressed while offline could not be saved. The page shows what the project has." });
    };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op === "set") gone(w.id, w.value);
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room, me]);
  /** Null as the value takes the entry out. */
  const put = async (writes: readonly (readonly [string, HighlightValue | null])[], what: string): Went => {
    if (!room) return `${what} Highlights are not open.`;
    const only = writes[0];
    if (!only) return null;
    setLost(null);
    for (const [id] of writes) awaited.current.add(id);
    try {
      if (writes.length > 1) await room.batch(writes.map(([id, value]) => value ? { op: "set" as const, id, value } : { op: "del" as const, id }));
      else if (only[1]) await room.update(only[0], only[1]);
      else await room.remove(only[0]);
      return null;
    } catch (e) { return whyNot(e, what, FULL, "It changed in the same moment. Try again."); }
    finally { for (const [id] of writes) awaited.current.delete(id); }
  };
  const roomFor = (id: string): boolean => !!room?.get(id) || entries.length < COLLAB_LIMITS.roomEntries;
  const myName = nameToKeep(self?.name);

  // My own short answers under check-ins that have left the list go when the room fills up. Once for each reading of the list.
  const tidied = useRef<Update[] | null>(null);
  useEffect(() => {
    if (!room || !canWrite || state.status !== "live" || !feed?.length || tidied.current === feed) return;
    tidied.current = feed;
    const old = outdated(entries, me, feed, Date.now(), COLLAB_LIMITS.roomEntries);
    if (old.length) void room.batch(old.map(id => ({ op: "del" as const, id }))).catch(() => { /* tried again with the next reading */ });
  }, [room, canWrite, state.status, feed, entries, me]);

  // ---------------------------------------------------------------- what others said of my lines, once
  const kv = (mini as Partial<typeof mini>).kv, seenKey = open && self ? key(ctx, `highlights-seen:${encodeURIComponent(self.id)}`) : "";
  /** `shown`: from when things count as new in this visit. `kept`: what is remembered on this device. */
  const [since, setSince] = useState<{ key: string; shown: number; kept: number } | null>(null);
  useEffect(() => {
    if (!seenKey) return;
    let live = true;
    const saved = kv ? kv.get<unknown>(seenKey, ctx.workspace) : Promise.resolve(null);
    // What was seen cannot be read: nothing is called new, rather than everything again.
    void saved.then(v => readSeen(v, Date.now()), () => Infinity).then(t => { if (live) setSince({ key: seenKey, shown: t, kept: t }); });
    return () => { live = false; };
  }, [seenKey, kv, ctx.workspace]);
  const from = since?.key === seenKey ? since : null;
  const news = useMemo(() => from && ready ? newsFor(moments, from.shown) : [], [from, ready, moments]);
  const seen = () => {
    const to = newsTo(news);
    if (!from || to <= from.kept) return;
    setSince({ ...from, kept: to });
    // Another window may have shown a later one.
    void kv?.get<unknown>(seenKey, ctx.workspace).then(v => { const had = (v as { to?: unknown } | null)?.to; return typeof had === "number" && had >= to ? undefined : kv.set(seenKey, { to }, ctx.workspace); }).catch(() => { /* shown again next time */ });
  };

  const say = async (what: string, change: () => Promise<void>): Went => { try { await change(); own.read(); return null; } catch (e) { return `${what} ${explain(e)}`; } };
  return {
    shared: on, ready, canWrite, offline: on && state.status === "offline", place: room?.scope.label.project || "this project", me,
    problem: on ? problem : own.problem, retry: on ? retry : own.read,
    moments, of: id => byCheckin.get(id) ?? [], answers: id => answers.get(id) ?? NOBODY,
    answer: (u, which) => {
      const id = reactId(u.id, me), had = room?.get(id)?.value, now = had?.kind === "react" ? had.say : [], on = !now.includes(which);
      const next = SAYS.map(s => s.id).filter(s => s === which ? on : now.includes(s));
      if (!roomFor(id)) return Promise.resolve(FULL);
      return put([[id, next.length ? { kind: "react", on: u.id, say: next, name: myName } : null]], on ? "Your answer was not sent." : "Your answer was not taken back.");
    },
    thank: async (u, line, text) => {
      const to = writerOf(u), id = thanksId(u.id, line?.words ?? "", me);
      if (!roomFor(id)) return FULL;
      const value: ThanksValue = { kind: "thanks", on: u.id, said: u.createdAt, words: line?.words ?? "", line: line?.line ?? "", to: to.id, toName: nameToKeep(to.name), text: text.trim(), name: myName };
      write(u.id, null);
      const failed = await put([[id, value]], "Your thanks were not sent.");
      if (failed) write(u.id, { words: value.words, text });
      return failed;
    },
    mark: (u, line) => {
      if (!on) return say("This line was not highlighted.", () => addOwn(client, ctx, { on: u.id, said: u.createdAt, ...line, at: Date.now() }));
      const who = writerOf(u), id = markId(u.id, line.words, me);
      return roomFor(id) ? put([[id, { kind: "mark", on: u.id, said: u.createdAt, ...line, who: who.id, whoName: nameToKeep(who.name), name: myName }]], "This line was not highlighted.") : Promise.resolve(FULL);
    },
    unmark: m => on ? put(m.marks.filter(x => m.mine || x.mine).map(x => [x.entry, null] as const), "It is still a highlight.") : say("It is still a highlight.", () => dropOwn(client, ctx, m)),
    takeBack: async (m, entry) => {
      if (!on) { const why = await say("It is still a highlight.", () => dropOwn(client, ctx, m)); return why ? { why } : { undo: [[entry, { kind: "mark", on: m.on, said: m.said, words: m.words, line: m.line, who: ONLY_ME, whoName: "You", name: "You" }]] }; }
      const e = room?.get(entry);
      if (!e || e.by !== me) return { why: "This is no longer here." };
      const why = await put([[entry, null]], "It was not taken back.");
      return why ? { why } : { undo: [[entry, e.value.kind === "thanks" ? { ...e.value, at: Math.min(e.value.at ?? e.at, e.at) } : e.value]] };
    },
    putBack: what => on ? put(what, "It was not put back.") : say("It was not put back.", async () => { for (const [, v] of what) if (v.kind === "mark") await addOwn(client, ctx, { on: v.on, said: v.said, words: v.words, line: v.line, at: Date.now() }); }),
    writing: id => drafts.current.get(at(id)), write,
    news, seen, putAway: () => { seen(); if (from) setSince({ ...from, shown: Math.max(from.shown, newsTo(news)), kept: Math.max(from.kept, newsTo(news)) }); },
    lost: lost && lost.room === room ? lost.text : null,
    reworded: (was, now) => { if (!on && own.has(was.id)) void followOwn(client, ctx, was, now).then(own.read, () => { /* the old words stay with the mark */ }); },
  };
}

/** One's own marks, read again whenever another window or the agent changes them. */
function useOwn(on: boolean, ctx: Context, client: Client): { entries: HighlightEntry[]; ready: boolean; problem: string | null; read(): void; has(checkin: string): boolean } {
  const [state, setState] = useState<{ ctx: Context; own: OwnMark[] | null; problem: string | null } | null>(null);
  const turn = useRef(0), k = key(ctx, KEPT);
  const read = useCallback(() => {
    const mine = ++turn.current;
    client.get<unknown>(k).then(readOwn).then(own => { if (mine === turn.current) setState({ ctx, own, problem: null }); },
      e => { if (mine === turn.current) setState(s => ({ ctx, own: s?.ctx === ctx ? s.own : null, problem: explain(e) })); });
  }, [client, ctx, k]);
  useEffect(() => {
    if (!on) return;
    read();
    const off = mini.on("storage.changed", (e: unknown) => {
      const c = e as { workspace?: string; key?: string } | null;
      if (c?.key === k && (!c.workspace || c.workspace === ctx.workspace)) read();
    });
    const back = mini.on("visibility", v => { if (v) read(); });
    return () => { turn.current++; off(); back(); };
  }, [on, read, k, ctx.workspace]);
  const here = on && state?.ctx === ctx ? state : null, entries = useMemo(() => here?.own ? asEntries(here.own) : NO_ENTRIES, [here?.own]);
  return { entries, ready: !!here?.own, problem: here?.problem ?? null, read, has: id => !!here?.own?.some(m => m.on === id) };
}
