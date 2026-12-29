// The project's shared list of open blockers, kept open while Check-ins shows a shared project. See openBlockers.ts, and askHelp.ts
// for whom somebody asked about one, and meet.ts for the meeting one will be talked about in.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { answerId, askable, askedOf, askId, askingFor, askProblem, needsOf, overAsks, type Asked, type Asking, type Need } from "./askHelp";
import type { Context, Update } from "./core";
import { plusDays, dayString } from "./days";
import { AHEAD_DAYS, choices, LIST_EVENTS, meetId, meetProblem, nextTurn, POINT_ADD, POINT_UNDO, readMeetings, readPoint, stillId, toRaise, whereOf, type Choice, type Meeting, type OnList, type Where } from "./meet";
import { clearedId, helpId, openBlockers, outdated, RECENT_MS, ROOM, wayKey, wayProblem, type OpenBlocker, type RoomEntry, type RoomValue, type WayList, type WayValue } from "./openBlockers";
import { blockersOf, nameToKeep } from "./replies";
import { listNames, type Person } from "./round";
import { isUnlistedAction, type Client } from "./service";
import { usePeople } from "./usePeople";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const WAY: RoomSpec = { name: ROOM, validate: (id, v) => wayProblem(id, v) && askProblem(id, v) && meetProblem(id, v), failed: "What is in the way could not be opened." };
const FULL = "This project’s list holds as much as it can right now.";
const LOST = "Something you pressed while offline could not be saved. The list shows what the project has.";
const NONE: WayList = { open: [], cleared: new Set() }, NO_ENTRIES: RoomEntry[] = [];
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

const DAY = 86_400_000;
/** The most people whose meetings are looked for. */
const LOOK_FOR = 6;

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
export interface Way extends WayList {
  /** The room can be read, so what is cleared is known. */
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What the list goes by, and what the project calls someone. */
  entries: readonly RoomEntry[]; nameOf(id: string): string | undefined;
  /** What everyone who sees it is in: "Launch", or "this project". */
  place: string;
  /** The room did not open, and there are blockers it is needed for. */
  problem: string | null; retry(): void;
  help(b: OpenBlocker, on: boolean): Went;
  clear(b: OpenBlocker): Went;
  /** Takes back that it was cleared. */
  reopen(b: OpenBlocker): Went;
  me: string;
  /** Whom its writer asked, and what they said. */
  asked(b: Pick<OpenBlocker, "key">): Asked[];
  /** What waits for my answer. */
  needs: Need[];
  /** Who can be asked; undefined while they are being read. */
  people: Person[] | undefined;
  ask(b: OpenBlocker, to: readonly Person[]): Went;
  /** Takes back the asks nobody has answered yet. */
  stopAsking(b: OpenBlocker): Went;
  /** Asks the people chosen while a check-in was written, now that it is posted. */
  askAbout(u: Update, list: readonly Asking[]): Went;
  /** On it, not me, a few words, or null to take back whichever it was. */
  answer(b: About, say: Answer | null): Went;
  /** Where it will be talked about, and what to ask its writer afterwards. */
  where(b: Pick<OpenBlocker, "key">): Where;
  /** What to call somebody, when that is known. */
  /** Asks Schedule for the next meetings its writer, whoever helps or this person is on. Null when it did not answer. */
  meetings(b: OpenBlocker): Promise<Choice[] | null>;
  /** Tells everyone which meeting it will be talked about in, or takes that back, off the meeting's list too. */
  bring(b: OpenBlocker, m: Meeting | null): Went;
  /** Puts it on that meeting's own list, where Schedule can. Said why when it did not. */
  toList(b: OpenBlocker, m: Meeting): Went;
  /** It is still in the way after that meeting. */
  still(b: OpenBlocker, m: Meeting): Went;
  /** Words being written as an answer, for each blocker. They are kept when the row moves, and come back when they could not be sent. */
  answers: ReadonlyMap<string, Writing>;
  /** Null closes the box. */
  write(b: About, text: string | null): void;
  /** What was pressed offline and then refused, once Mini was back online. */
  lost: string | null;
}

