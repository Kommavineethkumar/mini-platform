// "Fit my tasks" (Labs, `labsFitTasks`): what the panel, the line above the grid and the grid's dashed blocks share. The rules of
// where a block goes are in fitTasks.ts, what became of one in taskBlocks.ts, the writes and their undo in fitWrites.ts.
//
// A proposal is only ever on this screen. "Add" writes them all as Only me events, in the room the River's planned blocks go to:
// nobody is told, no event that is there is touched, and the Board and Notes are only read. A to-do is ticked in its note only when
// the person presses for it in the block's dialog (NoteTodos.tsx).
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { GAP, LENGTHS_KEY, deadlineOf, fitRange, lengthOf, nextOpen, overWhat, parseLengths, readFitAsk, withLength, type AskedFit, type AskedTask, type FitTask, type Short, type Slot } from "./fitTasks";
import { todosOf } from "./about";
import { write, type BlockRoom, type Change, type Written } from "./fitWrites";
import { spacedTimes, takesTimeOf } from "./freeTime";
import { MINUTE, dayKey, daysBetween, expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { QUICK, endWith, fitTogether } from "./quickThings";
import { SLIPPED_DAYS, blocksOf, fitBlock, freeable, isEarlier, keeping, leftOf, refOf, setAside, slippedBlocks, sortTasks, titleOf, whenSaid, withoutTime, type PlanTask, type TaskBlock } from "./taskBlocks";
import { askedOf, type Replies } from "./RepliesView";
import { isOut } from "./replies";
import { useBoardTasks, type BoardState } from "./useBoardTasks";
import { useNoteTodos } from "./useNoteTodos";
import type { WorkHours } from "./workHours";

/** A proposed block. `of`: the task it is for, or the quick to-dos that share it. `byHand`: the person chose this time, so finding others leaves it where it is. */
export interface Proposal extends Slot { key: string; title: string; of: PlanTask[]; byHand?: true }
/** Whether a proposal is for a task. */
export const isFor = (p: Proposal, taskId: string): boolean => p.of.some((t) => t.id === taskId);
/** How many other times one proposal offers. */
const OTHER_TIMES = 6;
/** How many days are looked through for them. */
const OTHER_DAYS = 28;
/** The ids of the dashed blocks in the grid. */
const GHOST = "fit:";
export const isGhost = (id: string): boolean => id.startsWith(GHOST);

const keyOf = (of: PlanTask[], part: number): string => `${of[0]?.id ?? ""}#${part}`;
const propose = (slots: Slot[], tasks: ReadonlyMap<string, PlanTask>, together: ReadonlyMap<string, string[]> = new Map(), byHand = false): Proposal[] =>
  slots.map((s) => {
    const of = (together.get(s.taskId) ?? [s.taskId]).flatMap((id) => tasks.get(id) ?? []);
    return { ...s, of, key: keyOf(of, s.part), title: titleOf(of), ...(byHand ? { byHand: true as const } : {}) };
  });
/** The proposals without some tasks. A shared one keeps its start and the to-dos that stay. */
const without = (list: Proposal[], gone: (taskId: string) => boolean): Proposal[] => list.flatMap((p) => {
  const of = p.of.filter((t) => !gone(t.id));
  if (of.length === p.of.length) return [p];
  return of.length === 0 ? [] : [{ ...p, of, taskId: of[0]?.id ?? "", key: keyOf(of, p.part), title: titleOf(of), end: endWith(p, p.of.length, of.length) }];
});
const blocksWord = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;

export interface FitArgs {
  on: boolean;
  /** Which schedule is open; null while it is opening. */
  place: string | null;
  /** Both rooms have been read, and there is one a block can be written to that stays on this device. */
  ready: boolean;
  canWrite: boolean;
  /** Others in this shared schedule see when this person is busy with their Only me events (busy.ts). */
  othersSeeBusy: boolean;
  stored: Stored[];
  allMine: boolean;
  /** The dated to-dos of Notes that the calendar shows ("To-dos from your notes", Labs); null when it shows none of Notes. */
  todosShown?: readonly PlanTask[] | null;
  /** What takes their time in other workspaces, as it is now (Labs, otherPlaces.ts): no task is put there. */
  alsoTaken?: () => readonly Span[];
  me: Person;
  /** Who said what about an event (replies.ts): one this person is not coming to does not take their time. */
  turnout: Replies["turnout"];
  now: number;
  hour12: boolean;
  /** The person's own working hours (workHours.ts). */
  hours?: WorkHours | undefined;
  /** The week shown, whether as Week or as one day of it, and the days that are drawn. */
  week: Span;
  drawn: Span;
  roomNow: () => BlockRoom | null;
  /** Goes to a day in the grid. `ask`: another app asked, for that day alone or, with no day named, for the week it is in. */
  onShowDay: (day: number, ask?: "day" | "week") => void;
  /** Said above the grid when an ask cannot be carried out here. */
  onCannot: (why: string) => void;
  /** Blocks were written: what to say, with an Undo that takes all of them back (undo.ts). */
  onWritten: (written: Written[], said: string) => void;
}

export interface Fit {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Opens the panel at one proposal: its dashed block was pressed. A new object each time, so a second press counts. */
  reveal: (key: string) => void;
  revealed: { key: string } | null;
  board: BoardState;
  notes: BoardState;
  retry: () => void;
  focusHere: boolean;
  /** What is known of the Board's tasks and of the to-dos in Notes, finished ones too. */
  tasks: PlanTask[];
  /** Every task of the Board is in `tasks`. */
  whole: boolean;
  /** Ticks a to-do in its note, or opens it again, and answers what went wrong. Null when Notes cannot be asked to. */
  tickOff: ((taskId: string, done: boolean) => Promise<string | null>) | null;
  /** Asked for by another app: only its tasks are listed, on its day. */
  asked: { day: number | null } | null;
  showAll: () => void;
  first: PlanTask[];
  others: PlanTask[];
  slipped: TaskBlock[];
  /** What is still to do of a block that passed. */
  left: (block: TaskBlock) => PlanTask[];
  freeable: TaskBlock[];
  /** Tasks due in the week shown with no time ahead. */
  noTime: { count: number; /** Some of them were due before it. */ earlier: boolean; /** Notes was not asked, so it says "Board tasks". */ board: boolean };
  aside: (taskId: string) => Span[];
  ticked: (taskId: string) => boolean;
  tick: (taskId: string, on: boolean) => void;
  length: (taskId: string) => number;
  setLength: (taskId: string, minutes: number) => void;
  proposals: Proposal[];
  shorts: Map<string, Short>;
  find: () => void;
  clear: () => void;
  useNear: (taskId: string) => void;
  leaveOut: (key: string) => void;
  /** Moves one to start at an instant, keeping its length. */
  move: (key: string, start: number) => void;
  otherTimes: (key: string) => Span[];
  /** The event a proposal lies over: only its title, or that it is there at all. */
  clash: (key: string) => string | null;
  add: () => void;
  moveOn: (blocks: TaskBlock[]) => void;
  drop: (blocks: TaskBlock[]) => void;
  free: () => void;
  /** What just happened or could not, in words. */
  note: string | null;
  writing: boolean;
  /** The dashed blocks for the grid, as the events they would become. */
  ghosts: Occurrence[];
  only: number | null;
}

export function useFitTasks(a: FitArgs): Fit {
  const { on, now, stored, me, hour12 } = a;
  const place = on ? a.place : null;
  const board = useBoardTasks(place);
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<{ key: string } | null>(null);
  const [ask, setAsk] = useState<{ fit: AskedFit; at: number } | null>(null);
  const [asked, setAsked] = useState<AskedFit | null>(null);
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [shorts, setShorts] = useState<ReadonlyMap<string, Short>>(new Map());
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const busyNow = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // Another schedule, or the switch off: nothing of the last one stays.
  const reset = () => { setOpen(false); setAsked(null); setChosen(new Map()); setProposals([]); setShorts(new Map()); setNote(null); };
  const placeNow = useRef(place);
  useEffect(() => { if (placeNow.current !== place) { placeNow.current = place; reset(); } }, [place]);

  useEffect(() => {
    if (place === null) return;
    let live = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LENGTHS_KEY })
      .then((r) => { if (live) setLengths((was) => ({ ...parseLengths(r?.value), ...was })); }, () => { /* nothing remembered: the usual hour */ });
    return () => { live = false; };
  }, [place]);

  // Another app asks to place some tasks (view parameters, `readFitAsk`). It waits here until the schedule and the Board are read.
  useEffect(() => {
    try {
      return mini.onViewParams((p, handoff) => {
        const at = Date.now();
        const fit = handoff?.resume ? null : readFitAsk(p, at);
        if (fit) setAsk({ fit, at });
      });
    } catch { return undefined; /* not hosted yet */ }
  }, []);

  const today = startOfDay(now);
  const blocks = useMemo(() => (place === null ? [] : blocksOf(stored, a.allMine, today)), [stored, a.allMine, place, today]);
  // Notes is read only while its answer is of use: the panel lists its to-dos, or a block for one is here and not long over.
  const forNotes = useMemo(() => blocks.some((b) => todosOf(b.value).length > 0 && daysBetween(b.value.end, today) <= SLIPPED_DAYS), [blocks, today]);
  const notes = useNoteTodos(place !== null && (forNotes || (open && !asked)) ? place : null, forNotes);
  const tasks = useMemo<PlanTask[]>(() => [...board.tasks, ...notes.todos], [board.tasks, notes.todos]);
  const slipped = useMemo(() => slippedBlocks(blocks, tasks, now), [blocks, tasks, now]);
  const free = useMemo(() => freeable(blocks, tasks, now), [blocks, tasks, now]);
  const known = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const left = (b: TaskBlock): PlanTask[] => leftOf(b, blocks, tasks, now).flatMap((t) => known.get(t.key) ?? []);
  const only = asked?.day ?? null;

  // A task whose block slipped is at the top of the panel, with what can be done about it: once is enough.
  const above = useMemo(() => new Set(slipped.flatMap((b) => left(b).map((t) => t.id))), [slipped, blocks, known]);
  const { first, others } = useMemo(() => {
    if (!asked) {
      return sortTasks(tasks.filter((t) => !above.has(t.id)), a.week, now);
    }
    // What the other app said stands in for a task the Board did not answer about; what the Board says of a task it knows wins.
    const said = (t: AskedTask): PlanTask => known.get(t.id) ?? { id: t.id, title: t.title, done: false, mine: true };
    return { first: asked.tasks.map(said).filter((t) => !t.done), others: [] };
  }, [asked, tasks, known, above, a.week.start, a.week.end, now]);
  // The line counts what the panel would tick. While Notes has not been asked for the panel, what the calendar shows of it is as good.
  const todos = notes.state === "ok" ? notes.todos : a.todosShown ?? null;
  const untimed = useMemo(() => (a.week.end > now ? withoutTime([...board.tasks, ...(todos ?? [])].filter((t) => !above.has(t.id)), blocks, a.week, now) : []), [board.tasks, todos, above, blocks, a.week, now]);
  const listed = useMemo(() => new Map([...first, ...others].map((t) => [t.id, t])), [first, others]);

  const aside = (taskId: string): Span[] => setAside(blocks, taskId, now).map((b) => b.value);
  const byDefault = (t: PlanTask): boolean => {
    const spans = aside(t.id);
    return only !== null ? !spans.some((s) => dayKey(s.start) === dayKey(only)) : spans.length === 0;
  };
  const ticked = (taskId: string): boolean => chosen.get(taskId) ?? first.some((t) => t.id === taskId && byDefault(t));
  const length = (taskId: string): number => lengths[taskId] ?? (listed.get(taskId)?.note ? QUICK : lengthOf(asked?.tasks.find((t) => t.id === taskId)?.minutes));

  /** What takes the person's time in the days a block could go to, as it is now. */
  const taken = (): Occurrence[] => expandEvents(stored, fitRange(Date.now(), Math.max(a.week.start, only ?? 0)))
    .filter((o) => a.allMine || (takesTimeOf(o, me, me) && !isOut(a.turnout(askedOf(o)))));
  /** Finds times for these tasks, around `kept`, which stay where they are. */
  const place4 = (list: PlanTask[], kept: Proposal[], minutes: (id: string) => number = length): { proposals: Proposal[]; shorts: Map<string, Short> } => {
    const at = Date.now();
    const asks = list.map((t): FitTask => ({ id: t.id, minutes: minutes(t.id), due: t.due, dueMinute: t.dueMinute }));
    const there = [...blocks.map((b): Span => b.value), ...kept];
    const quick = new Set(list.filter((t) => t.note && minutes(t.id) === QUICK).map((t) => t.id));
    const f = fitTogether({ tasks: asks, quick, busy: [...taken().map((o) => o.value), ...(a.alsoTaken?.() ?? [])], blocks: there, now: at, from: a.week.start, hours: a.hours, ...(only !== null && only >= startOfDay(at) ? { only } : {}) });
    return { proposals: [...kept, ...propose(f.placed, listed, f.together)].sort((x, y) => x.start - y.start), shorts: new Map(f.short.map((s) => [s.taskId, s])) };
  };
  const found = proposals.length > 0 || shorts.size > 0;

  const find = () => {
    if (!a.ready) return;
   
    const list = [...listed.values()].filter((t) => ticked(t.id));
    // Keep the choice as it was made, so that what is found does not change what is ticked.
    setChosen(new Map([...chosen, ...list.map((t) => [t.id, true] as const)]));
    const next = place4(list, []);
    setProposals(next.proposals);
    setShorts(next.shorts);
    const placedTasks = new Set(next.proposals.flatMap((p) => p.of.map((t) => t.id))).size;
    setNote([placedTasks > 0 ? `Found time for ${placedTasks} ${placedTasks === 1 ? "task" : "tasks"}.` : "", next.shorts.size > 0 ? `${next.shorts.size} ${next.shorts.size === 1 ? "does" : "do"} not fit.` : ""].filter(Boolean).join(" ") || null);
    show(next.proposals);
  };
  /** Goes to where the first of them is, unless one is in sight already. */
  const show = (spans: Span[]) => {
    const to = spans[0];
    if (to && !spans.some((s) => s.start >= a.drawn.start && s.start < a.drawn.end)) a.onShowDay(startOfDay(to.start));
  };
  const clear = () => { setProposals([]); setShorts(new Map()); setNote(null); };

  const takeOut = (taskId: string) => {
    setProposals((was) => without(was, (id) => id === taskId));
    setShorts((was) => { const next = new Map(was); next.delete(taskId); return next; });
  };
  /** Once times are found, a task that is ticked, or gets another length, finds its own around the rest. */
  const again = (t: PlanTask, minutes?: number) => {
    const kept = without(proposals, (id) => id === t.id);
    const next = place4([t], kept, minutes === undefined ? length : () => minutes);
    setProposals(next.proposals);
    setShorts((was) => { const m = new Map(was); m.delete(t.id); for (const [k, v] of next.shorts) m.set(k, v); return m; });
  };
  const tick = (taskId: string, value: boolean) => {
    setNote(null);
    setChosen((was) => new Map(was).set(taskId, value));
    const t = listed.get(taskId);
    if (!value) takeOut(taskId);
    else if (found && t) again(t);
  };
  const setLength = (taskId: string, minutes: number) => {
    const next = withLength(lengths, taskId, minutes);
    setLengths(next);
    mini.cap("storage.kv", "set", { key: LENGTHS_KEY, value: next }).catch(() => { /* kept while Schedule is open */ });
    const t = listed.get(taskId);
    if (t && found && ticked(taskId)) again(t, minutes);
  };

  const move = (key: string, start: number) => {
    const p = proposals.find((x) => x.key === key);
    if (!p || p.start === start) return;
    if (start < Date.now()) { setNote("That time has already passed."); return; }
    const next = { ...p, start, end: start + (p.end - p.start), byHand: true as const };
    setProposals((was) => was.map((x) => (x.key === key ? next : x)).sort((x, y) => x.start - y.start));
    setNote(`“${p.title}” is now ${whenSaid(next, now, hour12)}. It is not added yet.`);
  };
  const useNear = (taskId: string) => {
    const s = shorts.get(taskId);
    if (!s?.near.length) return;
    takeOut(taskId);
    setProposals((was) => [...was, ...propose(s.near, listed, undefined, true)].sort((x, y) => x.start - y.start));
    show(s.near);
  };
  const otherTimes = (key: string): Span[] => {
    const p = proposals.find((x) => x.key === key);
    if (!p) return [];
    const at = Date.now();
    const round = (s: Span): Span => ({ start: s.start - GAP * MINUTE, end: s.end + GAP * MINUTE });
    // Its own time now counts as taken, so what is offered is another one.
    const busy = [...taken().map((o) => o.value), ...blocks.map((b) => round(b.value)), ...proposals.map((x) => (x.key === key ? x : round(x)))];
    return spacedTimes({ busy, length: p.end - p.start, from: Math.max(startOfDay(at), only ?? 0), now: at, days: OTHER_DAYS, most: OTHER_TIMES, hours: a.hours });
  };
  const clashes = useMemo(() => {
    if (proposals.length === 0) return new Map<string, string>();
    const events = taken().map((o) => ({ ...o.value, title: o.value.title }));
    return new Map(proposals.flatMap((p) => {
      const over = overWhat(p, events) ?? overWhat(p, proposals.filter((x) => x !== p));
      return over ? [[p.key, over.title] as const] : [];
    }));
  }, [proposals, stored, a.turnout, a.week.start]);

  /** One write at a time. What came of it is said, with an Undo for all of it. */
  const run = async (changes: Change[], said: (n: number) => string, after?: (done: Written[]) => void) => {
    const room = a.roomNow();
    if (busyNow.current || changes.length === 0) return;
    if (!room) { setNote("Your Only me events are not available right now, so nothing was changed."); return; }
    busyNow.current = true;
    setWriting(true); setNote(null);
    const at = place;
    const { written, error } = await write(room, changes);
    busyNow.current = false;
    if (!alive.current) return;
    setWriting(false);
    if (placeNow.current !== at) return;
    after?.(written);
    if (written.length > 0) a.onWritten(written, said(written.length));
    if (written.length < changes.length) setNote(`${changes.length - written.length} of ${blocksWord(changes.length)} could not be saved${error instanceof Error ? `: ${error.message}` : "."}`);
  };
  /** The version each block was read at: a block that changed since is refused by the room, not written over. */
  const changeOf = (b: TaskBlock, after: Change["after"]): Change[] => {
    const entry = a.roomNow()?.get(b.id);
    return entry ? [{ id: b.id, before: entry.value, after, ifSeq: entry.seq }] : [];
  };

  const add = () => {
    const at = Date.now();
    if (proposals.some((p) => p.start < at)) { setNote("A proposed time has passed. Choose another time for it, then add."); return; }
    const ids = new Map<string, string>();
    const changes = proposals.flatMap((p): Change[] => {
      const value = fitBlock({ of: p.of.map(refOf), me, at: p });
      if (!value) return [];
      const id = crypto.randomUUID();
      ids.set(id, p.key);
      return [{ id, before: null, after: value, ifSeq: 0 }];
    });
    void run(changes, (n) => `Added ${blocksWord(n)}, only on this device${a.othersSeeBusy ? ". Others here see that you are busy then" : ""}`, (done) => {
      const gone = new Set(done.map((w) => ids.get(w.id)));
      setProposals((was) => was.filter((p) => !gone.has(p.key)));
      // Their boxes go back to what the time set aside says of them.
      setChosen((was) => { const m = new Map(was); for (const p of proposals) if (gone.has(p.key)) for (const t of p.of) m.delete(t.id); return m; });
    });
  };
  const moveOn = (list: TaskBlock[]) => {
    const at = Date.now();
    const kept = proposals.map((p): Span => p);
    // Of a shared block only what is still to do goes on.
    const values = list.map((b) => keeping(b, leftOf(b, blocks, tasks, at)));
    const to = nextOpen({ lengths: values.map((v) => v.end - v.start), busy: [...taken().map((o) => o.value), ...(a.alsoTaken?.() ?? [])], blocks: [...blocks.filter((b) => !list.includes(b)).map((b) => b.value), ...kept], now: at, hours: a.hours });
    const changes = list.flatMap((b, i): Change[] => { const s = to[i]; return s ? changeOf(b, { ...(values[i] ?? b.value), start: s.start, end: s.end }) : []; });
    if (changes.length === 0) { setNote("No open time was found in the coming weeks."); return; }
    void run(changes, (n) => {
      const one = n === 1 ? changes[0]?.after : null;
      return one ? `Moved “${one.title}” to ${whenSaid(one, at, hour12)}` : `Moved ${blocksWord(n)} to the next open times`;
    }, (done) => show(done.flatMap((w) => (w.after ? [w.after] : []))));
  };
  const drop = (list: TaskBlock[]) => void run(list.flatMap((b) => changeOf(b, null)), (n) => (n === 1 ? `Dropped the block for “${list[0]?.value.title ?? ""}”` : `Dropped ${blocksWord(n)}`));
  const freeAll = () => void run(free.flatMap((b) => changeOf(b, null)), (n) => `Freed up ${blocksWord(n)}`);

  // An ask from another app, once everything it needs has been read.
  const settled = board.state !== "loading";
  useEffect(() => {
    if (!ask || a.place === null) return;
    if (!on) {
      setAsk(null);
      a.onCannot("Fit my tasks is off, so these tasks were not placed. Turn it on in Settings › Advanced › Labs, then try again.");
      return;
    }
    if (!a.ready || !settled || placeNow.current !== place) return;
    if (!a.canWrite) {
      setAsk(null);
      a.onCannot("Your Only me events are not open here, so tasks cannot be placed without putting them where others see them.");
      return;
    }
    const { fit } = ask;
    reset();
    setAsked(fit);
    setOpen(true);
    a.onShowDay(fit.day ?? startOfDay(Date.now()), fit.day === null ? "week" : "day");
    setFindSoon(true);
    setAsk(null);
  }, [ask, on, a.place, a.ready, a.canWrite, settled]);
  // "Find times" of an ask runs on the render that knows its tasks.
  const [findSoon, setFindSoon] = useState(false);
  useEffect(() => { if (findSoon && asked) { setFindSoon(false); find(); } }, [findSoon, asked]);

  // Other working hours while times are proposed: what Mini chose is looked for again, what the person placed stays.
  const hoursThen = useRef(a.hours);
  useEffect(() => {
    if (hoursThen.current === a.hours) return;
    hoursThen.current = a.hours;
    if (!found || busyNow.current) return;
    const kept = proposals.filter((p) => p.byHand), there = new Set(kept.flatMap((p) => p.of.map((t) => t.id)));
    const next = place4([...listed.values()].filter((t) => ticked(t.id) && !there.has(t.id)), kept);
    setProposals(next.proposals);
    setShorts(next.shorts);
    setNote("Found times again for your working hours.");
  }, [a.hours]);

  // A task finished on the Board, or a to-do ticked or taken out of its note, while its time was only proposed needs none any more.
  useEffect(() => {
    const over = (t: PlanTask) => { const k = known.get(t.id); return k ? k.done : !!t.note && notes.state === "ok" && notes.all; };
    if (proposals.some((p) => p.of.some(over))) { const ids = new Set(proposals.flatMap((p) => p.of.filter(over).map((t) => t.id))); setProposals((was) => without(was, (id) => ids.has(id))); setNote(null); }
  }, [known, notes.state, notes.all, proposals]);
  // Nor does one that got its time a moment ago in another window: adding it here too would put it there twice.
  const times = useRef(new Map<string, number>());
  useEffect(() => {
    const count = new Map<string, number>();
    for (const b of blocks) if (b.value.end > now) for (const t of b.of) count.set(t.key, (count.get(t.key) ?? 0) + 1);
    const more = (id: string) => (count.get(id) ?? 0) > (times.current.get(id) ?? 0);
    if (!busyNow.current) {
      if (proposals.some((p) => p.of.some((t) => more(t.id)))) { setProposals((was) => without(was, more)); setNote(null); }
      if ([...chosen.keys()].some(more)) setChosen((was) => new Map([...was].filter(([id]) => !more(id))));
    }
    times.current = count;
  }, [blocks]);

  const ghosts = useMemo(() => proposals.flatMap((p): Occurrence[] => {
    const value = fitBlock({ of: p.of.map(refOf), me, at: p });
    return value ? [{ id: `${GHOST}${p.key}`, eventId: `${GHOST}${p.key}`, value, day: dayKey(p.start), repeating: false, private: true, readOnly: false }] : [];
  }), [proposals, me.id, me.name]);

  return {
    open, setOpen: (next) => { setOpen(next); setRevealed(null); if (!next) setNote(null); }, reveal: (k) => { setOpen(true); setRevealed({ key: k }); }, revealed, board: board.state, notes: notes.state, retry: () => { board.retry(); notes.retry(); }, focusHere: board.focus, tasks, whole: board.whole,
    tickOff: notes.canTick ? notes.tick : null,
    asked: asked ? { day: asked.day } : null, showAll: () => { setAsked(null); clear(); setChosen(new Map()); },
    first, others, left, slipped: asked ? [] : slipped, freeable: asked ? [] : free,
    noTime: { count: untimed.length, earlier: untimed.some((t) => isEarlier(t, a.week)), board: todos === null },
    aside, ticked, tick, length, setLength, proposals, shorts: shorts as Map<string, Short>, find, clear, useNear, leaveOut: (key) => { for (const t of proposals.find((p) => p.key === key)?.of ?? []) tick(t.id, false); }, move, otherTimes,
    clash: (key) => clashes.get(key) ?? null, add, moveOn, drop, free: freeAll, note, writing, ghosts, only,
  };
}

/** The proposal a dashed block in the grid stands for. */
export const ghostKey = (id: string): string => id.slice(GHOST.length);
/** Whether a time is after the task's date, or after the first date still to come of those that share it: offered, and said. */
export const isLate = (s: Span, of: Pick<PlanTask, "due" | "dueMinute">[], now: number): boolean => {
  const all = of.flatMap((t) => deadlineOf(t) ?? []), ahead = all.filter((by) => by > now);
  return s.end > Math.min(...(ahead.length ? ahead : all));
};
/** Whether the week shown is the one today is in. */
export const isThisWeek = (week: Span, now: number): boolean => daysBetween(week.start, now) >= 0 && now < week.end;
