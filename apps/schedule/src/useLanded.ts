// "A meeting landed on your planned time" (landedOn.ts): what the line above Week and Day and the block's own dialog share. It
// looks when the schedule changes, asks the Board when a task is due only while something has landed on one, and writes on a press
// alone: every block of one press in one change, each only while it is as it was shown, with one Undo for all of it (undo.ts).
import { mini, type CollabRoom } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { deadlineOf } from "./fitTasks";
import { write, type Change } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { KNOWN_KEY, LEFT, isPlanned, landed, lookRange, movedAllSaid, movesFor, pairsIn, placeRange, readKnown, taskOf, withKnown, type Known, type Move } from "./landedOn";
import { eventProblem, expandEvents, skipDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { oneOf } from "./oneDate";
import type { PlanTask } from "./taskBlocks";
import { movedSaid, type Undoable } from "./undo";
import { useBoardTasks, type BoardState } from "./useBoardTasks";
import type { WorkHours } from "./workHours";

type Room = CollabRoom<ScheduleEvent, never>;
type Row = { id: string; seq: number; at?: number };

export interface LandedArgs {
  /** Which schedule is open; null while it is opening, or its events and answers are not all read. */
  place: string | null;
  stored: Stored[];
  /** The rows both rooms hold, for the version of each event and when it last changed. */
  rows: { own: readonly Row[]; shared: readonly Row[] };
  allMine: boolean;
  me: Person;
  now: number;
  hour12: boolean;
  /** The week shown, whether as Week or as one day of it. */
  week: Span;
  declined: (o: Occurrence) => boolean;
  /** The Board as "Fit my tasks" already reads it; null while that is off. */
  board: { board: BoardState; tasks: PlanTask[] } | null;
  roomNow: (own: boolean) => Room | null;
  /** The person's own working hours, when they set them. */
  hours?: WorkHours | undefined;
  /** Said above the grid when nothing, or not all of it, was moved. */
  onCannot: (why: string) => void;
  onMoved: (undo: Undoable<Room>[], said: string) => void;
}

export interface Landed {
  /** Every block of planned time something landed on; empty when there is nothing to say. */
  moves: Move[];
  moving: boolean;
  /** Moves these; answers whether they all went. */
  move: (moves: Move[]) => Promise<boolean>;
  leave: (moves: Move[]) => void;
}

const readStored = async (): Promise<Known> => readKnown((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: KNOWN_KEY }))?.value);
const CHANGED = "Your schedule changed just now, so nothing was moved. Look at it again before you move anything.";