export type Answer = { say: "on" } | { say: "no"; instead?: Person } | { say: "words"; text: string };
/** A blocker as far as an answer needs it, also once it is off the list. */
export type About = Pick<OpenBlocker, "key" | "who" | "words" | "name" | "text">;
/** `back`: they were sent once and refused. */
export interface Writing { text: string; b: About; back?: true }
const NOWHERE: Where = { ahead: [] };
const NOBODY: Asked[] = [], NO_WORDS: ReadonlyMap<string, Writing> = new Map();
const idsIn = ({ value: v, by }: RoomEntry): string[] => v.kind === "cleared" || v.kind === "still" ? [] : v.kind === "ask" ? [v.to] : v.kind === "answer" && v.say === "no" && v.instead ? [by, v.instead.id] : [by];
/** Whether what the room holds is what was asked for. Another window of mine may have put it there. */
const isSaid = (now: RoomValue | undefined, wanted: RoomValue): boolean => {
  if (now?.kind === "meet" && wanted.kind === "meet") return now.event === wanted.event && now.start === wanted.start;
  if (now?.kind === "still" && wanted.kind === "still") return now.until >= wanted.until;
  if (now?.kind !== "answer" || wanted.kind !== "answer") return now?.kind === wanted.kind;
  return now.say === "words" ? wanted.say === "words" && now.text === wanted.text : wanted.say === "no" && now.instead?.id === wanted.instead?.id;
};

