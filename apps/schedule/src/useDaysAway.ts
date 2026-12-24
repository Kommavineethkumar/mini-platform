// "Days away" (Labs, daysAway.ts): the marks of one schedule, what falls in the days of a marked event, and the presses in its list. A
// press changes one thing, or the same answer for several meetings: a block of the person's own time in its room, an answer in the
// answers' room, or the date of a task on the Board through Board's own action. Each is written only over what was shown, and each
// has an Undo that leaves alone what changed since. The Board is asked only while a list, or the line about one, is in sight.
import { mini, type CollabRoom } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BACK_DAYS, aroundAway, awayKey, canBeAway, fallsIn, readMarks, timeBack, timeSaid, withMark, type AwayList, type AwayMeeting } from "./daysAway";
import { write, type Change } from "./fitWrites";
import { dayLabel, takesTimeOf } from "./freeTime";
import { addDays, dayFromKey, dayKey, eventProblem, expandEvents, skipDay, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { oneOf } from "./oneDate";
import { askedOf, type Declined, type Replies } from "./RepliesView";
import type { PlanTask } from "./taskBlocks";
import { UPDATE_ACTION, useBoardTasks, type BoardState } from "./useBoardTasks";
import type { WorkHours } from "./workHours";

type Room = CollabRoom<ScheduleEvent, never>;
const GET_ACTION = "teamboard.task.get.v1";

export interface DaysAwayArgs {
  /** Which schedule is open; null while it is opening, or while the lab is off. */
  place: string | null;
  /** Both rooms and the answers have been read. */
  ready: boolean;
  stored: Stored[];
  allMine: boolean;
  me: Person;
  now: number;
  hour12: boolean;
  hours?: WorkHours | undefined;
  replies: Pick<Replies, "turnout" | "decline" | "putBack">;
  /** The event whose own window is open, by id. */
  opened: string | null;
  roomNow: (own: boolean) => Room | null;
}

/** Something looked after here, until Schedule closes. `back` answers why it could not be taken back, or null. */
export interface AwayDone { key: number; said: string; /** What Undo says once it is taken back. */ undone: string; /** Others see it: an answer. */ sent?: boolean; back: () => Promise<string | null> }
/** What stands in the list of one event. */
export interface AwayView {
  event: Stored;
  list: AwayList;
  /** The first working day after, and the last one before; null when none is left. */
  back: number;
  before: number | null;
  done: readonly AwayDone[];
}
export interface DaysAway {
  marked: (id: string) => boolean;
  /** Marks an event, or takes the mark away. An event that is not there yet keeps its tick here until it is (`added`). */
  tick: (id: string, on: boolean, there: boolean) => void;
  /** An event was made or changed: its tick is kept, and the line about it is shown. */
  added: (id: string, value: ScheduleEvent) => void;
  /** What the mark could not be kept for. */
  problem: string | null;
  viewOf: (id: string) => AwayView | null;
  /** The event the line above the week is about. */
  line: AwayView | null;
  putAway: () => void;
  /** The event whose list is open. */
  open: AwayView | null;
  setOpen: (id: string | null) => void;
  board: BoardState;
  retryBoard: () => void;
  canChangeTasks: boolean;
  busy: boolean;
  /** What the last press came to. */
  said: { text: string; wrong?: true; done?: AwayDone } | null;
  decline: (id: string, meetings: readonly AwayMeeting[]) => void;
  free: (id: string, block: Occurrence) => void;
  moveOn: (id: string, block: Occurrence) => void;
  setDue: (id: string, task: PlanTask, day: number) => void;
  undo: (id: string, done: AwayDone) => void;
}

const readStored = async (key: string): Promise<string[]> => readMarks((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value);
const words = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).trim(); return /[.?!]$/.test(s) ? s : `${s}.`; };
const NAME_MAX = 60;
export const short = (title: string): string => { const t = [...title.trim()]; return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : t.join(""); };
const CHANGED = "That changed a moment ago, so it was left as it is. Look at it again.";
const LEFT = "That changed since, so it was left as it is.";
/** The day a task is due, as the Board has it now: null for none, undefined when it did not say. */
const dueNow = async (id: string): Promise<string | null | undefined> => {
  const due = (await mini.call<unknown>(GET_ACTION, { id }) as { due?: unknown } | null)?.due;
  return due === null ? null : typeof due === "string" ? due.slice(0, 10) : undefined;
};