export function useLanded(a: LandedArgs): Landed {
  const { place, stored, now, allMine, me } = a;
  const [known, setKnown] = useState<{ place: string; is: Known } | null>(null);
  const [moving, setMoving] = useState(false);
  const busy = useRef(false);
  const placeNow = useRef(place);
  placeNow.current = place;

  // Another view may have left one, or this one a moment ago: what is read never takes back what is known here.
  useEffect(() => {
    if (place === null) return;
    let live = true;
    const read = () => void readStored().catch((): Known => ({})).then((is) => {
      if (live) setKnown((was) => ({ place, is: withKnown(was?.place === place ? was.is : {}, is) }));
    });
    read();
    const offs: (() => void)[] = [];
    try {
      offs.push(mini.on("visibility", (visible) => { if (visible) read(); }),
        mini.on("storage.changed", (e) => { if ((e as { key?: unknown } | null)?.key === KNOWN_KEY) read(); }));
    } catch { /* not hosted yet */ }
    return () => { live = false; for (const off of offs) off(); };
  }, [place]);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const remember = (more: Known) => {
    if (place === null) return;
    setKnown((was) => ({ place, is: withKnown(was?.place === place ? was.is : {}, more) }));
    saving.current = saving.current.then(async () => {
      if (placeNow.current === place) await mini.cap("storage.kv", "set", { key: KNOWN_KEY, value: withKnown(await readStored(), more) });
    }).catch(() => { /* kept while Schedule is open */ });
  };

  const range = lookRange(a.week, now), minute = Math.floor(now / 60_000);
  const all = useMemo(() => (place === null ? [] : pairsIn({ stored, allMine, me, now, range })), [place, stored, allMine, me.id, minute, range?.end]);
  const row = (o: Pick<Occurrence, "private" | "eventId">) => (o.private ? a.rows.own : a.rows.shared).find((r) => r.id === o.eventId);
  const ready = known !== null && known.place === place;
  const { pairs, found } = landed(ready ? all.filter((p) => !a.declined(p.meeting)) : [], known?.is ?? {}, (o) => row(o)?.at ?? 0);
  const fresh = JSON.stringify(found);
  useEffect(() => { if (fresh !== "{}") remember(JSON.parse(fresh) as Known); }, [fresh]);

  // The date of a task is asked for only while there is a task to move.
  const forTask = pairs.some((p) => taskOf(p.block) !== null);
  const own = useBoardTasks(forTask && a.board === null ? place : null);
  const { state, tasks } = a.board ? { state: a.board.board, tasks: a.board.tasks } : own;
  const waits = forTask && state === "loading";
  const moves = useMemo((): Move[] => {
    if (pairs.length === 0 || waits) return [];
    const task = (o: Occurrence) => tasks.find((t) => t.id === taskOf(o));
    // Time for a task that is finished is not worth another place.
    const open = pairs.filter((p) => !task(p.block)?.done);
    const taken = open.length === 0 ? [] : expandEvents(stored, placeRange(open, now))
      .filter((o) => (allMine || takesTimeOf(o, me, me)) && (isPlanned(o, allMine) || !a.declined(o)));
    return movesFor(open, { taken, now, due: (o) => { const t = task(o); return t ? deadlineOf(t) : null; }, hours: a.hours });
  }, [pairs.map((p) => `${p.key}${p.block.id}`).join(" "), stored, minute, waits, tasks, a.hours]);

  /** The rooms still hold exactly what was drawn, so each time is still open and nothing is written over. */
  const asShown = (own: boolean): boolean => {
    const rows = own ? a.rows.own : a.rows.shared, there = a.roomNow(own)?.entries() ?? [];
    const seqs = new Map(there.map((e) => [e.id, e.seq]));
    return there.length === rows.length && rows.every((r) => seqs.get(r.id) === r.seq);
  };

  const move = async (which: Move[]): Promise<boolean> => {
    const list = which.flatMap((m) => (m.to ? [{ ...m, to: m.to }] : []));
    const [first] = list;
    if (busy.current || !first) return false;
    // Planned time is all in one room: the Only me events, or the schedule itself when it is the person's alone.
    const target = a.roomNow(first.block.private);
    if (!target || target.readOnly) { a.onCannot("Your planned time cannot be changed right now, so nothing was moved."); return false; }
    if (!asShown(true) || !asShown(false)) { a.onCannot(CHANGED); return false; }
    if (list.some((m) => m.to.start < Date.now())) { a.onCannot("That time has already passed, so nothing was moved."); return false; }

    // One date of time that repeats leaves the series and stands by itself, so the other dates stay where they are.
    interface Part { id: string; before: ScheduleEvent; seq: number; day: number; made: string[]; changes: Change[] }
    const parts = new Map<string, Part>();
    for (const m of list) {
      const { eventId: id } = m.block, entry = target.get(id);
      if (!entry) { a.onCannot(CHANGED); return false; }
      const part: Part = parts.get(id) ?? { id, before: entry.value, seq: entry.seq, day: m.block.value.start, made: [], changes: [] };
      parts.set(id, part);
      const [head] = part.changes;
      const rest = m.block.repeating ? skipDay(head?.after ?? entry.value, m.block.day) : { ...entry.value, ...m.to };
      if (!rest || eventProblem(rest) !== null) { a.onCannot("That time could not be moved. Open it to change it."); return false; }
      if (head) head.after = rest; else part.changes.push({ id, before: entry.value, after: rest, ifSeq: entry.seq });
      if (!m.block.repeating) continue;
      const newId = crypto.randomUUID();
      part.made.push(newId);
      part.changes.push({ id: newId, before: null, after: oneOf(entry.value, m.to), ifSeq: 0 });
    }

    busy.current = true;
    setMoving(true);
    const { written, error } = await write(target, [...parts.values()].flatMap((p) => p.changes));
    const seqs = new Map(written.map((w) => [w.id, w.seq]));
    const undo: Undoable<Room>[] = [];
    let failed = false;
    for (const p of parts.values()) {
      if (p.changes.every((c) => seqs.has(c.id))) {
        const [one, ...more] = p.made.map((id) => ({ id, seq: seqs.get(id) ?? 0 }));
        undo.push(...more.map((x): Undoable<Room> => ({ room: target, private: first.block.private, id: x.id, value: null, before: 0, after: x.seq, day: p.day })),
          { room: target, private: first.block.private, id: p.id, value: p.before, before: p.seq, after: seqs.get(p.id) ?? 0, day: p.day, ...(one ? { made: one } : {}) });
        continue;
      }
      failed = true;
      // Half of a date that left its series: it goes back, so the time is there once.
      await write(target, p.changes.flatMap((c) => { const seq = seqs.get(c.id); return seq === undefined ? [] : [{ id: c.id, before: c.after, after: c.before, ifSeq: seq }]; }));
    }
    busy.current = false;
    setMoving(false);
    if (a.roomNow(first.block.private) !== target) return false;
    const [only] = list;
    if (undo.length) a.onMoved(undo, list.length === 1 && only ? movedSaid(only.block.value, only.to, false, Date.now(), a.hour12)
      : failed ? "Moved some of your planned time" : movedAllSaid(list.map((m) => ({ from: m.block.value.start, to: m.to.start })), Date.now(), a.hour12));
    if (failed) a.onCannot(`${undo.length ? "Not all of it" : "Nothing"} was moved. ${error instanceof Error ? error.message : "Look at your schedule and try again."}`);
    return !failed;
  };

  const leave = (which: Move[]) => remember(Object.fromEntries(which.flatMap((m) => m.keys.map((k) => [k, LEFT]))));
  return { moves, moving, move, leave };
}