/** `typing`: there are blockers in the form, so the people who could be asked are read. `refresh`: reads the check-ins again. */
export function useOpenBlockers({ on, ctx, client, feed, typing = false, refresh }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null; typing?: boolean; refresh(): void }): Way {
  const { room, problem, retry } = useRoom<RoomValue>(on, ctx, WAY);
  const state = useCollabRoom<RoomValue, never>(room);
  const same = !!room && state.room === room, entries = same ? state.entries as RoomEntry[] : NO_ENTRIES;
  const self = room?.scope.self, me = self?.id ?? "me";
  const names = useNames(ctx, client, feed, entries.flatMap(idsIn), self);
  const minute = Math.floor(Date.now() / 60_000);
  const list = useMemo(() => on && feed ? openBlockers(feed, entries, me, id => names.get(id), Date.now()) : NONE, [on, feed, entries, me, names, minute]);

  const ready = same && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";

  const forMe = entries.some(e => e.value.kind === "ask" && e.value.to === me);
  const members = usePeople(ctx, client, feed, on && canWrite && (typing || forMe || list.open.some(b => b.mine)));
  const people = useMemo(() => feed ? askable(members, feed, me, Date.now()) : undefined, [members, feed, me]);
  const asked = useMemo(() => new Map(list.open.map(b => [b.key, askedOf(b, entries, me, id => names.get(id), members && [...members, { id: b.who, name: b.name }])])), [list, entries, me, names, members]);
  // A meeting begins and ends while the page is open, with nothing said by anybody.
  const [turn, setTurn] = useState(0);
  const where = useMemo(() => { const now = Date.now(); return new Map(list.open.map(b => [b.key, whereOf(b, entries, me, id => names.get(id), now)])); }, [list, entries, me, names, minute, turn]);
  useEffect(() => {
    const now = Date.now(), next = nextTurn([...where.values()], now);
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setTurn(n => n + 1), Math.min(next - now + 50, DAY));
    return () => clearTimeout(timer);
  }, [where]);
  const needs = useMemo(() => needsOf(list.open, b => asked.get(b.key) ?? NOBODY), [list, asked]);

  // This app is not told when a teammate posts, but an ask comes at once. One about a check-in this page does not have makes it
  // read the list again, once.
  const again = useRef(refresh), looked = useRef(new Set<string>());
  again.current = refresh;
  useEffect(() => {
    if (!feed) return;
    const unknown = entries.flatMap(({ value: v, by, at, pending }) => v.kind === "ask" && v.who === by && !pending && Date.now() - at < RECENT_MS && !looked.current.has(v.on) && !feed.some(u => u.id === v.on) ? [v.on] : []);
    if (!unknown.length) return;
    for (const id of unknown) looked.current.add(id);
    again.current();
  }, [feed, entries]);

  const [answers, setAnswers] = useState<{ room: Room<RoomValue>; map: ReadonlyMap<string, Writing> } | null>(null);
  const setWriting = useCallback((key: string, change: (was: Writing | undefined) => Writing | null) => {
    if (!room) return;
    setAnswers(a => {
      const map = new Map(a?.room === room ? a.map : []), next = change(map.get(key));
      if (next) map.set(key, next); else map.delete(key);
      return { room, map };
    });
  }, [room]);
  /** Words that could not be sent are in their box again, before any typed since. */
  const giveBack = useRef((_: RoomValue) => {});
  giveBack.current = v => {
    if (v.kind !== "answer" || v.say !== "words") return;
    const key = wayKey(v.who, v.words), b = list.open.find(x => x.key === key) ?? { key, who: v.who, words: v.words, name: names.get(v.who) || "Someone", text: v.words };
    setWriting(key, was => ({ b, text: was?.text.trim() && was.text !== v.text ? `${v.text} ${was.text}` : v.text, back: true }));
  };

  /** Writes whose own answer is still awaited, how many for each entry: they say themselves what went wrong. */
  const awaited = useRef(new Map<string, number>());
  const [lost, setLost] = useState<{ room: Room<RoomValue>; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    /** Another window of this person's may have said the same in the meantime. Then nothing is lost. */
    const gone = (id: string, wanted: RoomValue | undefined) => {
      const now = room.get(id)?.value;
      if (awaited.current.has(id) || (wanted ? isSaid(now, wanted) : !now)) return;
      setLost({ room, text: LOST });
      if (wanted) giveBack.current(wanted);
    };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine as RoomValue | undefined)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op !== "arr") gone(w.id, w.op === "set" ? w.value as RoomValue : undefined);
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  // Once for each reading of the check-ins, since they say what the list still goes by.
  const tidied = useRef<{ room: Room<RoomValue>; feed: Update[] } | null>(null);
  useEffect(() => {
    if (!room || !same || !canWrite || state.status !== "live" || !feed?.length || (tidied.current?.room === room && tidied.current.feed === feed)) return;
    tidied.current = { room, feed };
    // An ask goes as soon as its blocker is off my list, so nobody is waited for who could not know.
    const old = [...new Map([...outdated(entries, me, list, Date.now(), COLLAB_LIMITS.roomEntries), ...overAsks(entries, feed, me)].map(o => [o.id, o])).values()];
    if (old.length) void room.batch(old.map(o => ({ op: "del" as const, id: o.id, ifSeq: o.seq }))).catch(() => { /* tried again with the next reading */ });
  }, [room, same, canWrite, state.status, feed, entries, me, list]);

  /**
   * Makes each entry be there with this value, or be gone. It says what is wanted and not "the other way round", and the room shows
   * it at once and sends in order, so a second press while the first is on its way is neither lost nor turned about.
   */
  const put = async (wanted: readonly (readonly [string, RoomValue | null])[], what: string): Went => {
    if (!room) return `${what} The list is not open.`;
    const writes = wanted.filter(([id, value]) => value || room.get(id)), [only] = writes;
    if (!only) return null;
    setLost(null);
    for (const [id] of writes) awaited.current.set(id, (awaited.current.get(id) ?? 0) + 1);
    try {
      if (writes.length > 1) await room.batch(writes.map(([id, value]) => value ? { op: "set" as const, id, value } : { op: "del" as const, id }));
      else if (only[1]) await room.update(only[0], only[1]);
      else await room.remove(only[0]);
      return null;
    } catch (e) {
      // My other window was first and wanted the same.
      const there = writes.every(([id, value]) => { const now = room.get(id); return value ? now?.by === me && isSaid(now.value, value) : !now; });
      return codeOf(e) === "collab_conflict" && there ? null : whyNot(e, what, FULL, "It changed in the same moment. Try again.");
    } finally {
      for (const [id] of writes) {
        const left = (awaited.current.get(id) ?? 1) - 1;
        if (left) awaited.current.set(id, left); else awaited.current.delete(id);
      }
    }
  };
  const myName = nameToKeep(self?.name);
  const about = (b: Pick<OpenBlocker, "who" | "words">, kind: WayValue["kind"]): WayValue => ({ kind, who: b.who, words: b.words, name: myName });
  const askOf = (b: Pick<OpenBlocker, "key" | "words">, p: Person, on: string) => [askId(b.key, p.id), { kind: "ask", who: me, words: b.words, name: myName, to: p.id, toName: nameToKeep(p.name), on }] as const;
  const notAsked = (to: readonly Person[]) => `${listNames(to.map(p => p.name))} ${to.length === 1 ? "was" : "were"} not asked.`;
  /** Those who are asked or helping already are left as they are: a second ask would put their answer away. */
  const fresh = (key: string, to: readonly Person[]) => {
    const b = list.open.find(x => x.key === key), has = new Set([me, ...(asked.get(key) ?? []).map(a => a.id), ...(b?.helpers ?? []).map(h => h.id)]);
    return to.filter(p => !has.has(p.id));
  };
  /** Whoever is on it after all takes back their "not me". Words they left stay. */
  const saidNo = (b: Pick<OpenBlocker, "key">) => { const v = room?.get(answerId(b.key, me))?.value; return v?.kind === "answer" && v.say === "no"; };
  const meetings = async (b: OpenBlocker): Promise<Choice[] | null> => {
    const now = Date.now(), from = dayString(now), days = { from, to: plusDays(from, AHEAD_DAYS), limit: 100 };
    // The list does not say who is on an event by their ids, only by name, so it is asked for each of them.
    const lists = await Promise.all([...new Set([me, b.who, ...b.helpers.map(h => h.id)])].slice(0, LOOK_FOR).map(async id => {
      const found = readMeetings(await client.invoke(LIST_EVENTS, { ...days, person: id }).catch(() => null), now);
      return found && { id, meetings: found };
    }));
    const read = lists.filter(l => l !== null);
    return read.length ? choices(read) : null;
  };
  const meetOf = (b: OpenBlocker, m: Meeting, point?: OnList): RoomValue => ({ kind: "meet", who: b.who, words: b.words, name: myName, event: m.event, day: m.day, title: m.title, start: m.start, end: m.end, ...(point ? { point } : {}) });
  /** What Schedule says to one of its two actions for a line; null where it has none, and then the words are opened with the meeting. */
  const onList = async (action: string, input: object): Promise<Record<string, unknown> | null> => {
    try { return await client.invoke<Record<string, unknown> | null>(action, { ...input, expectedWorkspace: ctx.workspace }) ?? {}; } catch (e) { return isUnlistedAction(e) ? null : {}; }
  };
  const why = (said: unknown, otherwise: string) => (typeof said === "string" && said ? said : otherwise);
  const bring = async (b: OpenBlocker, m: Meeting | null): Went => {
    const id = meetId(b.key, me), was = room?.get(id)?.value, had = was?.kind === "meet" ? readPoint(was.point) : undefined;
    const failed = await put([[id, m && meetOf(b, m)]], m ? "The others were not told about the meeting." : "The meeting still shows for everyone.");
    if (failed || m || !had?.added) return failed;
    const said = await onList(POINT_UNDO, { id: had.id, version: had.version });
    return !said || said.removed === true ? null : why(said.message, "It is still on the meeting’s list. Take it off there.");
  };
  const toList = async (b: OpenBlocker, m: Meeting): Went => {
    const id = meetId(b.key, me), said = await onList(POINT_ADD, { key: m.event, start: m.start, text: toRaise(b) }), point = said ? readPoint(said) : undefined;
    if (!said) return null;
    if (!point) return why(said.message, "It is not on the meeting’s list yet. Open the meeting to add it.");
    // Taken back while Schedule was asked: then it goes off the list too. The same words that were there before stay.
    const now = room?.get(id)?.value;
    if (now?.kind !== "meet" || now.event !== m.event || now.start !== m.start) { if (point.added) await onList(POINT_UNDO, { id: point.id, version: point.version }); return null; }
    // Not saved, it only has its way to add the words still, and Schedule adds the same words once.
    await put([[id, meetOf(b, m, point)]], "");
    return null;
  };
  return {
    ...list, entries, nameOf: id => names.get(id), ready, canWrite, offline: state.status === "offline",
    place: room?.scope.label.project || "this project",
    problem: list.open.length ? problem : null, retry,
    help: (b, yes) => put([[helpId(b.key, me), yes ? about(b, "help") : null], ...(yes && saidNo(b) ? [[answerId(b.key, me), null] as const] : [])], yes ? "The others were not told that you can help." : "You are still down as helping."),
    clear: b => put([[clearedId(b.key), about(b, "cleared")]], "It is still on the list."),
    reopen: b => put([[clearedId(b.key), null]], "It was not put back on the list."),
    me, needs, people, meetings,
    where: b => where.get(b.key) ?? NOWHERE,
    bring, toList,
    still: (b, m) => put([[stillId(b.key), { kind: "still", who: b.who, words: b.words, name: myName, until: m.end }]], "That was not saved."),
    asked: b => asked.get(b.key) ?? NOBODY,
    ask: (b, to) => { const now = fresh(b.key, to), on = b.updates[0]; return on ? put(now.map(p => askOf(b, p, on)), notAsked(now)) : Promise.resolve(null); },
    stopAsking: b => {
      const list = (asked.get(b.key) ?? []).filter(a => !a.helping && !a.said);
      return put(list.map(a => [askId(b.key, a.id), null] as const), `${listNames(list.map(a => a.name))} ${list.length === 1 ? "is" : "are"} still asked.`);
    },
    askAbout: (u, chosen) => {
      const to = blockersOf(u).flatMap(b => { const key = wayKey(me, b.words); return fresh(key, askingFor(chosen, b.words)).map(p => ({ b: { key, words: b.words }, p })); });
      return put(to.map(({ b, p }) => askOf(b, p, u.id)), notAsked([...new Map(to.map(({ p }) => [p.id, p])).values()]));
    },
    answer: (b, say) => {
      const help = helpId(b.key, me), answer = answerId(b.key, me), base = { kind: "answer" as const, who: b.who, words: b.words, name: myName };
      if (say?.say === "on") return put([[help, about(b, "help")], ...(saidNo(b) ? [[answer, null] as const] : [])], `${b.name} was not told.`);
      if (!say) return put([[help, null], [answer, null]], "Your answer was not taken back.");
      if (say.say === "words") return put([[answer, { ...base, say: "words", text: say.text }]], `${b.name} did not get your answer.`);
      return put([[answer, { ...base, say: "no", ...(say.instead ? { instead: { id: say.instead.id, name: nameToKeep(say.instead.name) } } : {}) }], [help, null]], `${b.name} was not told.`);
    },
    answers: answers && answers.room === room ? answers.map : NO_WORDS,
    write: ({ key, who, words, name, text: line }, text) => setWriting(key, was => text === null ? null : { b: { key, who, words, name, text: line }, text, ...(was?.back && text ? { back: true as const } : {}) }),
    lost: lost && lost.room === room ? lost.text : null,
  };
}
