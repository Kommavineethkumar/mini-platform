// "Fit my tasks" (Labs, `labsFitTasks`): what the panel, the line above the grid and the grid's dashed blocks share. The rules of
// where a block goes are in fitTasks.ts, what became of one in taskBlocks.ts, the writes and their undo in fitWrites.ts.
//
// A proposal is only ever on this screen. "Add" writes them all as Only me events, in the room the River's planned blocks go to:
// nobody is told, no event that is there is touched, and the Board is only read.
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { GAP, LENGTHS_KEY, deadlineOf, fitRange, fitTasks, lengthOf, nextOpen, overWhat, parseLengths, readFitAsk, withLength, type AskedFit, type AskedTask, type FitTask, type Short, type Slot } from "./fitTasks";
import { openTimesOf } from "./findTime";
import { undoOf, write, type BlockRoom, type Change, type Written } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { MINUTE, dayKey, daysBetween, expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { blocksOf, fitBlock, freeable, setAside, slippedBlocks, sortTasks, whenSaid, withoutTime, type BoardTask, type TaskBlock } from "./taskBlocks";
import { useBoardTasks, type BoardState } from "./useBoardTasks";

/** A proposed block. `byHand`: the person chose this time, so finding others leaves it where it is. */
export interface Proposal extends Slot { key: string; title: string; byHand?: true }
/** How many other times one proposal offers. */
const OTHER_TIMES = 6;
/** The ids of the dashed blocks in the grid. */
const GHOST = "fit:";
export const isGhost = (id: string): boolean => id.startsWith(GHOST);

const propose = (slots: Slot[], titles: Map<string, string>, byHand = false): Proposal[] =>
  slots.map((s) => ({ ...s, key: `${s.taskId}#${s.part}`, title: titles.get(s.taskId) ?? "", ...(byHand ? { byHand: true as const } : {}) }));
const blocksWord = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;

export interface FitArgs {
  on: boolean;
  /** Which schedule is open; null while it is opening. */
  place: string | null;
  /** Both rooms have been read, and there is one a block can be written to that stays on this device. */
  ready: boolean;
  canWrite: boolean;
  stored: Stored[];
  allMine: boolean;
  me: Person;
  now: number;
  hour12: boolean;
  /** The week shown, whether as Week or as one day of it, and the days that are drawn. */
  week: Span;
  drawn: Span;
  roomNow: () => BlockRoom | null;
  /** Goes to a day in the grid. `ask`: another app asked, so the day itself is shown. */
  onShowDay: (day: number, ask?: true) => void;
  /** Said above the grid when an ask cannot be carried out here. */
  onCannot: (why: string) => void;
}

export interface Receipt { said: string; undo: Written[]; room: BlockRoom }

export interface Fit {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Opens the panel at one proposal: its dashed block was pressed. A new object each time, so a second press counts. */
  reveal: (key: string) => void;
  revealed: { key: string } | null;
  board: BoardState;
  retry: () => void;
  focusHere: boolean;
  tasks: BoardTask[];
  /** Asked for by another app: only its tasks are listed, on its day. */
  asked: { day: number | null } | null;
  showAll: () => void;
  first: BoardTask[];
  others: BoardTask[];
  slipped: TaskBlock[];
  freeable: TaskBlock[];
  /** Tasks due in the week shown with no time ahead. */
  noTime: number;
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
  leaveOut: (taskId: string) => void;
  /** Moves one to start at an instant, keeping its length. */
  move: (key: string, start: number) => void;
  otherTimes: (key: string) => Span[];
  /** The event a proposal lies over: only its title, or that it is there at all. */
  clash: (key: string) => string | null;
  add: () => void;
  moveOn: (blocks: TaskBlock[]) => void;
  drop: (blocks: TaskBlock[]) => void;
  free: () => void;
  receipt: Receipt | null;
  undo: () => void;
  dismiss: () => void;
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
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const busyNow = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // Another schedule, or the switch off: nothing of the last one stays.
  const reset = () => { setOpen(false); setAsked(null); setChosen(new Map()); setProposals([]); setShorts(new Map()); setReceipt(null); setNote(null); };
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

  const blocks = useMemo(() => (place === null ? [] : blocksOf(stored, a.allMine)), [stored, a.allMine, place]);
  const slipped = useMemo(() => slippedBlocks(blocks, board.tasks, now), [blocks, board.tasks, now]);
  const free = useMemo(() => freeable(blocks, board.tasks, now), [blocks, board.tasks, now]);
  const known = useMemo(() => new Map(board.tasks.map((t) => [t.id, t])), [board.tasks]);
  const only = asked?.day ?? null;

  const { first, others } = useMemo(() => {
    if (!asked) {
      // A task whose block slipped is at the top of the panel, with what can be done about it: once is enough.
      const above = new Set(slipped.map((b) => b.taskId));
      return sortTasks(board.tasks.filter((t) => !above.has(t.id)), a.week, now);
    }
    // What the other app said stands in for a task the Board did not answer about; what the Board says of a task it knows wins.
    const said = (t: AskedTask): BoardTask => known.get(t.id) ?? { id: t.id, title: t.title, column: "", done: false, mine: true };
    return { first: asked.tasks.map(said).filter((t) => !t.done), others: [] };
  }, [asked, board.tasks, known, slipped, a.week.start, a.week.end, now]);
  const listed = useMemo(() => new Map([...first, ...others].map((t) => [t.id, t])), [first, others]);
  const titles = useMemo(() => new Map([...listed].map(([id, t]) => [id, t.title])), [listed]);

  const aside = (taskId: string): Span[] => setAside(blocks, taskId, now).map((b) => b.value);
  const byDefault = (t: BoardTask): boolean => {
    const spans = aside(t.id);
    return only !== null ? !spans.some((s) => dayKey(s.start) === dayKey(only)) : spans.length === 0;
  };
  const ticked = (taskId: string): boolean => chosen.get(taskId) ?? first.some((t) => t.id === taskId && byDefault(t));
  const length = (taskId: string): number => lengths[taskId] ?? lengthOf(asked?.tasks.find((t) => t.id === taskId)?.minutes);

  /** What takes the person's time in the days a block could go to, as it is now. */
  const taken = (): Occurrence[] => expandEvents(stored, fitRange(Date.now(), Math.max(a.week.start, only ?? 0)))
    .filter((o) => a.allMine || takesTimeOf(o, me, me));
  /** Finds times for these tasks, around `kept`, which stay where they are. */
  const place4 = (list: BoardTask[], kept: Proposal[], minutes: (id: string) => number = length): { proposals: Proposal[]; shorts: Map<string, Short> } => {
    const at = Date.now();
    const asks = list.map((t): FitTask => ({ id: t.id, minutes: minutes(t.id), due: t.due, dueMinute: t.dueMinute }));
    const there = [...blocks.map((b): Span => b.value), ...kept];
    const f = fitTasks({ tasks: asks, busy: taken().map((o) => o.value), blocks: there, now: at, from: a.week.start, ...(only !== null && only >= startOfDay(at) ? { only } : {}) });
    return { proposals: [...kept, ...propose(f.placed, titles)].sort((x, y) => x.start - y.start), shorts: new Map(f.short.map((s) => [s.taskId, s])) };
  };
  const found = proposals.length > 0 || shorts.size > 0;

  const find = () => {
    if (!a.ready) return;
    setReceipt(null);
    const list = [...listed.values()].filter((t) => ticked(t.id));
    // Keep the choice as it was made, so that what is found does not change what is ticked.
    setChosen(new Map([...chosen, ...list.map((t) => [t.id, true] as const)]));
    const next = place4(list, []);
    setProposals(next.proposals);
    setShorts(next.shorts);
    const placedTasks = new Set(next.proposals.map((p) => p.taskId)).size;
    setNote([placedTasks > 0 ? `Found time for ${placedTasks} ${placedTasks === 1 ? "task" : "tasks"}.` : "", next.shorts.size > 0 ? `${next.shorts.size} ${next.shorts.size === 1 ? "does" : "do"} not fit.` : ""].filter(Boolean).join(" ") || null);
    show(next.proposals);
  };
  /** Goes to where the first of them is, unless one is in sight already. */
  const show = (spans: Span[]) => {
    const to = spans[0];
    if (to && !spans.some((s) => s.start >= a.drawn.start && s.start < a.drawn.end)) a.onShowDay(startOfDay(to.start));
  };
  const clear = () => { setProposals([]); setShorts(new Map()); setNote(null); };

  const without = (taskId: string) => {
    setProposals((was) => was.filter((p) => p.taskId !== taskId));
    setShorts((was) => { const next = new Map(was); next.delete(taskId); return next; });
  };
  /** Once times are found, a task that is ticked, or gets another length, finds its own around the rest. */
  const again = (t: BoardTask, minutes?: number) => {
    const kept = proposals.filter((p) => p.taskId !== t.id);
    const next = place4([t], kept, minutes === undefined ? length : () => minutes);
    setProposals(next.proposals);
    setShorts((was) => { const m = new Map(was); m.delete(t.id); for (const [k, v] of next.shorts) m.set(k, v); return m; });
  };
  const tick = (taskId: string, value: boolean) => {
    setNote(null);
    setChosen((was) => new Map(was).set(taskId, value));
    const t = listed.get(taskId);
    if (!value) without(taskId);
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
    without(taskId);
    setProposals((was) => [...was, ...propose(s.near, titles, true)].sort((x, y) => x.start - y.start));
    show(s.near);
  };
  const otherTimes = (key: string): Span[] => {
    const p = proposals.find((x) => x.key === key);
    if (!p) return [];
    const at = Date.now();
    const round = (s: Span): Span => ({ start: s.start - GAP * MINUTE, end: s.end + GAP * MINUTE });
    // Its own time now counts as taken, so what is offered is another one.
    const busy = [...taken().map((o) => o.value), ...blocks.map((b) => round(b.value)), ...proposals.map((x) => (x.key === key ? x : round(x)))];
    return openTimesOf({ busy, length: p.end - p.start, fromDay: Math.max(startOfDay(at), only ?? 0), now: at, most: OTHER_TIMES });
  };
  const clashes = useMemo(() => {
    if (proposals.length === 0) return new Map<string, string>();
    const events = taken().map((o) => ({ ...o.value, title: o.value.title }));
    return new Map(proposals.flatMap((p) => {
      const over = overWhat(p, events) ?? overWhat(p, proposals.filter((x) => x !== p));
      return over ? [[p.key, over.title] as const] : [];
    }));
  }, [proposals, stored, a.week.start]);

  /** One write at a time. What came of it is said, and one press takes all of it back. */
  const run = async (changes: Change[], said: (n: number) => string, after?: (done: Written[]) => void) => {
    const room = a.roomNow();
    if (busyNow.current || changes.length === 0) return;
    if (!room) { setNote("Your Only me events are not available right now, so nothing was changed."); return; }
    busyNow.current = true;
    setWriting(true); setNote(null); setReceipt(null);
    const at = place;
    const { written, error } = await write(room, changes);
    busyNow.current = false;
    if (!alive.current) return;
    setWriting(false);
    if (placeNow.current !== at) return;
    after?.(written);
    if (written.length > 0) setReceipt({ said: said(written.length), undo: written, room });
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
      const value = fitBlock({ taskId: p.taskId, title: p.title, me, at: p });
      if (!value) return [];
      const id = crypto.randomUUID();
      ids.set(id, p.key);
      return [{ id, before: null, after: value, ifSeq: 0 }];
    });
    void run(changes, (n) => `Added ${blocksWord(n)}, only on this device.`, (done) => {
      const gone = new Set(done.map((w) => ids.get(w.id)));
      setProposals((was) => was.filter((p) => !gone.has(p.key)));
      // Their boxes go back to what the time set aside says of them.
      setChosen((was) => { const m = new Map(was); for (const w of done) if (w.after?.taskId) m.delete(w.after.taskId); return m; });
    });
  };
  const moveOn = (list: TaskBlock[]) => {
    const at = Date.now();
    const kept = proposals.map((p): Span => p);
    const to = nextOpen({ lengths: list.map((b) => b.value.end - b.value.start), busy: taken().map((o) => o.value), blocks: [...blocks.filter((b) => !list.includes(b)).map((b) => b.value), ...kept], now: at });
    const changes = list.flatMap((b, i): Change[] => { const s = to[i]; return s ? changeOf(b, { ...b.value, start: s.start, end: s.end }) : []; });
    if (changes.length === 0) { setNote("No open time was found in the coming weeks."); return; }
    void run(changes, (n) => {
      const one = n === 1 ? changes[0]?.after : null;
      return one ? `Moved “${one.title}” to ${whenSaid(one, at, hour12)}.` : `Moved ${blocksWord(n)} to the next open times.`;
    }, (done) => show(done.flatMap((w) => (w.after ? [w.after] : []))));
  };
  const drop = (list: TaskBlock[]) => void run(list.flatMap((b) => changeOf(b, null)), (n) => (n === 1 ? `Dropped the block for “${list[0]?.value.title ?? ""}”.` : `Dropped ${blocksWord(n)}.`));
  const freeAll = () => void run(free.flatMap((b) => changeOf(b, null)), (n) => `Freed up ${blocksWord(n)}.`);

  const undo = async () => {
    if (!receipt || busyNow.current) return;
    const { undo: written, room } = receipt;
    if (a.roomNow() !== room) { setReceipt(null); return; }
    const { changes, left } = undoOf(room, written);
    busyNow.current = true;
    setWriting(true); setNote(null);
    const at = place;
    const { written: back, error } = await write(room, changes);
    busyNow.current = false;
    if (!alive.current) return;
    setWriting(false);
    if (placeNow.current !== at) return;
    setReceipt(null);
    const stay = left + changes.length - back.length;
    setNote([back.length > 0 ? `Undone for ${blocksWord(back.length)}.` : "", stay > 0 ? `${blocksWord(stay)} changed since, so ${stay === 1 ? "it was" : "they were"} left as ${stay === 1 ? "it is" : "they are"}.` : "", error instanceof Error && stay === 0 ? error.message : ""].filter(Boolean).join(" "));
  };

  // An ask from another app, once everything it needs has been read.
  const settled = board.state !== "loading";
  useEffect(() => {
    if (!ask || a.place === null) return;
    if (!on) {
      setAsk(null);
      a.onCannot("Fit my tasks is off, so these tasks were not placed. Turn it on in Settings › Labs, then try again.");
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
    a.onShowDay(fit.day ?? startOfDay(Date.now()), true);
    setFindSoon(true);
    setAsk(null);
  }, [ask, on, a.place, a.ready, a.canWrite, settled]);
  // "Find times" of an ask runs on the render that knows its tasks.
  const [findSoon, setFindSoon] = useState(false);
  useEffect(() => { if (findSoon && asked) { setFindSoon(false); find(); } }, [findSoon, asked]);

  // A task finished on the Board while its time was only proposed needs none any more.
  useEffect(() => {
    const over = proposals.filter((p) => known.get(p.taskId)?.done);
    if (over.length) setProposals((was) => was.filter((p) => !over.includes(p)));
  }, [known, proposals]);

  const ghosts = useMemo(() => proposals.flatMap((p): Occurrence[] => {
    const value = fitBlock({ taskId: p.taskId, title: p.title, me, at: p });
    return value ? [{ id: `${GHOST}${p.key}`, eventId: `${GHOST}${p.key}`, value, day: dayKey(p.start), repeating: false, private: true, readOnly: false }] : [];
  }), [proposals, me.id, me.name]);

  return {
    open, setOpen: (next) => { setOpen(next); setRevealed(null); if (!next) setNote(null); }, reveal: (k) => { setOpen(true); setRevealed({ key: k }); }, revealed, board: board.state, retry: board.retry, focusHere: board.focus, tasks: board.tasks,
    asked: asked ? { day: asked.day } : null, showAll: () => { setAsked(null); clear(); setChosen(new Map()); },
    first, others, slipped: asked ? [] : slipped, freeable: asked ? [] : free,
    noTime: a.week.end > now ? withoutTime(board.tasks, blocks, a.week, now).length : 0,
    aside, ticked, tick, length, setLength, proposals, shorts: shorts as Map<string, Short>, find, clear, useNear, leaveOut: (id) => tick(id, false), move, otherTimes,
    clash: (key) => clashes.get(key) ?? null, add, moveOn, drop, free: freeAll, receipt, undo: () => void undo(), dismiss: () => { setReceipt(null); setNote(null); }, note, writing, ghosts, only,
  };
}

/** The proposal a dashed block in the grid stands for. */
export const ghostKey = (id: string): string => id.slice(GHOST.length);
/** Whether a time is after the task's date: offered, and said. */
export const isLate = (s: Span, t: Pick<BoardTask, "due" | "dueMinute"> | undefined): boolean => { const by = t ? deadlineOf(t) : null; return by !== null && s.end > by; };
/** Whether the week shown is the one today is in. */
export const isThisWeek = (week: Span, now: number): boolean => daysBetween(week.start, now) >= 0 && now < week.end;
