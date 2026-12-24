// "Move the rest of the day" (Labs, `labsRestOfDay`): what the line above the grid, the panel and the grid's dashed blocks share.
// What may move and where it goes is in restOfDay.ts, the write in fitWrites.ts, its undo in undo.ts.
//
// The new times are worked out from the schedule as it is at each draw, never kept: a block moved by hand, a meeting that is moved
// or another window's change shows in them at once. Only a press of Move writes, and only over the versions that were shown. No
// action, assistant or other app can press it: a view parameter opens the panel and says nothing about what is in it.
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { askedNow } from "./about";
import { fitRange } from "./fitTasks";
import { write, type BlockRoom, type Change, type Written } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { MINUTE, addDays, clock, dayKey, eventProblem, expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { askedOf, type Replies } from "./RepliesView";
import { isOut } from "./replies";
import {
  BREAK_LEAST, DEFAULT_LATER, QUIET_KEY, blockOfRunning, findAnother, fixedToday, fromTomorrow, layOut, mineToday, moves, onNow, overlapKey, overlapped, overrun, overrunKey,
  readQuiet, readRunning, withQuiet, type Later, type Mine, type Overlap, type Overrun, type Placed, type Quiet, type Running,
} from "./restOfDay";
import { DONE_KEY, handoffKey, readDone, withDone } from "./sentIn";
import { blocksOf, slippedBlocks, type PlanTask } from "./taskBlocks";
import { useBoardTasks } from "./useBoardTasks";

export const FOCUS_APP = "dev.mini.focus";
const STATUS = "focus.session.status.v1";
/** Focus is asked again this often while one of today's blocks is on or ahead, and Schedule is on screen. */
const LOOK_MS = MINUTE;

export interface RestArgs {
  on: boolean;
  /** Which schedule is open; null while it is opening. */
  place: string | null;
  /** Both rooms have been read. */
  ready: boolean;
  /** There is a room that stays on this device, and it can be written to. */
  canWrite: boolean;
  stored: Stored[];
  allMine: boolean;
  me: Person;
  turnout: Replies["turnout"];
  now: number;
  hour12: boolean;
  /** Focus is installed and on. */
  focusHere: boolean;
  /** What "Fit my tasks" already knows of the Board and of Notes; null while that is off, and the Board is asked here. */
  tasks: PlanTask[] | null;
  roomNow: () => BlockRoom | null;
  /** Today comes into view, in Week or Day. */
  onShow: () => void;
  onCannot: (why: string) => void;
  onWritten: (written: Written[], said: string) => void;
}

/** `rest`: planned time still to come. `own`: other events of the person's alone. `earlier`: its time has passed and its task is open. `done`: its task is finished. */
export type Group = "rest" | "own" | "earlier" | "done";
export interface Row {
  block: Mine;
  group: Group;
  /** Among those that move. */
  taken: boolean;
  placed: Placed | null;
  /** Where it ends up: its own time when it stays. */
  end: Span;
  /** It has no room left today. */
  short: boolean;
  /** What it lies over when it stays though the others moved. */
  over: string | null;
  /** `done` only: its time is given back. */
  freed: boolean;
}
export type RestLine = { kind: "late"; over: Overrun } | { kind: "overlap"; all: Overlap[] };

export interface RestOfDay {
  open: boolean;
  start: () => void;
  close: () => void;
  line: RestLine | null;
  /** What the line offers. */
  follow: () => void;
  dismiss: () => void;
  /** This event is on, is planned time, and could go on for longer. */
  isOn: (o: Occurrence) => boolean;
  later: Later;
  setLater: (later: Later) => void;
  /** Another time for blocks something landed on, and nothing else. */
  finding: boolean;
  /** What is on now, when anything is. */
  on: Mine | null;
  rows: Row[];
  tick: (id: string, on: boolean) => void;
  free: (id: string, on: boolean) => void;
  /** What has no room today goes to the next open time, or stays. `days`: when that would be. */
  rest: "next" | "stay";
  setRest: (rest: "next" | "stay") => void;
  next: Map<string, Span>;
  moving: number;
  freeing: number;
  move: () => void;
  writing: boolean;
  note: string | null;
  /** The new times for the grid, under the ids of the events they are for, and where those are now. */
  ghosts: Occurrence[];
  was: ReadonlyMap<string, Span>;
  reveal: (occurrenceId: string) => void;
  revealed: { id: string } | null;
  /** What stays today, for the picture of the day. */
  stays: Span[];
  /** The person moved this event themselves: what it now lies over is not news. */
  byHand: (eventId: string, to: Span) => void;
}

type Mode = { kind: "later" } | { kind: "find"; ids: string[] };
const occurrenceId = (b: Mine): string => `${b.private ? "me:" : ""}${b.id}`;
const none: ReadonlySet<string> = new Set();

/** The block Focus is running, read while it is of use. An answer for another schedule, or one that comes late, is dropped. */
function useRunning(place: string | null): Running | null {
  const [read, setRead] = useState<{ place: string; running: Running | null } | null>(null);
  useEffect(() => {
    if (place === null) return;
    let turn = 0;
    const stop = mini.activeInterval(() => {
      const mine = ++turn;
      mini.call<unknown>(STATUS, {}).then((r) => { if (mine === turn) setRead({ place, running: readRunning(r, Date.now()) }); }, () => { if (mine === turn) setRead(null); });
    }, LOOK_MS, { immediate: true, resume: "always" });
    return () => { turn = -1; stop(); };
  }, [place]);
  return read?.place === place ? read.running : null;
}

export function useRestOfDay(a: RestArgs): RestOfDay {
  const { now, stored, allMine, me, hour12 } = a;
  const place = a.on && a.canWrite ? a.place : null;
  const [mode, setMode] = useState<Mode | null>(null);
  const [chosen, setChosen] = useState<Later | null>(null);
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [freed, setFreed] = useState<ReadonlySet<string>>(none);
  const [rest, setRest] = useState<"next" | "stay">("next");
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [revealed, setRevealed] = useState<{ id: string } | null>(null);
  const [quiet, setQuiet] = useState<Quiet | null>(null);
  const busyNow = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const day = startOfDay(now), today = dayKey(now), at = `${place ?? ""} ${today}`;
  const atNow = useRef(at);
  const reset = () => { setMode(null); setChosen(null); setTicks(new Map()); setFreed(none); setRest("next"); setNote(null); setRevealed(null); };
  // Another schedule, another day, or the switch off: nothing of the last one stays.
  useEffect(() => { if (atNow.current !== at) { atNow.current = at; reset(); } }, [at]);

  useEffect(() => {
    if (place === null) { setQuiet(null); return; }
    let live = true;
    const read = () => { mini.cap<{ value?: unknown }>("storage.kv", "get", { key: QUIET_KEY }).then((r) => { if (live) setQuiet(readQuiet(r?.value, Date.now())); }, () => { if (live) setQuiet((q) => q ?? readQuiet(null, Date.now())); }); };
    read();
    // It may have been dismissed in another window.
    const off = mini.on("visibility", (v) => { if (v) read(); });
    return () => { live = false; off(); };
  }, [place]);
  const hush = (keys: string[]) => {
    if (place === null || keys.length === 0) return;
    const next = withQuiet(readQuiet(quiet, Date.now()), keys);
    setQuiet(next);
    mini.cap("storage.kv", "set", { key: QUIET_KEY, value: next }).catch(() => { /* quiet while Schedule is open */ });
  };

  const mine = useMemo(() => (place === null ? [] : mineToday(stored, { allMine, me, now })), [place, stored, allMine, me.id, now]);
  const planned = mine.filter((b) => b.kind !== "own");
  /** What takes this person's time in some days. */
  const takenIn = (range: Span): Occurrence[] => expandEvents(stored, range).filter((o) => allMine || (takesTimeOf(o, me, me) && !isOut(a.turnout(askedOf(o)))));
  const taken = useMemo(() => (place === null ? [] : takenIn({ start: day, end: addDays(day, 1) })), [place, stored, allMine, me.id, day, a.turnout]);
  const running = useRunning(a.focusHere && planned.some((b) => b.end > now) ? place : null);

  // The Board is asked only while an answer changes something: the panel is open, or a line would be shown about a task's block.
  const everything = useMemo(() => fixedToday(taken, none, now), [taken, now]);
  const plannedIds = new Set(planned.map((b) => b.id));
  const under = overlapped(planned, everything.filter((f) => !planned.some((b) => occurrenceId(b) === f.id)), now);
  const board = useBoardTasks(a.tasks === null && planned.some((b) => b.kind === "task") && (mode !== null || under.length > 0) ? place : null);
  const tasks = a.tasks ?? board.tasks;
  const blocks = useMemo(() => (place === null ? [] : blocksOf(stored, allMine, day)), [place, stored, allMine, day]);
  const tasksOf = (b: Mine): string[] => blocks.find((x) => x.id === b.id)?.of.map((t) => t.key) ?? [];
  const done = useMemo(() => {
    const over = new Set(tasks.filter((t) => t.done).map((t) => t.id));
    return new Set(blocks.flatMap((b) => (b.of.length > 0 && b.of.every((t) => over.has(t.key)) ? [b.id] : [])));
  }, [tasks, blocks]);
  const slipped = useMemo(() => new Set(slippedBlocks(blocks, tasks, now).map((b) => b.id)), [blocks, tasks, now]);

  const open4 = planned.filter((b) => !done.has(b.id));
  const focusOn = running ? blockOfRunning(open4, tasksOf, running) : undefined;
  /** What Focus says is on, as `layOut` takes it. */
  const named = running ? focusOn?.id ?? null : undefined;

  /** The step that is enough for what Focus says, until the person chooses one: Focus may answer after the panel is open. */
  const late = running && overrun(open4, focusOn, running, now), later = chosen ?? late?.later ?? DEFAULT_LATER;

  const groupOf = (b: Mine): Group | null => {
    if (done.has(b.id)) return b.start > now ? "done" : null; // On now and finished: nothing of it is left, and it is in nobody's way.
    if (b.id === named) return "rest"; // Focus is on it still, or already.
    if (b.end > now) return b.kind === "own" ? "own" : "rest";
    return slipped.has(b.id) ? "earlier" : null;
  };
  const isTaken = (b: Mine, g: Group) => (mode?.kind === "find" ? mode.ids.includes(b.id) : g !== "done" && (ticks.get(b.id) ?? g === "rest"));

  const plan = useMemo(() => {
    if (mode === null) return { rows: [] as Row[], next: new Map<string, Span>(), on: null as Mine | null, stay: [] as Span[] };
    const listed = mine.flatMap((b) => { const g = groupOf(b); return g && (mode.kind === "later" || mode.ids.includes(b.id)) ? [{ b, g }] : []; });
    const going = listed.filter(({ b, g }) => isTaken(b, g)).map(({ b }) => b), ids = new Set(going.map((b) => b.id));
    const finished = mine.filter((b) => done.has(b.id) && (b.start <= now || freed.has(b.id))).map((b) => b.id);
    const stay = fixedToday(taken, new Set([...ids, ...finished]), now);
    // A block that looks for a time of its own keeps ten minutes to the blocks that are there, as Fit my tasks does.
    const near = (f: Span & { id: string }) => mode.kind === "find" && planned.some((b) => occurrenceId(b) === f.id);
    const fixed = stay.map((f) => (near(f) ? { ...f, start: f.start - BREAK_LEAST * MINUTE, end: f.end + BREAK_LEAST * MINUTE } : f));
    const placed = mode.kind === "find" ? findAnother({ blocks: going, fixed, now }) : layOut({ blocks: going, fixed, now, later, on: named });
    const short = placed.filter((p) => p.to === null).map((p) => p.block);
    const gone = new Set([...ids, ...finished]);
    const next = short.length === 0 ? new Map<string, Span>() : fromTomorrow({ blocks: short, busy: takenIn(fitRange(now, now)).filter((o) => !gone.has(o.eventId)).map((o) => o.value), held: blocks.filter((b) => !gone.has(b.id)).map((b) => b.value), now });
    const ends = new Map(placed.map((p) => [p.block.id, p.to ?? (rest === "next" ? next.get(p.block.id) : undefined) ?? { start: p.block.start, end: p.block.end }]));
    const rows = listed.map(({ b, g }): Row => {
      const p = placed.find((x) => x.block.id === b.id) ?? null, end = ends.get(b.id) ?? { start: b.start, end: b.end };
      // One that stays because it has no room may end up under the others.
      const lies = p && p.to === null && !moves(b, end) && b.end > now
        ? stay.find((f) => f.start < end.end && f.end > end.start)?.title ?? going.find((x) => { const e = ends.get(x.id); return x !== b && e && e.start < end.end && e.end > end.start; })?.title ?? null : null;
      return { block: b, group: g, taken: ids.has(b.id), placed: p, end, short: p !== null && p.to === null, over: lies, freed: g === "done" && freed.has(b.id) };
    });
    return { rows, next, stay: stay as Span[], on: mode.kind === "find" ? null : onNow(going, now, named) ?? null };
  }, [mode, mine, taken, blocks, done, slipped, ticks, freed, later, rest, named, now]);

  const changed = plan.rows.filter((r) => r.taken && moves(r.block, r.end)), given = plan.rows.filter((r) => r.freed);

  // ---------------------------------------------------------------- the line
  const said = new Set(quiet?.day === today ? quiet.keys : []);
  const line = useMemo((): RestLine | null => {
    if (place === null || !a.ready || mode !== null || quiet === null) return null;
    if (late && !said.has(overrunKey(late))) return { kind: "late", over: late };
    // A finished task needs no other time, so whether it is finished has to be known first; where the Board says nothing, that is all there is to go by.
    const known = a.tasks !== null || board.state !== "loading";
    const all = under.filter((o) => (o.block.kind !== "task" || known) && !done.has(o.block.id) && !said.has(overlapKey(o)));
    return all.length > 0 ? { kind: "overlap", all } : null;
  }, [place, a.ready, mode, quiet, running, focusOn?.id, stored, done, board.state, now, taken]);

  const show = (next: Mode) => { reset(); setMode(next); a.onShow(); };
  const start = () => show({ kind: "later" });
  const close = () => { if (!busyNow.current) reset(); };
  // Every block it was looking for a time for is gone, or was moved by hand to where nothing is in its way.
  useEffect(() => {
    if (mode?.kind !== "find" || busyNow.current) return;
    if (!mode.ids.some((id) => under.some((o) => o.block.id === id))) reset();
  }, [mode, stored, a.turnout]);

  // The launcher, or Focus on the person's press, opens the panel. A restored window comes back with what it was opened with, so one
  // that was dealt with is remembered (sentIn.ts).
  const [asked, setAsked] = useState<{ restored: boolean } | null>(null);
  const onNowRef = useRef(a.on);
  onNowRef.current = a.on;
  useEffect(() => {
    try {
      return mini.onViewParams(async (p, h) => {
        if (h?.resume || p?.restOfDay !== true || (p.at !== undefined && !askedNow(p.at, Date.now()))) return;
        if (!onNowRef.current) { if (!h?.initial) setAsked({ restored: false }); return; }
        const key = handoffKey(mini.view?.instance, p);
        const list = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY }).then((r) => readDone(r?.value), (): string[] => []);
        if (h?.initial && list.includes(key)) return;
        if (h?.initial) mini.cap("storage.kv", "set", { key: DONE_KEY, value: withDone(list, key) }).catch(() => { /* opened once more after a restart */ });
        setAsked({ restored: !!h?.initial });
      });
    } catch { return undefined; /* not hosted yet */ }
  }, []);
  useEffect(() => {
    if (!asked || a.place === null || !a.ready) return;
    setAsked(null);
    if (!a.on) a.onCannot("Move the rest of the day is off. Turn it on in Settings › Labs, then try again.");
    else if (!a.canWrite) a.onCannot("Your Only me events are not open here, so nothing can be moved.");
    else start();
  }, [asked, a.place, a.ready, a.on, a.canWrite]);

  // ---------------------------------------------------------------- the write
  const move = async () => {
    const room = a.roomNow(), pressed = Date.now();
    if (busyNow.current || changed.length + given.length === 0) return;
    if (!room) { setNote("Your Only me events are not available right now, so nothing was moved."); return; }
    // The page was asleep: these times are from before.
    if (changed.some((r) => !r.placed?.goesOn && r.end.start < pressed - 5 * MINUTE)) { setNote("Some of these times have passed. Choose again how much later it is."); return; }
    const changes = [...changed, ...given].flatMap((r): Change[] => {
      const entry = room.get(r.block.id);
      // Over what is on screen, and nothing newer.
      if (!entry || entry.pending || entry.value.start !== r.block.start || entry.value.end !== r.block.end) return [];
      const after = r.freed ? null : { ...entry.value, start: r.end.start, end: r.end.end };
      return after && eventProblem(after) !== null ? [] : [{ id: r.block.id, before: entry.value, after, ifSeq: entry.seq }];
    });
    const wanted = changed.length + given.length;
    busyNow.current = true;
    setWriting(true); setNote(null);
    const from = atNow.current;
    const { written, error } = await write(room, changes);
    busyNow.current = false;
    if (!alive.current) return;
    setWriting(false);
    if (atNow.current !== from) return;
    const left = wanted - written.length;
    const why = left > 0 ? `${left} of ${wanted} ${wanted === 1 ? "block" : "blocks"} could not be moved, because ${left === 1 ? "it" : "they"} changed a moment ago.` : null;
    if (written.length === 0) { setNote(error instanceof Error ? `Nothing was moved: ${error.message}` : "Nothing was moved, because it changed a moment ago. Look at the new times, then try again."); return; }
    // What is written is written: the same step again would move it twice.
    reset();
    const [one] = changed, freedOnly = written.every((w) => w.after === null);
    const n = written.filter((w) => w.after).length, f = written.length - n;
    a.onWritten(written, freedOnly ? `Freed up ${f} ${f === 1 ? "block" : "blocks"}`
      : n === 1 && f === 0 && one ? (one.placed?.goesOn ? `“${one.block.title}” goes on until ${clock(one.end.end, hour12)}` : `Moved “${one.block.title}”`)
      : `Moved ${n} ${n === 1 ? "block" : "blocks"}${f > 0 ? ` and freed up ${f}` : ""}`);
    if (why) a.onCannot(why);
  };

  const ghosts = useMemo(() => changed.flatMap((r): Occurrence[] => {
    const s = stored.find((x) => x.id === r.block.id && x.private === r.block.private);
    return s ? [{ id: occurrenceId(r.block), eventId: s.id, value: { ...s.value, start: r.end.start, end: r.end.end }, day: dayKey(r.end.start), repeating: false, private: s.private, readOnly: true }] : [];
  }), [plan, stored]);
  const was = useMemo(() => new Map([...changed, ...given].map((r) => [occurrenceId(r.block), { start: r.block.start, end: r.block.end }] as const)), [plan]);

  return {
    open: mode !== null, start, close, line,
    follow: () => { if (line) show(line.kind === "late" ? { kind: "later" } : { kind: "find", ids: line.all.map((o) => o.block.id) }); },
    dismiss: () => { if (line) hush(line.kind === "late" ? [overrunKey(line.over)] : line.all.map(overlapKey)); },
    isOn: (o) => place !== null && mode === null && open4.some((b) => b.id === o.eventId && b.private === o.private && plannedIds.has(b.id) && b.start <= now && b.end > now),
    later, setLater: (next) => { setChosen(next); setNote(null); }, finding: mode?.kind === "find", on: plan.on, rows: plan.rows,
    tick: (id, on) => { setNote(null); setTicks((m) => new Map(m).set(id, on)); },
    free: (id, on) => { setNote(null); setFreed((s) => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next; }); },
    rest, setRest, next: plan.next, moving: changed.length, freeing: given.length, move: () => void move(), writing, note, ghosts, was,
    reveal: (id) => { const r = plan.rows.find((x) => occurrenceId(x.block) === id); if (r) setRevealed({ id: r.block.id }); }, revealed, stays: plan.stay,
    byHand: (id, to) => {
      const b = planned.find((x) => x.id === id);
      if (b) hush(overlapped([{ ...b, ...to }], everything.filter((f) => f.id !== occurrenceId(b)), Date.now()).map(overlapKey));
    },
  };
}
