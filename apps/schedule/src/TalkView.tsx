// What to talk about: the room the points live in, and what the event dialog shows of them (talk.ts has the rules). The room is
// opened beside the shared schedule and only there: a personal workspace has none, and an Only me event never shows this.
//
// Who may do what: everyone who may write adds points, ticks any of them off and changes their order. A point's words are only
// ever its author's to change. It is removed by its author, or by the event's host, who runs the meeting: a point that does
// not belong there should not have to be ticked off as if it had been talked about.
//
// Once the meeting has begun the same section keeps what came of it (cameOfIt.ts, OutcomeRows.tsx): the outcome of a point, a
// decision of its own, and the next steps. Afterwards it opens on those, with the rest of the points behind one button.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, CollabError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Checkbox, ErrorNote, Icon, TextArea, useCollabRoom, useListMotion, actionsHere } from "@mini/kit";
import type { EventKind, Person, ScheduleEvent, Stored } from "./model";
import { useParts } from "./partsMotion";
import {
  LINE_MAX, STEPS_MAX, DECISIONS_MAX, isEmpty, isLeftId, leftNews, leftProblem, looseOf, outcomeId, pointOf, readLeft, staleLeft, stepId, summaryText, taskId, doneId, NOTHING,
  type Decided, type Left, type LeftOp, type LeftValue, type NextStep, type Outcome, type Step, type StepTask,
} from "./cameOfIt";
import { DecisionRow, OutcomeLine, RowMenu, StepForm, StepRow, type RowItem, type StepDraft } from "./OutcomeRows";
import { copyText } from "@mini/kit/src/copyText";
import { earlierTimes, isHere, sinceLast, sinceSaid, type Carried, type Earlier } from "./earlier";
import { EditLine, OWN_ESCAPE } from "./EditLine";
import { stepsOf, type StepOf } from "./nextSteps";
import { PointSets } from "./StartFrom";
import { allSaid, type Said } from "./saidFound";
import { useStands } from "./stepStands";
import { addSharedSaid, addSharedTip, stepsFrom } from "./sharedTodos";
import { useSharedTodos } from "./useSharedTodos";
import { LIST_TASKS, MAKE_TASK, makeTask, taskInput, type Made, type StepRoom } from "./stepTask";
import {
  AGENDA_MAX, BATCH_MAX, DAY, KEEP_LEFT_DAYS, NAME_MAX, PASTE_MAX, POINT_MAX, TALK_ROOM, addOps, cut, followId, homesOf, lastTime, linesOf, linesProblem, linkId, moveOps, newsOf, oneLine, placeId, pointsSaid, readTalk,
  removeOps, staleTalk, talkProblem, tickId, type LastTime, type Link, type Meeting, type Place, type Point, type TalkEntry, type TalkOp, type TalkPoint, type TalkValue,
} from "./talk";
import { begunProblem, isBegunId, staleBegun, type Begun } from "./begun";
import { countedLinks, isTurnsId, readTurns, staleTurns, turnsProblem, type TurnsValue } from "./turns";

type Kept = TalkValue | LeftValue | TurnsValue | Begun;
export type TalkRoom = CollabRoom<Kept, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NO_WRITE = "Your role can see the points here, but not change them.";
const CHANGED = "This schedule changed. Open the event again.";
const NOT_OPENED = "What to talk about could not be loaded.";
const GONE = "That point was removed a moment ago.";
const NONE: readonly TalkEntry[] = [];
/** One room holds all of it; each kind of entry is checked by the module that knows it. */
const keptProblem = (id: string, value: unknown): string | null => (isLeftId(id) ? leftProblem(id, value) : isTurnsId(id) ? turnsProblem(id, value) : isBegunId(id) ? begunProblem(id, value) : talkProblem(id, value));
/** A task is given up before its place is free for someone else, so an approval that comes late makes no second one. */
const CREATE_MS = 150_000;
/** Somebody else wrote an outcome first: whose words are there now, so the person can choose. */
class FirstError extends Error { constructor(readonly theirs: Decided) { super(`${theirs.name} wrote “${cut(theirs.text, 80)}” there a moment ago. Press Enter to use your words instead, or Escape to keep that.`); } }
/** What an outcome was to be written on is gone: the point, or the outcome itself. */
class GoneError extends Error { constructor(readonly what: "point" | "outcome") { super(what === "point" ? "That point was removed a moment ago. Press Enter to keep your words as a decision." : "That was removed a moment ago. Press Enter to write it again."); } }
export const writeProblem = (e: unknown): string =>
  isCollabPermissionError(e) ? NO_WRITE
    : e instanceof CollabConflictError ? "That point changed in another window. Look at it, then try again."
    : e instanceof CollabError && (e as { collabCode?: unknown }).collabCode === "collab_too_large" ? "There is no room for more points in this schedule. Remove some, then try again."
    : e instanceof Error ? e.message : String(e);

/** Where words that were not saved go next: over somebody else's, or on their own once the point is gone. */
export function wordsBack(e: unknown, was: { about: TalkPoint | null; was: Decided | null }): { about: TalkPoint | null; was: Decided | null } {
  const gone = e instanceof GoneError ? e.what : null;
  return { about: gone === "point" ? null : was.about, was: e instanceof FirstError ? e.theirs : gone ? null : was.was };
}

export interface TalkRoomView {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  me: Person | null;
  points: (m: Pick<Meeting, "event" | "day">) => readonly TalkPoint[];
  /** Whether that day of a series or a later one has anything to talk about, or anything that came of it. */
  from: (event: string, day: string) => boolean;
  /** How many points are still open. */
  open: (event: string, day: string) => number;
  last: (m: Meeting) => LastTime | null;
  /** The earlier times of a repeating event that left something, the latest first (earlier.ts). */
  earlier: (m: Pick<Meeting, "event" | "start">) => Earlier[];
  /** What became of their next steps, for the time that comes next (earlier.ts): the open ones, then the done ones. */
  carried: (m: Meeting) => Carried[];
  /** Adds what fits of `lines`, in one go, once the room is open. Answers how many that were. */
  add: (m: Meeting, lines: readonly string[]) => Promise<number>;
  edit: (p: TalkPoint, text: string) => Promise<void>;
  tick: (p: TalkPoint, done: boolean) => Promise<void>;
  /** Answers where the point now stands, from 1, or 0 when it stayed. */
  move: (m: Meeting, id: string, to: (at: number, count: number) => number) => Promise<number>;
  /** Answers what puts it back, when it was this person's own. */
  remove: (p: TalkPoint) => Promise<(() => Promise<void>) | null>;
  /** Brings last time's open points here. Answers how many, and what takes them back. */
  bring: (m: Meeting, from: LastTime) => Promise<{ count: number; undo: () => Promise<void> }>;
  /** What this time of the event left behind. */
  left: (m: Pick<Meeting, "event" | "day">) => Left;
  /** Writes what a point came to, or a decision of its own, and ticks the point off. `was`: the outcome that is being changed. */
  decide: (m: Meeting, about: TalkPoint | null, text: string, was: Decided | null) => Promise<void>;
  /** Answers what puts it back. */
  undecide: (d: Decided) => Promise<() => Promise<void>>;
  addStep: (m: Meeting, step: StepDraft) => Promise<void>;
  /** Adds several in one go. `fresh` picks them from what the meeting lists right then. Answers how many, and what takes them back. */
  addSteps: (m: Meeting, fresh: (has: readonly string[], room: number) => readonly StepDraft[]) => Promise<{ count: number; undo: () => Promise<void> }>;
  editStep: (s: NextStep, step: StepDraft) => Promise<void>;
  /** Says that a step is done, or not after all. */
  finishStep: (s: NextStep, done: boolean) => Promise<void>;
  /** Every next step in the room with the time of the event it comes from. */
  steps: () => StepOf[];
  /** Everything written down in the room's meetings, to search through (saidFound.ts). */
  said: () => Said[];
  /** Answers what puts it back, when it was this person's own. */
  removeStep: (s: NextStep) => Promise<(() => Promise<void>) | null>;
  /** The Board can take a task here. False until it was asked (`lookForBoard`). */
  board: boolean;
  lookForBoard: () => void;
  makeTask: (s: NextStep, meeting: { title: string; when: string }) => Promise<Made>;
  /** Once one date of a series is an event by itself, or with `onwards` a series with every later date: the points of those dates go with it. */
  follow: (from: Link, to: string) => Promise<void>;
  /** What was typed and not added, by the time of the event it was typed for: closing the dialog keeps it. */
  drafts: Map<string, string>;
  /** Says that these new events follow a time of another one, so that they are one family with it. */
  followUp: (from: Pick<Meeting, "event" | "start">, made: readonly string[]) => Promise<void>;
  /** The time an event was made to follow, for everyone here; null when it follows none. */
  follows: (event: string) => Pick<Meeting, "event" | "day" | "start"> | null;
  /** The room itself, for who takes turns (useTurns.ts): it is kept there too. */
  kept: {
    entries: readonly TalkEntry[]; events: ReadonlyMap<string, ScheduleEvent>; names: ReadonlyMap<string, string>;
    /** Both this room and the schedule are as the Portal has them, and this person may write. */ live: boolean;
    /** The room for a write, only while the page is still where it belongs. */ at: () => { mine: TalkRoom; self: Person; events: ReadonlyMap<string, ScheduleEvent> };
  };
  retry: () => void;
}