export function useDaysAway(a: DaysAwayArgs): DaysAway {
  const { place, stored, me, allMine, now, hour12, hours } = a;
  const [marks, setMarks] = useState<{ place: string; ids: readonly string[] } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [lineId, setLine] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [done, setDone] = useState<ReadonlyMap<string, readonly AwayDone[]>>(new Map());
  const [said, setSaid] = useState<DaysAway["said"]>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Dates given here that the last answer of the Board does not have yet: `seen` is what that answer says. */
  const [dues, setDues] = useState<ReadonlyMap<string, { seen: string | undefined; to: string }>>(new Map());
  const working = useRef(false), count = useRef(0), placeNow = useRef(place);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  placeNow.current = place;

  useEffect(() => {
    setFresh(null); setLine(null); setOpenId(null); setDone(new Map()); setSaid(null); setProblem(null); setDues(new Map());
    if (place === null) return;
    let live = true;
    const key = awayKey(place), read = () => void readStored(key).then((ids) => { if (live) setMarks({ place, ids }); }, () => { /* nothing is marked then */ });
    read();
    const offs: (() => void)[] = [];
    try {
      offs.push(mini.on("visibility", (visible) => { if (visible) read(); }), mini.on("storage.changed", (e) => { if ((e as { key?: unknown } | null)?.key === key) read(); }));
    } catch { /* not hosted yet */ }
    return () => { live = false; for (const off of offs) off(); };
  }, [place]);
  const ids = marks && marks.place === place ? marks.ids : [];

  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const keep = (id: string, on: boolean) => {
    if (place === null) return;
    const key = awayKey(place), hold = (v: boolean) => setMarks((was) => ({ place, ids: withMark(was?.place === place ? was.ids : [], id, v) }));
    setProblem(null);
    hold(on);
    // On what is kept at that moment, one after the other: another window may have marked something too.
    saving.current = saving.current.then(async () => mini.cap("storage.kv", "set", { key, value: { v: 1, ids: withMark(await readStored(key), id, on) } })).catch(() => {
      if (!alive.current || placeNow.current !== place) return;
      hold(!on);
      setProblem("This device could not keep that just now. Try again.");
    });
  };

  // An event that is over, gone, or no longer about whole days has no list.
  const eventOf = (id: string | null): Stored | undefined => (id === null || !a.ready || !ids.includes(id) ? undefined : stored.find((s) => s.id === id && canBeAway(s.value) && s.value.end > now));
  const wanted = place !== null && !!(eventOf(lineId) ?? eventOf(openId) ?? eventOf(a.opened));
  const board = useBoardTasks(wanted ? place : null);
  const heard = useRef(board.tasks);
  heard.current = board.tasks;
  const tasks = useMemo(() => board.tasks.map((t) => { const d = dues.get(t.id); return d && d.seen === t.due ? { ...t, due: d.to } : t; }), [board.tasks, dues]);
  const awayDays = stored.filter((s) => ids.includes(s.id) && canBeAway(s.value)).map((s): Span => s.value);

  const viewOf = (id: string | null): AwayView | null => {
    const event = eventOf(id);
    if (!event) return null;
    const list = fallsIn({ days: event.value, except: event.id, stored, me, allMine, now, tasks, declined: (o) => { const mine = a.replies.turnout(askedOf(o))?.mine; return mine?.answer === "no" && !mine.changed; } });
    return { event, list, ...aroundAway(event.value, { now, hours, others: awayDays.filter((d) => d !== event.value) }), done: done.get(event.id) ?? [] };
  };

  /** One press at a time: a second one while it is written does nothing. What it came to is said, and stands under Done with its Undo. */
  const run = async (id: string, work: () => Promise<Omit<AwayDone, "key">>) => {
    if (working.current || place === null) return;
    working.current = true;
    setBusy(true);
    setSaid(null);
    let got: Awaited<ReturnType<typeof work>> | null = null, wrong = "";
    try { got = await work(); } catch (e) { wrong = words(e); }
    working.current = false;
    if (!alive.current) return;
    setBusy(false);
    // Another workspace was opened meanwhile: what was changed stays there, and nothing is said about it here.
    if (placeNow.current !== place) return;
    if (!got) { setSaid({ text: wrong, wrong: true }); return; }
    const entry: AwayDone = { ...got, key: ++count.current };
    setDone((was) => new Map(was).set(id, [entry, ...(was.get(id) ?? [])]));
    setSaid({ text: `${entry.said}.`, done: entry });
  };
  const undo = (id: string, entry: AwayDone) => void (async () => {
    if (working.current || place === null) return;
    working.current = true;
    setBusy(true);
    setSaid(null);
    let why: string | null = null, failed = false;
    try { why = await entry.back(); } catch (e) { why = words(e); failed = true; }
    working.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (placeNow.current !== place) return;
    // What could not be reached can be tried again; what changed since has nothing left to take back.
    if (!failed) setDone((was) => new Map(was).set(id, (was.get(id) ?? []).filter((d) => d !== entry)));
    setSaid(why === null ? { text: `${entry.undone}.` } : { text: why, wrong: true });
  })();

  const decline = (id: string, meetings: readonly AwayMeeting[]) => void run(id, async () => {
    const times = meetings.flatMap((m) => m.times), taken: Declined[] = await a.replies.decline(times.map(askedOf));
    const [one] = meetings, some = taken.length < times.length ? `${taken.length} of ${times.length} times` : "";
    const what = some || (meetings.length === 1 && one ? `“${short(one.times[0]?.value.title ?? "")}”${times.length > 1 ? `, ${times.length} times` : ""}` : `${meetings.length} meetings`);
    return { said: `Sent “I can’t come” for ${what}`, undone: `Took back “I can’t come” for ${what}`, sent: true, back: async () => {
      const left = await a.replies.putBack(taken);
      return left === 0 ? null : left === taken.length ? LEFT : `${left} of ${taken.length} answers changed since, so they were left as they are.`;
    } };
  });

  /** The version that was drawn is still there: `block` was read from it. */
  const entryOf = (block: Occurrence): { room: Room; value: ScheduleEvent; seq: number } => {
    const room = a.roomNow(block.private), entry = room?.get(block.eventId), drawn = stored.find((s) => s.private === block.private && s.id === block.eventId);
    if (!room || room.readOnly) throw new Error("Your own time cannot be changed right now, so nothing was changed.");
    if (!entry || entry.pending || !drawn || entry.value.start !== drawn.value.start || entry.value.end !== drawn.value.end || (block.repeating && entry.value.skipped?.includes(block.day))) throw new Error(CHANGED);
    return { room, value: entry.value, seq: entry.seq };
  };
  const put = async (own: boolean, room: Room, changes: Change[]): Promise<AwayDone["back"]> => {
    const { written, error } = await write(room, changes);
    const reverse = written.map((w): Change => ({ id: w.id, before: w.after, after: w.before, ifSeq: w.after ? w.seq : 0 })).reverse();
    if (written.length < changes.length) {
      // Half of a date that left its series: it goes back, so the time is there once.
      if (reverse.length > 0) await write(room, reverse);
      throw new Error(error instanceof Error ? `Nothing was changed. ${error.message}` : "Nothing was changed. Try again.");
    }
    return async () => {
      if (a.roomNow(own) !== room) return "This schedule changed, so that was left as it is.";
      if (reverse.some((r) => (room.get(r.id)?.seq ?? 0) !== r.ifSeq)) return LEFT;
      const back = await write(room, reverse);
      if (back.written.length < reverse.length) throw back.error instanceof Error ? back.error : new Error("That could not be undone. Try again.");
      return null;
    };
  };
  const without = (block: Occurrence, value: ScheduleEvent): ScheduleEvent | null => {
    const rest = block.repeating ? skipDay(value, block.day) : null;
    if (block.repeating && !rest) throw new Error("Too many dates of this one were changed one at a time. Open it to change it.");
    return rest;
  };
  const backAt = (block: Occurrence): string => `“${short(block.value.title)}” is back on ${timeSaid(block.value, hour12)}`;
  const free = (id: string, block: Occurrence) => void run(id, async () => {
    const { room, value, seq } = entryOf(block);
    const back = await put(block.private, room, [{ id: block.eventId, before: value, after: without(block, value), ifSeq: seq }]);
    return { said: `Freed ${timeSaid(block.value, hour12)}, “${short(block.value.title)}”`, undone: backAt(block), back };
  });
  const moveOn = (id: string, block: Occurrence) => void run(id, async () => {
    const { room, value, seq } = entryOf(block), view = viewOf(id), at = Date.now();
    if (!view) throw new Error(CHANGED);
    // The events there are now, the days away among them, and not one this person said they can't come to.
    const busy = expandEvents(stored, { start: view.back, end: addDays(view.back, BACK_DAYS) })
      .filter((o) => (allMine || takesTimeOf(o, me, me)) && a.replies.turnout(askedOf(o))?.mine?.answer !== "no").map((o): Span => o.value);
    const to = timeBack(block.value.end - block.value.start, { busy, back: view.back, now: at, hours });
    if (!to) throw new Error("No open time was found in the four weeks after you are back, so nothing was moved.");
    const next = block.repeating ? oneOf(value, to) : { ...value, ...to };
    if (eventProblem(next) !== null) throw new Error("That time could not be moved. Open it to change it.");
    const changes: Change[] = block.repeating
      ? [{ id: block.eventId, before: value, after: without(block, value), ifSeq: seq }, { id: crypto.randomUUID(), before: null, after: next, ifSeq: 0 }]
      : [{ id: block.eventId, before: value, after: next, ifSeq: seq }];
    return { said: `Moved “${short(block.value.title)}” to ${timeSaid(to, hour12)}`, undone: backAt(block), back: await put(block.private, room, changes) };
  });

  const setDue = (id: string, task: PlanTask, day: number) => void run(id, async () => {
    const was = task.due, to = dayKey(day);
    if (was === undefined || await dueNow(task.id) !== was) { board.retry(); throw new Error("That task has another date on the Board now, so it was left as it is."); }
    await mini.call<unknown>(UPDATE_ACTION, { id: task.id, due: to });
    // Against what the Board answered last, which may be from before this press or after it.
    const show = (due: string) => setDues((d) => new Map(d).set(task.id, { seen: heard.current.find((t) => t.id === task.id)?.due, to: due }));
    if (placeNow.current === place) show(to);
    return { said: `“${short(task.title)}” is now due ${dayLabel(day)}`, undone: `“${short(task.title)}” is due ${dayLabel(dayFromKey(was) ?? day)} again`, back: async () => {
      if (placeNow.current !== place) return "This schedule changed, so that was left as it is.";
      if (await dueNow(task.id) !== to) return "That task has another date on the Board now, so it was left as it is.";
      await mini.call<unknown>(UPDATE_ACTION, { id: task.id, due: was });
      show(was);
      return null;
    } };
  });

  const line = viewOf(lineId);
  return {
    marked: (id) => ids.includes(id) || fresh === id,
    tick: (id, on, there) => { if (there) keep(id, on); else { setProblem(null); setFresh(on ? id : null); } },
    added: (id, value) => {
      const ticked = fresh === id;
      if (ticked) { setFresh(null); if (canBeAway(value)) keep(id, true); }
      if ((ticked || ids.includes(id)) && canBeAway(value) && value.end > startOfDay(Date.now())) { setSaid(null); setLine(id); }
    },
    problem, viewOf, line, putAway: () => setLine(null),
    open: viewOf(openId), setOpen: (id) => { setSaid(null); setOpenId(id); },
    board: board.state, retryBoard: board.retry, canChangeTasks: board.canChange === true, busy, said, decline, free, moveOn, setDue, undo,
  };
}