/** `room`: the shared schedule, and `read` whether it was. `owns`: the page is still in the workspace the room belongs to. */
export function useTalk({ room, read, stored, known, now, owns, shown }: {
  room: EventRoom | null; read: boolean; stored: Stored[]; known: Person[]; now: number; owns: () => boolean; /** Next steps may be on screen, so how their tasks stand is asked. */ shown: boolean;
}): TalkRoomView {
  const [opened, setOpened] = useState<{ of: EventRoom; room: TalkRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<TalkRoom | null>(null);
  const waiting = useRef<{ go: () => void; stop: (e: Error) => void }[]>([]);
  const drafts = useRef(new Map<string, string>());
  /** The room did not open, or is not there any more: there is nothing to wait for until somebody tries again. */
  const failedNow = useRef(false), overNow = useRef(false);
  /** Whoever waits for the room to open goes on, or is told why not. */
  const settle = (problem?: string) => { for (const w of waiting.current.splice(0)) if (problem) w.stop(new Error(problem)); else w.go(); };
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: TalkRoom | null = null;
    setFailed(false); failedNow.current = false;
    const open = async () => {
      const r = await (mini as { collab: MiniCollab }).collab.room<Kept, never>(TALK_ROOM, { validate: keptProblem, presenceMs: 0, notifySetConfirmation: true /* a swap is only known to count once it is stored */ });
      // The workspace can change while a room opens: points stay with the schedule they were written beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r });
    };
    open().catch(() => { if (alive) { setFailed(true); failedNow.current = true; settle(NOT_OPENED); } });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);
  // Another schedule: nothing typed or pressed for the last one is written here.
  useEffect(() => () => { settle(CHANGED); drafts.current.clear(); }, [room]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<Kept, never>(mine);
  const ready = mine !== null && read && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const isReady = useRef(ready);
  isReady.current = ready;
  useEffect(() => { if (ready) settle(); }, [ready]);
  // One that this person may not read any more, or that was closed, does not come back by itself.
  const over = !room || !self?.id || (mine !== null && (rs.status === "closed" || rs.status === "access-removed"));
  overNow.current = over;
  useEffect(() => { if (over) settle(NOT_OPENED); }, [over]);
  const events = useMemo(() => new Map(stored.filter((s) => !s.private).map((s) => [s.id, s.value])), [stored]);
  const names = useMemo(() => new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name])), [known]);
  const talk = useMemo(() => readTalk(ready ? rs.entries as TalkEntry[] : [], events, names), [ready, rs.entries, events, names]);
  const tasks = useMemo(() => (ready ? (rs.entries as TalkEntry[]).filter((e) => e.id.startsWith("k~") && (e.value as StepTask).state === "made").length : 0), [ready, rs.entries]);
  const stands = useStands(room?.scope.key ?? null, tasks, shown);
  const left = useMemo(() => { const all = ready ? rs.entries as TalkEntry[] : []; return readLeft(all, homesOf(all, events), names, now, stands); }, [ready, rs.entries, events, names, now, stands]);
  // Which board and whether there is one is the workspace's: asked once for each, when there is first a step to make a task of.
  const [board, setBoard] = useState<{ of: EventRoom; here: boolean } | null>(null);
  const looking = useRef<EventRoom | null>(null);

  // Once for each opening, after both rooms were read: what this person wrote here that no longer says anything.
  const pruned = useRef(new WeakSet<TalkRoom>());
  const settled = read && room?.status === "live";
  useEffect(() => {
    if (!mine || !room || !self?.id || rs.status !== "live" || rs.readOnly || !settled || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const all = mine.entries() as TalkEntry[], exists = (id: string) => room.get(id) !== undefined;
    const turns = readTurns(all, events, { now: Date.now() }), counted = countedLinks(all, turns);
    const ids = [...staleTalk(all, self.id, Date.now(), events, exists).filter((id) => !counted.has(id)), ...staleLeft(all, self.id, Date.now(), homesOf(all, events), exists), ...staleTurns(all, self.id, Date.now(), turns, exists), ...staleBegun(all, self.id, Date.now(), exists)].slice(0, BATCH_MAX);
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, room, self?.id, rs.status, rs.readOnly, settled]);

  const latest = useRef(events);
  latest.current = events;
  const at = () => {
    if (!mine || !self || live.current !== mine || !owns()) throw new Error(CHANGED);
    return { mine, self: { id: self.id, name: self.name }, events: latest.current };
  };
  /** The room as it is now, only while the page is still where it belongs. */
  const here = () => {
    const { mine, self } = at();
    // Read again at each press: two quick presses come before the next draw.
    const all = mine.entries() as TalkEntry[];
    return { mine, self, now: readTalk(all, latest.current, names), left: readLeft(all, homesOf(all, latest.current), names, Date.now()) };
  };
  const current = useRef(here);
  current.current = here;
  const opening = () => (isReady.current ? Promise.resolve() : failedNow.current || overNow.current ? Promise.reject(new Error(NOT_OPENED)) : new Promise<void>((go, stop) => { waiting.current.push({ go, stop }); }));
  const write = (r: TalkRoom, ops: (TalkOp | LeftOp)[]): Promise<void> => (ops.length > 0 ? r.batch(ops) : Promise.resolve());
  /** Where somebody wrote first, theirs stays and the rest is written. */
  const writeWhereFree = (r: TalkRoom, ops: (TalkOp | LeftOp)[]) => write(r, ops).catch((e) => { if (!(e instanceof CollabConflictError)) throw e; });
  /** Back only into the room it was taken from, and never over what somebody wrote there since, also when that is still on its way here. */
  const putBack = (from: TalkRoom, was: { op: "set"; id: string; value: Kept }[]) => async () => {
    const back = current.current();
    if (back.mine !== from) throw new Error(CHANGED);
    await writeWhereFree(back.mine, was.filter((o) => !back.mine.get(o.id)).map((o) => ({ ...o, ifSeq: 0 })) as (TalkOp | LeftOp)[]);
  };
  const still = (r: TalkRoom, p: TalkPoint) => { const e = r.get(p.id); if (!e || e.by !== p.by) throw new Error(GONE); return e; };
  const placeOf = (m: Pick<Meeting, "event" | "start">): Place => {
    const event = latest.current.get(m.event);
    if (!event) throw new Error(CHANGED);
    return { event: m.event, start: m.start, of: event.start };
  };

  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    // Until this room says so itself, what the schedule beside it says: one role holds for both.
    readOnly: ready ? rs.readOnly : room?.readOnly ?? true, offline: rs.status === "offline", me: self ? { id: self.id, name: self.name } : null, drafts: drafts.current,
    points: (m) => talk.of(m.event, m.day),
    from: (event, day) => talk.all.some((p) => p.home.event === event && p.home.day >= day) || left.from(event, day),
    open: (event, day) => talk.of(event, day).filter((p) => !p.done).length,
    last: (m) => (ready ? lastTime(talk, m, events, now) : null),
    earlier: (m) => (ready ? earlierTimes({ talk, left, events, meeting: m }) : []),
    carried: (m) => (ready ? sinceLast({ talk, left, events, meeting: m, now }) : []),
    add: async (m, lines) => {
      await opening();
      const at = current.current(), points = at.now.of(m.event, m.day);
      const fit = lines.slice(0, Math.max(0, Math.min(PASTE_MAX, AGENDA_MAX - points.length)));
      await write(at.mine, addOps(fit, { place: placeOf(m), points, me: at.self, now: Date.now(), newKey: () => crypto.randomUUID() }));
      return fit.length;
    },
    edit: async (p, text) => {
      const at = here(), entry = still(at.mine, p);
      // `p` is as it was when the editing began: words changed in another window since are not written over.
      await at.mine.update(p.id, { ...(entry.value as Point), text }, p.pending ? undefined : { ifSeq: p.seq });
    },
    tick: async (p, done) => {
      const at = here();
      still(at.mine, p);
      const id = tickId(p.id);
      await write(at.mine, done ? [{ op: "set", id, value: { done: true } }] : at.mine.get(id) ? [{ op: "del", id }] : []);
    },
    move: async (m, id, to) => {
      const at = here(), points = at.now.of(m.event, m.day), from = points.findIndex((p) => p.id === id);
      if (from < 0) throw new Error(GONE);
      const ops = moveOps(points, id, to(from, points.length));
      await write(at.mine, ops);
      return ops.length > 0 ? Math.min(points.length - 1, Math.max(0, to(from, points.length))) + 1 : 0;
    },
    remove: async (p) => {
      const at = here(), came = at.left(p.home.event, p.home.day).outcomes.filter((d) => d.point === p.id);
      // What it came to here goes with it: without the point it would stand there as a decision of its own.
      const ops = [...removeOps(p.id, (id) => at.mine.get(id) !== undefined), ...came.map((d) => ({ op: "del" as const, id: d.id }))];
      if (!ops.some((o) => o.id === p.id)) return null;
      const was = ops.map((o) => ({ op: "set" as const, id: o.id, value: at.mine.get(o.id)?.value as Kept }));
      await write(at.mine, ops);
      // Only its author's own word makes a point, so what the host took away the host cannot write again.
      return p.by !== at.self.id ? null : async () => { if (!at.mine.get(p.id)) await putBack(at.mine, was)(); };
    },
    bring: async (m, from) => {
      const at = here(), place = placeOf(m), room = AGENDA_MAX - at.now.of(m.event, m.day).length;
      // Another window may have been first: what is ticked, gone or here already stays as it is.
      const left = from.points.filter((p) => at.now.all.some((q) => q.id === p.id && !q.done && q.home.event === p.home.event && q.home.day === p.home.day)).slice(0, Math.max(0, Math.min(room, BATCH_MAX)));
      const undo = left.map((p): TalkOp => { const id = placeId(p.id), was = at.mine.get(id)?.value as Place | undefined; return was ? { op: "set", id, value: was } : { op: "del", id }; });
      const seen = (id: string) => { const e = at.mine.get(id); return e?.pending ? {} : { ifSeq: e?.seq ?? 0 }; };
      // Somebody else can bring them at the same moment, here or to another meeting: then theirs stands, and an Undo leaves it.
      await writeWhereFree(at.mine, left.map((p) => ({ op: "set" as const, id: placeId(p.id), value: place, ...seen(placeId(p.id)) })));
      const isHere = (r: TalkRoom, id: string) => { const v = r.get(id)?.value as Place | undefined; return v?.event === place.event && v.start === place.start; };
      return { count: left.filter((p) => isHere(at.mine, placeId(p.id))).length, undo: async () => {
        const back = current.current();
        if (back.mine !== at.mine) throw new Error(CHANGED);
        // One that somebody brought further since, or removed, is left.
        await writeWhereFree(back.mine, undo.filter((o) => isHere(back.mine, o.id) && back.mine.get(o.id)?.by === at.self.id).map((o) => ({ ...o, ...seen(o.id) })));
      } };
    },
    left: (m) => left(m.event, m.day),
    decide: async (m, about, text, was) => {
      const at = here(), place = placeOf(m), found = at.left(m.event, m.day).outcomes.find((d) => (about ? d.point === about.id : d.id === was?.id));
      if (about && !at.mine.get(about.id)) throw new GoneError("point");
      if (was && !found) throw new GoneError("outcome");
      // Somebody else's words came in while these were typed.
      if (found && found.seq !== was?.seq) throw new FirstError(found);
      const id = found?.id ?? outcomeId(about?.id ?? `p~${crypto.randomUUID()}~${at.self.id}`, m.start), had = at.mine.get(id)?.value as Outcome | undefined;
      const value: Outcome = { ...(had ?? { ...place, at: Date.now() }), text, name: cut(at.self.name, NAME_MAX), ...(about ? { about: about.text } : {}) };
      const tick = about && !at.mine.get(tickId(about.id)) ? [{ op: "set" as const, id: tickId(about.id), value: { done: true as const } }] : [];
      try { await write(at.mine, [{ op: "set", id, value, ...(found?.pending ? {} : { ifSeq: found?.seq ?? 0 }) }, ...tick]); }
      catch (e) {
        const theirs = e instanceof CollabConflictError && live.current === at.mine && current.current().left(m.event, m.day).outcomes.find((d) => d.id === id);
        throw theirs ? new FirstError(theirs) : e;
      }
    },
    undecide: async (d) => {
      const at = here(), value = at.mine.get(d.id)?.value;
      if (!value) return async () => {};
      await write(at.mine, [{ op: "del", id: d.id, ...(d.pending ? {} : { ifSeq: d.seq }) }]);
      return putBack(at.mine, [{ op: "set", id: d.id, value }]);
    },
    addStep: async (m, step) => {
      const at = here();
      if (at.left(m.event, m.day).steps.length >= STEPS_MAX) throw new Error("This is as many next steps as one meeting holds.");
      const value: Step = { ...placeOf(m), text: step.text, who: step.who, ...(step.due ? { due: step.due } : {}), at: Date.now(), name: cut(at.self.name, NAME_MAX) };
      await write(at.mine, [{ op: "set", id: stepId(crypto.randomUUID(), at.self.id), value }]);
    },
    addSteps: async (m, fresh) => {
      const at = here(), has = at.left(m.event, m.day).steps, now = Date.now(), name = cut(at.self.name, NAME_MAX), place = placeOf(m);
      const ops = fresh(has.map((s) => s.text), Math.max(0, STEPS_MAX - has.length)).slice(0, BATCH_MAX).map((step, i) => ({ op: "set" as const, id: stepId(crypto.randomUUID(), at.self.id),
        value: { ...place, text: step.text, who: step.who, ...(step.due ? { due: step.due } : {}), at: now + i, name } satisfies Step }));
      await write(at.mine, ops);
      return { count: ops.length, undo: async () => {
        const back = current.current();
        if (back.mine !== at.mine) throw new Error(CHANGED);
        // One that has a task or was ticked off since is somebody's work by now.
        await write(back.mine, ops.filter((o) => back.mine.get(o.id) && !back.mine.get(taskId(o.id)) && !back.mine.get(doneId(o.id))).map((o) => ({ op: "del", id: o.id })));
      } };
    },
    editStep: async (s, step) => {
      const at = here(), entry = at.mine.get(s.id);
      if (!entry) throw new Error("That step was removed a moment ago.");
      const { due: _due, ...rest } = entry.value as Step;
      await write(at.mine, [{ op: "set", id: s.id, value: { ...rest, text: step.text, who: step.who, ...(step.due ? { due: step.due } : {}) }, ...(s.pending ? {} : { ifSeq: s.seq }) }]);
    },
    finishStep: async (s, done) => {
      const at = here(), id = doneId(s.id);
      if (!at.mine.get(s.id)) throw new Error("That step was removed a moment ago.");
      await write(at.mine, done ? [{ op: "set", id, value: { done: true, at: Date.now(), name: cut(at.self.name, NAME_MAX) } }] : at.mine.get(id) ? [{ op: "del", id }] : []);
    },
    steps: () => stepsOf(left, events),
    said: () => (ready ? allSaid(talk, left, events) : []),
    removeStep: async (s) => {
      const at = here(), ids = [s.id, taskId(s.id), doneId(s.id)].filter((id) => at.mine.get(id));
      if (!ids.includes(s.id)) return null;
      const was = ids.map((id) => ({ op: "set" as const, id, value: at.mine.get(id)?.value as Kept }));
      await write(at.mine, ids.map((id) => ({ op: "del", id })));
      return s.by === at.self.id ? putBack(at.mine, was) : null;
    },
    board: !!room && board?.of === room && board.here,
    lookForBoard: () => {
      if (!room || looking.current === room) return;
      looking.current = room;
      const seen = (here: boolean) => { if (looking.current === room) setBoard({ of: room, here }); };
      actionsHere<{ actions?: { id?: string }[] } | null>(mini)
        .then((list) => seen(!!list?.actions?.some((a) => a.id === MAKE_TASK)), () => { looking.current = null; });
    },
    makeTask: async (s, meeting) => {
      const at = here(), context = mini.context;
      return makeTask({
        room: at.mine as unknown as StepRoom, step: s, input: taskInput(s, meeting), name: cut(at.self.name, NAME_MAX),
        // The board is named here, so that a change of project in between cannot send the task to another one.
        create: (input) => mini.call(MAKE_TASK, input, { context, timeoutMs: CREATE_MS }),
        list: () => mini.call(LIST_TASKS, { limit: 500 }, { context }),
        current: () => live.current === at.mine && owns(),
      });
    },
    follow: async (from, to) => {
      if (!ready || rs.readOnly) return;
      const at = here(), id = linkId(to);
      await write(at.mine, [{ op: "set", id, value: from }]);
    },
    followUp: async (from, made) => {
      await opening();
      const at = here(), place = placeOf(from), ids = made.filter((id) => id !== from.event && !at.mine.get(followId(id)));
      if (at.mine.readOnly) throw new Error(NO_WRITE);
      await write(at.mine, ids.map((id) => ({ op: "set" as const, id: followId(id), value: place })));
    },
    follows: (event) => talk.follows(event),
    kept: { entries: ready ? rs.entries as TalkEntry[] : NONE, events, names, live: ready && rs.status === "live" && !rs.readOnly && settled, at },
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ in the event dialog

export const escapeIsDialogs = (): boolean => !document.activeElement?.closest(`[${OWN_ESCAPE}]`);

/** What a person can do with one point, behind the button of its row; none at all when there is nothing. */
function PointMenu({ point, at, count, mine, host, came, onEdit, onMove, onRemove }: {
  point: TalkPoint; at: number; count: number; mine: boolean; host: boolean; /** What can be done with what it came to. */ came: RowItem[];
  onEdit: () => void; onMove: (to: (at: number, count: number) => number) => void; onRemove: () => void;
}) {
  return <RowMenu label={`More for “${cut(point.text, 60)}”`} name="What to do with this point" groups={[
    came,
    mine ? [{ icon: "edit", words: "Edit", run: onEdit }] : [],
    [
      ...(at > 1 ? [{ icon: "up", words: "Move to the top", run: () => onMove(() => 0) }] : []),
      ...(at > 0 ? [{ icon: "up", words: "Move up", run: () => onMove((i) => i - 1), shortcut: "Alt+ArrowUp" }] : []),
      ...(at < count - 1 ? [{ icon: "down", words: "Move down", run: () => onMove((i) => i + 1), shortcut: "Alt+ArrowDown" }] : []),
    ],
    mine || host ? [{ icon: "trash", words: mine ? "Remove" : "Remove for everyone", run: onRemove }] : [],
  ]} />;
}

export interface TalkAboutProps {
  talk: TalkRoomView;
  meeting: Meeting;
  /** The day this is for, for a series ("Tue, Feb 6"). */
  day?: string | undefined;
  /** This time of the event is over: points are still ticked off, and new ones belong to the next. */
  over: boolean;
  /** This person hosts the event. */
  hosts: boolean;
  /** The event's own, for the summary and for a task made from it; `people`: its host and guests, offered first for a next step. */
  title: string;
  people: readonly Person[];
  known: readonly Person[];
  now: number;
  openTask: (task: string) => void;
  /** The meeting as Notes knows it: open to-dos of its shared notes are offered as next steps (sharedTodos.ts). */
  notesKey?: string | undefined;
  /** Next steps can be ticked off here (Labs, nextSteps.ts). */
  ticksSteps?: boolean | undefined;
  /** Offers points to start from, for this kind of event (Labs, pointSets.ts). */
  startsFrom?: EventKind | undefined;
  /** Words another app opened this meeting with, and what tells that they were dealt with. */
  start?: string | undefined;
  onStart?: (() => void) | undefined;
}

const ROWS = ".talk-row, .talk-step";
/** How many steps of earlier times show before "Show more". */
const CARRIED_SHOWN = 3;

/** What is being written about the outcome of a point (`about`), or a decision (`was`, or neither for a new one). */
interface Deciding { about: TalkPoint | null; was: Decided | null; text: string; again?: true | undefined }

export function TalkAbout({ talk, meeting, day, over, hosts, title, people, known, now, openTask, notesKey, ticksSteps, startsFrom, start, onStart }: TalkAboutProps) {
  const heading = useId();
  const root = useRef<HTMLElement>(null);
  const draftKey = `${meeting.event}@${meeting.day}`;
  const points = talk.points(meeting), me = talk.me?.id ?? "";
  const canWrite = !talk.readOnly, full = points.length >= AGENDA_MAX;
  const carried = talk.carried(meeting);
  const left = talk.left(meeting), loose = looseOf(left.outcomes, points), outcomeOf = new Map(left.outcomes.map((d) => [d.point, d]));
  // Before it begins there is nothing to write down, and what is written long after goes away again.
  const canKeep = canWrite && talk.state === "ready" && meeting.start <= now && now < meeting.end + (KEEP_LEFT_DAYS - 1) * DAY;
  // Whoever had this open when the time ran out can still write down what came up.
  const [late] = useState(over);
  const closed = over && late;
  const canAdd = canWrite && !closed && !full;
  const last = canAdd ? talk.last(meeting) : null;
  const [draft, setDraftNow] = useState(() => talk.drafts.get(draftKey) ?? "");
  const draftNow = useRef(draft);
  const setDraft = (text: string) => { draftNow.current = text; setDraftNow(text); if (text) talk.drafts.set(draftKey, text); else talk.drafts.delete(draftKey); };
  const [adding, setAdding] = useState(() => !!draft);
  const [editing, setEditing] = useState<TalkPoint | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** What just happened: `heard` for a screen reader only, `note` in sight, with a way back. */
  const [said, setSaid] = useState<{ text: string; shown?: boolean; undo?: () => Promise<void> } | null>(null);
  const [waits, setWaits] = useState(0);
  const alive = useRef(true), bringing = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const stepKey = `${draftKey}/step`;
  const [stepping, setStepping] = useState<{ step: NextStep | null; /** What was being typed over a step that is gone. */ again?: StepDraft } | null>(() => (talk.drafts.get(stepKey) ? { step: null } : null));
  /** What is typed in the line, and over the step, that is open; null when nothing was changed yet. */
  const typing = useRef<string | null>(null), stepTyping = useRef<string | null>(null);
  const [making, setMaking] = useState<ReadonlySet<string>>(new Set());
  /** The point that was ticked off last in this window: what it came to is asked under it. */
  const [ticked, setTicked] = useState<string | null>(null);
  // Opened afterwards on what it left behind: the points that came to nothing are one press away. Settled once, or the list
  // would close over somebody who is still writing.
  const brief = useRef<boolean | null>(null), [whole, setWhole] = useState(false);
  if (brief.current === null && talk.state === "ready") brief.current = closed && !isEmpty(left);
  const folded = brief.current && !whole ? points.filter((p) => !outcomeOf.has(p.id)) : [];
  const shownPoints = folded.length > 0 ? points.filter((p) => outcomeOf.has(p.id)) : points;
  // One quiet question at a time, under the point it is about; any other point has it in its menu.
  const asksFor = !canKeep || folded.length > 0 ? null : (points.find((p) => p.id === ticked && p.done && !outcomeOf.has(p.id)) ?? points.find((p) => p.done && !outcomeOf.has(p.id)) ?? points.find((p) => !outcomeOf.has(p.id)))?.id ?? null;
  const [allCarried, setAllCarried] = useState(false), carriedNow = allCarried ? carried : carried.slice(0, CARRIED_SHOWN);
  const lastStart = Math.max(...carried.map((c) => c.start));
  const doers = useMemo(() => {
    const all = [...(talk.me ? [talk.me] : []), ...people, ...known.filter((p) => !p.id.startsWith("name:"))].map((p) => ({ id: p.id, name: cut(p.name, NAME_MAX) }));
    return all.filter((p, i) => p.name && p.id.length <= 200 && all.findIndex((q) => q.id === p.id) === i);
  }, [talk.me?.id, people, known]);
  // Open to-dos of the notes this team shares for it, that are no step here yet.
  const todos = useSharedTodos(canKeep && notesKey ? notesKey : null), self = talk.me;
  const freshSteps = (has: readonly string[], room: number) => (self ? stepsFrom(todos, { people: doers, me: { id: self.id, name: cut(self.name, NAME_MAX) }, has: [...has, ...carried.map((c) => c.step.text)], room }) : []);
  const offered = freshSteps(left.steps.map((s) => s.text), STEPS_MAX - left.steps.length);
  useEffect(() => { if (canWrite && [...left.steps, ...carried.map((c) => c.step)].some((s) => !s.task && !s.done)) talk.lookForBoard(); });
  // Lines that did not fit stay in sight, full or not, and so do those of someone who may only read from now on, to be copied.
  const field = adding && (canAdd || (!closed && !!draft));
  // A point goes to its place in the list; the box to write one in, and what is said about the last press, come in where they stand.
  const read = talk.state === "ready";
  useListMotion(root, [...carriedNow.map((c) => c.step), ...shownPoints, ...loose, ...left.steps].map((p) => p.id), { ready: read, layout: editing?.id ?? "" });
  useParts(root, {
    head: (points.length > 0 || adding) && ":scope > .who-head", field: field && ":scope > .talk-add", quiet: canAdd && folded.length === 0 && (!adding || !!last) && ":scope > .talk-quiet",
    [`edit/${editing?.id}`]: !!editing && ".talk-edit", [`said/${said?.text}`]: !!said?.shown && ":scope > .talk-said",
  }, read);

  // What the others do to the list while it is open.
  const before = useRef<readonly TalkPoint[]>(), leftBefore = useRef<Left>(NOTHING);
  useEffect(() => {
    const was = before.current;
    if (talk.state !== "ready") return;
    before.current = points;
    const news = was ? [newsOf(was, points, me), leftNews(leftBefore.current, left, me)].filter(Boolean).join(" ") : "";
    leftBefore.current = left;
    // Never in place of a way back that is still offered.
    if (news) setSaid((s) => (s?.undo ? s : { text: news }));
  }, [points, left, talk.state]);

  // Focus: where it was asked to go, or, when the point that had it is gone, on the one that took its place.
  const wanted = useRef<(() => HTMLElement | null | undefined) | null>(null);
  const had = useRef<{ el: HTMLElement; at: number } | null>(null);
  const rows = () => [...(root.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])];
  const rowOf = (id: string) => rows().find((r) => r.dataset.flipKey === id);
  const boxOf = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>('input[type="checkbox"]') ?? row?.querySelector<HTMLElement>("button");
  const adder = () => root.current?.querySelector<HTMLElement>(".talk-add textarea, .talk-quiet button");
  // What another app brought stands in the field as if it were typed, and only the person adds it. What is typed there already
  // stays, with the new words on a line of their own; what is on the list already is not said twice.
  useEffect(() => {
    if (!start || talk.state !== "ready") return;
    onStart?.();
    if (!canAdd || isHere(start, points)) return;
    const typed = draftNow.current;
    if (!isHere(start, linesOf(typed).map((text) => ({ text })))) setDraft(typed.trim() ? `${typed}${typed.endsWith("\n") ? "" : "\n"}${start}` : start);
    setAdding(true);
    wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea");
  }, [start, talk.state]);
  useEffect(() => {
    const letGo = () => { had.current = null; };
    document.addEventListener("pointerdown", letGo, true);
    return () => document.removeEventListener("pointerdown", letGo, true);
  }, []);
  useLayoutEffect(() => {
    const to = wanted.current?.();
    if (to) { wanted.current = null; to.focus(); return; }
    const was = had.current, on = document.activeElement;
    if (!was || (on && on !== document.body) || !document.hasFocus()) return;
    had.current = null;
    if (was.el.isConnected) { was.el.focus(); return; }
    const left = rows();
    (boxOf(left[Math.min(was.at, left.length - 1)]) ?? adder())?.focus();
  });

  const run = async (work: () => Promise<void>, failed: string) => {
    setProblem(null);
    setSaid(null);
    try { await work(); }
    catch (e) { wanted.current = null; if (alive.current) setProblem(`${failed} ${writeProblem(e)}`); }
  };
  const add = () => {
    const text = draftNow.current, lines = linesOf(text);
    if (!canAdd || lines.length === 0) return;
    const wrong = linesProblem(lines);
    if (wrong) { setProblem(wrong); return; }
    // The field is free for the next one at once. What does not get there comes back to it.
    setDraft("");
    setWaits((n) => n + 1);
    const giveBack = (rest: readonly string[]) => {
      const more = draftNow.current, all = rest.join("\n") + (more ? `\n${more}` : "");
      if (alive.current) { setAdding(true); setDraft(all); } else talk.drafts.set(draftKey, all);
    };
    void run(async () => {
      let count = 0;
      try { count = await talk.add(meeting, lines); }
      catch (e) { giveBack(lines); throw e; }
      if (count < lines.length) giveBack(lines.slice(count));
      const rest = lines.length - count;
      const left = rest > 0 ? ` ${count < PASTE_MAX ? `One meeting holds ${AGENDA_MAX}, so ` : ""}${rest} ${rest === 1 ? "line is" : "lines are"} still in the field.` : "";
      if (alive.current) setSaid({ text: `Added ${pointsSaid(count)}.${left}`, shown: rest > 0 });
    }, `${lines.length === 1 ? "Your point was" : "Your points were"} not added.`).finally(() => { if (alive.current) setWaits((n) => n - 1); });
  };
  const move = (p: TalkPoint, to: (at: number, count: number) => number) => void run(async () => {
    const at = await talk.move(meeting, p.id, to);
    if (at && alive.current) setSaid({ text: `Now ${at} of ${points.length}.` });
  }, "The order was not changed.");
  const remove = (p: TalkPoint) => void run(async () => {
    const undo = await talk.remove(p);
    if (alive.current) setSaid({ text: `Removed “${cut(p.text, 60)}”.`, shown: true, ...(undo ? { undo } : {}) });
  }, "The point was not removed.");
  // Somebody else can take away what a line is about while it is being written. The words stay, where they go when saving finds it gone.
  useEffect(() => {
    if (talk.state !== "ready" || !canWrite) return;
    const words = typing.current ?? (deciding?.again ? deciding.text : ""), text = words.trim() ? words : null, change = stepping?.step;
    if (editing && !points.some((p) => p.id === editing.id)) {
      typing.current = null;
      setEditing((now) => (now === editing ? null : now));
      if (text && canAdd) { setAdding(true); setDraft([draftNow.current, text].filter(Boolean).join("\n")); setProblem(GONE); wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea"); }
    }
    if (deciding && (deciding.about ? !points.some((p) => p.id === deciding.about?.id) : deciding.was && !left.outcomes.some((d) => d.id === deciding.was?.id))) {
      typing.current = null;
      const gone = new GoneError(deciding.about ? "point" : "outcome");
      setDeciding((now) => (now !== deciding ? now : text && canKeep ? { ...wordsBack(gone, deciding), text, again: true } : null));
      if (text && canKeep) setProblem(gone.message);
    }
    if (change && !left.steps.some((s) => s.id === change.id)) {
      const text = stepTyping.current?.trim() ? stepTyping.current : null;
      stepTyping.current = null;
      setStepping((now) => (now !== stepping ? now : text && canKeep ? { step: null, again: { text, who: change.who, due: change.due ?? "" } } : null));
      if (text && canKeep) setProblem("That step was removed a moment ago. Add it to keep your words as a new one.");
    }
  }, [points, left, talk.state, canWrite, canKeep, editing, deciding, stepping]);
  const save = (p: TalkPoint, words: string, left: boolean) => {
    typing.current = null;
    if (!left) wanted.current = () => boxOf(rowOf(p.id));
    setEditing(null);
    const [text] = linesOf(words.replace(/[\r\n]+/g, " "));
    if (!text) return;
    void run(async () => {
      try { await talk.edit(p, text); }
      // The point is gone or says something else now: the new words are kept where a point is written.
      catch (e) { if (canAdd && alive.current) { setAdding(true); setDraft([draftNow.current, text].filter(Boolean).join("\n")); } throw e; }
    }, "Your change was not saved.");
  };
  const bring = (from: LastTime) => {
    if (bringing.current) return;
    bringing.current = true;
    wanted.current = () => boxOf(rowOf(from.points[0]?.id ?? ""));
    void run(async () => {
      const done = await talk.bring(meeting, from);
      if (alive.current && done.count > 0) setSaid({ text: `Brought ${pointsSaid(done.count)} from ${dayOf(from.start)}.`, shown: true, undo: done.undo });
    }, "The points were not brought here.").finally(() => { bringing.current = false; });
  };
  const decide = (d: Deciding, words: string, leaving: boolean) => {
    const text = oneLine(words);
    typing.current = null;
    if (!leaving) wanted.current = () => (d.about ? boxOf(rowOf(d.about.id)) : d.was ? boxOf(rowOf(d.was.id)) : root.current?.querySelector<HTMLElement>(".talk-decide"));
    setDeciding(null);
    void run(async () => {
      try { await talk.decide(meeting, d.about, text, d.was); }
      catch (e) {
        // The words come back where they were typed, unless something else is being written by now.
        if (alive.current && !isCollabPermissionError(e)) { wanted.current = null; setDeciding((now) => now ?? { ...wordsBack(e, d), text, again: true }); }
        throw e;
      }
      if (alive.current) setSaid({ text: "Written down." });
    }, "That was not saved.");
  };
  const undecide = (d: Decided) => {
    wanted.current = () => boxOf(rowOf(pointOf(d.id))) ?? boxOf(rows()[0]) ?? adder();
    void run(async () => {
      const back = await talk.undecide(d);
      if (alive.current) setSaid({ text: `Removed “${cut(d.text, 60)}”.`, shown: true, undo: back });
    }, "That was not removed.");
  };
  const cameItems = (p: TalkPoint): RowItem[] => {
    const d = outcomeOf.get(p.id);
    if (!d) return canKeep ? [{ icon: "edit", words: "Write what came of it", run: () => setDeciding({ about: p, was: null, text: "" }) }] : [];
    return [{ icon: "edit", words: "Change what came of it", run: () => setDeciding({ about: p, was: d, text: d.text }) }, { icon: "trash", words: "Remove what came of it", run: () => undecide(d) }];
  };
  const saveStep = async (step: StepDraft): Promise<boolean> => {
    const change = stepping?.step ?? null;
    let kept = false;
    await run(async () => {
      if (change) await talk.editStep(change, step); else await talk.addStep(meeting, step);
      kept = true;
      // The dialog may be closed by now: what was added is no draft any more.
      if (!change && oneLine(talk.drafts.get(stepKey) ?? "") === step.text) talk.drafts.delete(stepKey);
      if (!alive.current) return;
      setSaid({ text: change ? "Changed." : "Added a next step." });
      if (change) { stepTyping.current = null; wanted.current = () => boxOf(rowOf(change.id)); setStepping(null); }
    }, change ? "Your change was not saved." : "The next step was not added.");
    return kept;
  };
  const addShared = () => void run(async () => {
    const { count, undo } = await talk.addSteps(meeting, freshSteps);
    if (!alive.current || count === 0) return;
    // The button goes with what it offered.
    wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-next");
    setSaid({ text: count === 1 ? "Added a next step from the shared notes." : `Added ${count} next steps from the shared notes.`, shown: true, undo });
  }, "The next steps were not added.");
  const closeStep = () => {
    const change = stepping?.step;
    stepTyping.current = null;
    wanted.current = () => (change ? boxOf(rowOf(change.id)) : root.current?.querySelector<HTMLElement>(".talk-next"));
    setStepping(null);
  };
  const removeStep = (s: NextStep) => void run(async () => {
    const undo = await talk.removeStep(s);
    if (alive.current) setSaid({ text: `Removed “${cut(s.text, 60)}”.`, shown: true, ...(undo ? { undo } : {}) });
  }, "The step was not removed.");
  const finish = (s: NextStep) => void run(async () => {
    await talk.finishStep(s, true);
    if (alive.current) setSaid({ text: `“${cut(s.text, 60)}” is done.`, shown: true, undo: () => talk.finishStep(s, false) });
  }, "That was not saved.");
  const when = dayOf(meeting.start);
  const make = (s: NextStep, when = dayOf(meeting.start)) => {
    if (making.has(s.id)) return;
    setMaking((m) => new Set(m).add(s.id));
    // The button goes; what comes in its place takes the focus.
    wanted.current = () => boxOf(rowOf(s.id));
    void run(async () => {
      const made = await talk.makeTask(s, { title, when });
      if (made.is === "refused") { if (alive.current) setProblem(made.why); }
      else if (alive.current && made.is !== "gone") setSaid({ text: made.is === "made" ? `“${cut(s.text, 60)}” is on the Board.` : "Someone else was first: this step already has its task." });
    }, "No task was made.").finally(() => { if (alive.current) setMaking((m) => { const next = new Set(m); next.delete(s.id); return next; }); });
  };
  const copy = () => void run(async () => {
    const ok = await copyText(summaryText({ title, when, points, left, over }), () => alive.current);
    if (alive.current) setSaid({ text: ok ? "Copied." : "It could not be copied here.", shown: true });
  }, "It could not be copied.");
  const undo = (back: () => Promise<void>) => {
    wanted.current = null;
    void run(async () => {
      await back();
      if (!alive.current) return;
      setSaid({ text: "Undone." });
      if (!root.current?.contains(document.activeElement)) (boxOf(rows()[0]) ?? adder())?.focus();
    }, "This could not be undone.");
  };
  const closeAdding = () => { wanted.current = adder; setAdding(false); };

  /** Fills the box with points to start from: the person reads them, changes them and adds them. */
  const startFrom = (from: string[]) => {
    wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea");
    setSaid(null);
    setProblem(null);
    setAdding(true);
    setDraft([...linesOf(draftNow.current), ...from].join("\n"));
  };

  if (talk.state === "off") return null;
  if (talk.state === "failed") return <div class="who who-failed"><p class="who-say" role="status">What to talk about could not be loaded.</p><Button size="sm" onClick={talk.retry}>Try again</Button></div>;
  if (points.length + carried.length === 0 && isEmpty(left) && !canAdd && !canKeep && !field && !stepping && !deciding) return null;
  const lines = linesOf(draft);
  const offer = last && <Button size="sm" kind="ghost" icon="history" title={`From ${dayOf(last.start)}`} onClick={() => bring(last)}>Bring {pointsSaid(last.points.length)} from last time</Button>;
  const headed = points.length > 0 || adding || !isEmpty(left) || !!stepping || !!deciding;
  // Before and during it, what there is to talk about; afterwards, or with nothing but results, what came of it.
  const name = (over && !isEmpty(left)) || (headed && points.length === 0 && !adding) ? "What came of it" : "What to talk about";
  const ownDecision = canKeep && !canAdd && !deciding && loose.filter((d) => !d.about).length < DECISIONS_MAX;
  const line = (d: Deciding, group: string) => (
    <EditLine key={`${d.about?.id ?? d.was?.id ?? "new"}${d.again ? "/again" : ""}/${d.was?.seq ?? 0}`} text={d.text} again={d.again} max={LINE_MAX} label="What came of it" group={group} placeholder="What was decided" onType={(text) => { typing.current = text; }}
      onSave={(text, leaving) => decide(d, text, leaving)}
      onCancel={() => { wanted.current = () => (d.about ? boxOf(rowOf(d.about.id)) : d.was ? boxOf(rowOf(d.was.id)) : root.current?.querySelector<HTMLElement>(".talk-decide")); typing.current = null; setDeciding(null); }} />
  );
  const stepForm = (step: NextStep | null) => {
    const from = step ?? stepping?.again;
    return (
      <StepForm key={step?.id ?? (from ? "again" : "new")} me={me} people={from && !doers.some((p) => p.id === from.who.id) ? [from.who, ...doers] : doers} onSave={saveStep} onClose={closeStep}
        start={from ? { text: from.text, who: from.who, due: from.due ?? "" } : { text: talk.drafts.get(stepKey) ?? "", who: talk.me ?? { id: me, name: "" }, due: "" }}
        {...(step ? { onType: (text: string) => { stepTyping.current = text; } } : { onDraft: (text: string) => { if (text) talk.drafts.set(stepKey, text); else talk.drafts.delete(stepKey); } })} />
    );
  };
  return (
    <section ref={root} class="who talk" aria-labelledby={headed ? heading : undefined} aria-label={headed ? undefined : name}
      onFocusCapture={(e) => {
        const el = e.target as HTMLElement, row = el.closest<HTMLElement>(ROWS);
        had.current = row ? { el, at: rows().indexOf(row) } : null;
      }}>
      {carried.length > 0 && (
        <div class="talk-steps">
          <h4 class="talk-sub" id={`${heading}-since`}>{sinceSaid(carried)}</h4>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list" class="talk-list" aria-labelledby={`${heading}-since`}>
            {carriedNow.map(({ step: s, start }) => (
              <li key={s.id} data-flip-key={s.id} class="talk-step">
                <StepRow step={s} me={me} canWrite={canWrite} host={hosts} board={talk.board} making={making.has(s.id)} from={start < lastStart ? dayOf(start) : undefined} onMake={() => make(s, dayOf(start))} onOpen={openTask}
                  onFinish={(done) => (done ? finish(s) : void run(() => talk.finishStep(s, false), "That was not saved."))} />
              </li>
            ))}
          </ul>
          {carriedNow.length < carried.length && <div class="talk-quiet"><Button size="sm" kind="ghost" icon="down" onClick={() => { const next = carried[CARRIED_SHOWN]?.step.id ?? ""; wanted.current = () => boxOf(rowOf(next)); setAllCarried(true); }}>Show {carried.length - carriedNow.length} more</Button></div>}
        </div>
      )}
      {headed && <h3 class="lbl who-head" id={heading}>{name}{day ? ` · ${day}` : ""}</h3>}
      {shownPoints.length + loose.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
        <ul role="list" class="talk-list" aria-labelledby={heading}>
          {shownPoints.map((p, i) => {
            const mine = p.by === me, came = outcomeOf.get(p.id);
            const words = <><bdi class="talk-text">{p.text}</bdi> <span class="who-more">· <bdi>{mine ? "You" : p.name}</bdi></span></>;
            return (
              <li key={p.id} data-flip-key={p.id} class={`talk-row${p.done ? " done" : ""}`}
                onKeyDown={(e) => {
                  if (!canWrite || folded.length > 0 || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || editing?.id === p.id || (e.target as HTMLElement).closest(".talk-edit")) return;
                  e.preventDefault();
                  move(p, (at) => at + (e.key === "ArrowUp" ? -1 : 1));
                }}>
                {editing?.id === p.id ? <EditLine text={editing.text} label="Your point" group="Change your point" noun="a point" max={POINT_MAX} onType={(text) => { typing.current = text; }} onSave={(text, left) => save(editing, text, left)} onCancel={() => { wanted.current = () => boxOf(rowOf(p.id)); typing.current = null; setEditing(null); }} /> : <>
                  <div class="talk-point">{canWrite
                    ? <Checkbox checked={p.done} onChange={(done) => { setTicked(done ? p.id : null); void run(() => talk.tick(p, done), "The tick was not saved."); }} label={words} />
                    : <p class="talk-read"><span class="talk-mark" aria-hidden="true">{p.done && <Icon name="check" size={14} />}</span><span>{p.done && <span class="sr-only">Talked about: </span>}{words}</span></p>}
                    {(deciding?.about?.id === p.id || came || (asksFor === p.id && !deciding)) && <div class="talk-under">
                      {deciding?.about?.id === p.id ? line(deciding, `What came of “${cut(p.text, 60)}”`)
                        : came ? <OutcomeLine came={came} me={me} />
                        : <Button size="sm" kind="ghost" label={`What came of “${cut(p.text, 60)}”?`} onClick={() => setDeciding({ about: p, was: null, text: "" })}>What came of it?</Button>}
                    </div>}
                  </div>
                  {canWrite && <PointMenu point={p} at={folded.length > 0 ? 0 : i} count={folded.length > 0 ? 1 : points.length} mine={mine} host={hosts} came={cameItems(p)} onEdit={() => setEditing(p)} onMove={(to) => move(p, to)} onRemove={() => remove(p)} />}
                </>}
              </li>
            );
          })}
          {loose.map((d) => (
            <li key={d.id} data-flip-key={d.id} class="talk-row">
              {deciding?.was?.id === d.id ? line(deciding, "Change this decision")
                : <DecisionRow came={d} me={me} canWrite={canWrite} onEdit={() => setDeciding({ about: null, was: d, text: d.text })} onRemove={() => undecide(d)} />}
            </li>
          ))}
        </ul>
      )}
      {deciding && !deciding.about && !deciding.was && line(deciding, "Add a decision")}
      {folded.length > 0 && <div class="talk-quiet"><Button size="sm" kind="ghost" icon="down" onClick={() => { const first = folded[0]?.id ?? ""; wanted.current = () => boxOf(rowOf(first)) ?? boxOf(rows()[0]); setWhole(true); }}>Show {folded.length} more {folded.length === 1 ? "point" : "points"}</Button></div>}
      {field && (
        <fieldset class="talk-add" aria-label="Add a point" {...{ [OWN_ESCAPE]: "" }}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") { e.preventDefault(); closeAdding(); }
            else if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); if (!e.repeat) add(); }
          }}>
          <TextArea ariaLabel="A point to talk about" value={draft} onInput={(text) => { setProblem(null); setDraft(text); }} rows={Math.min(6, draft.split("\n").length)} placeholder="One line for each point" />
          <div class="talk-foot">
            <Button size="sm" disabled={!canAdd || lines.length === 0} onClick={() => { wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea"); add(); }}>{lines.length > 1 ? `Add ${pointsSaid(lines.length)}` : "Add"}</Button>
            <span class="who-say">{canWrite ? "Everyone here sees it, with your name." : `${NO_WRITE} Copy your words if you still need them.`}</span>
          </div>
        </fieldset>
      )}
      {(left.steps.length > 0 || stepping) && (
        <div class="talk-steps">
          <h4 class="talk-sub" id={`${heading}-steps`}>Next steps</h4>
          {left.steps.length > 0 && (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
            <ul role="list" class="talk-list" aria-labelledby={`${heading}-steps`}>
              {left.steps.map((s) => (
                <li key={s.id} data-flip-key={s.id} class="talk-step">
                  {stepping?.step?.id === s.id ? stepForm(stepping.step)
                    : <StepRow step={s} me={me} canWrite={canWrite} host={hosts} board={talk.board} making={making.has(s.id)} onMake={() => make(s)} onOpen={openTask} onEdit={() => setStepping({ step: s })} onRemove={() => removeStep(s)}
                      onFinish={ticksSteps || s.done ? (done) => void run(() => talk.finishStep(s, done), "That was not saved.") : undefined} />}
                </li>
              ))}
            </ul>
          )}
          {stepping && !stepping.step && stepForm(null)}
        </div>
      )}
      {((canAdd && (!adding || offer || startsFrom)) || canKeep || !isEmpty(left)) && (
        <div class="talk-quiet">
          {canAdd && !adding && <Button size="sm" kind="ghost" icon="plus" onClick={() => { wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea"); setAdding(true); }}>{points.length > 0 ? "Add a point" : "Add something to talk about"}</Button>}
          {offer}
          {startsFrom && talk.state === "ready" && canAdd && <PointSets kind={startsFrom} people={new Set(people.map((p) => p.id)).size} title={title} points={points.map((p) => p.text)} typed={lines}
            onUse={startFrom} onSaid={(s) => { if (alive.current) setSaid({ ...s, shown: true }); }} onProblem={(why) => { if (alive.current) setProblem(why); }} />}
          {ownDecision && <Button size="sm" kind="ghost" icon="plus" class="talk-decide" onClick={() => setDeciding({ about: null, was: null, text: "" })}>Add a decision</Button>}
          {canKeep && !stepping && left.steps.length < STEPS_MAX && <Button size="sm" kind="ghost" icon="plus" class="talk-next" onClick={() => setStepping({ step: null })}>Add a next step</Button>}
          {canKeep && !stepping && offered.length > 0 && <Button size="sm" kind="ghost" icon="note" class="talk-shared" title={addSharedTip(offered, me)} onClick={addShared}>{addSharedSaid(offered)}</Button>}
          {!isEmpty(left) && <Button size="sm" kind="ghost" icon="copy" onClick={copy}>Copy as text</Button>}
        </div>
      )}
      {canWrite && !closed && full && <p class="who-say">This is as many points as one meeting holds.</p>}
      {waits > 0 && talk.state === "opening" && <p class="who-say">Still loading. What you added goes in as soon as it has.</p>}
      {talk.offline && [...points, ...left.outcomes, ...left.steps].some((p) => p.pending) && <p class="who-say">Not sent yet. It goes out when you are back online.</p>}
      {problem && <ErrorNote error={problem} />}
      <div class={said?.shown ? "talk-said" : "sr-only"}>
        <p class="who-say" role="status">{said?.text ?? ""}</p>
        {said?.undo && <Button size="sm" kind="ghost" onClick={() => { if (said.undo) undo(said.undo); }}>Undo</Button>}
      </div>
    </section>
  );
}

const dayOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
