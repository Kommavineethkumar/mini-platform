// "Plans that move with the day" (Labs, `labsPlansMove`): what the one line above the days and the grid share. What became of a
// block, and where it could go, is in planShift.ts; the writes and their one Undo are those of Fit my tasks (useBlockWrites.ts).
//
// Nothing here moves by itself. Everything is worked out again on each draw from the events as they are, so an offer is never
// older than the schedule beside it, and a block that somebody changed since is refused by the room, not written over.
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { fitRange, otherTimes } from "./fitTasks";
import type { BlockRoom, Change, Written } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { MINUTE, dayKey, expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { gatherOverlays, type OverlayClient } from "./overlays";
import {
  LATE_AFTER, LEFT_KEY, aroundOf, coveredBlocks, coveredKey, coveredMark, dayIsEnding, delaysFor, laterDay, missedToday, movesFor, ownBlocks, parseLeft, passedKey, restOfToday, runLate,
  toOffer, whereSaid, withLeft, type Covered, type Delay, type Late, type Move, type OwnBlock,
} from "./planShift";
import { blocksOf, type PlanTask } from "./taskBlocks";
import { blocksWord, useBlockWrites } from "./useBlockWrites";

/** The ids of the dashed blocks in the grid. */
const GHOST = "shift:";
export const isMoving = (id: string): boolean => id.startsWith(GHOST);

export interface PlansMoveArgs {
  on: boolean;
  place: string | null;
  /** Both rooms have been read, and there is one a block can be written to. */
  ready: boolean;
  /** Week or Day is drawn; `today` when today is in it. */
  shown: boolean;
  today: boolean;
  stored: Stored[];
  allMine: boolean;
  me: Person;
  /** This person said they are not coming, so the event takes none of their time. */
  out: (o: Occurrence) => boolean;
  /** Events of theirs in other workspaces (otherPlaces.ts): a block is not moved onto one. */
  alsoTaken: readonly Span[];
  /** When an entry was last written. */
  writtenAt: (id: string, isPrivate: boolean) => number | undefined;
  now: number;
  hour12: boolean;
  /** The Board's tasks, and the to-dos of Notes where Fit my tasks reads them. */
  tasks: PlanTask[];
  client: OverlayClient;
  roomNow: () => BlockRoom | null;
  onShowDay: (day: number) => void;
  onWritten: (written: Written[], said: string) => void;
}

export interface OfferedMove extends Move { covered: Covered; key: string }

export interface PlansMove {
  /** What there is to say, for the choice of the one line (dayLine.ts). */
  has: { draft: boolean; covered: boolean; late: boolean; missed: boolean };
  covered: OfferedMove[];
  /** The block that has started and is not being worked on. */
  late: OwnBlock | null;
  missed: Move[];
  tasks: ReadonlyMap<string, PlanTask>;
  /** "Running late" can be chosen: there are blocks left today. */
  canRunLate: boolean;
  /** Shown as dashed blocks, not written yet. `off`: those that come off the schedule instead of going to another day. */
  draft: { by: Delay; delays: Delay[]; late: Late; off: ReadonlySet<string> } | null;
  runLate: () => void;
  delay: (by: Delay) => void;
  takeOff: (id: string, off: boolean) => void;
  cancel: () => void;
  apply: () => void;
  move: (list: Move[]) => void;
  moveTo: (b: OwnBlock, at: Span) => void;
  others: (b: OwnBlock) => Span[];
  leave: (keys: string[]) => void;
  /** The person said to leave this block that did not happen: no other line brings it up again. */
  leftAlone: (b: { id: string; value: Span }) => boolean;
  writing: boolean;
  note: string | null;
  /** The dashed blocks for the grid, and the blocks they stand in for. */
  ghosts: Occurrence[];
  hidden: ReadonlySet<string>;
  ghostMove: (id: string, start: number) => void;
  ghostLeave: (id: string) => void;
  /** What a block in the grid says while an event lies on it. */
  mark: (o: Occurrence) => string | null;
}

/** Whether Focus ran in this stretch: a block that is being worked on is not late. Null until Focus answered, false when it is not here. */
function useFocused(client: OverlayClient, during: Span | null, now: number): boolean | null {
  const [read, setRead] = useState<{ key: number; spans: Span[] } | null>(null);
  const key = during?.start ?? null;
  const ask = useRef(() => {});
  const turn = useRef(0);
  ask.current = () => {
    if (key === null) return;
    const mine = ++turn.current;
    gatherOverlays(client, { board: false, focus: true, capital: false, notes: false }).then((g) => g.items, () => []).then((items) => {
      if (mine === turn.current) setRead({ key, spans: items.flatMap((i) => (i.start !== undefined && i.end !== undefined ? [{ start: i.start, end: i.end }] : [])) });
    });
  };
  // Asked when a block has started, and again every minute while it is still only waiting.
  const minute = Math.floor(now / MINUTE);
  useEffect(() => { ask.current(); }, [key, minute]);
  useEffect(() => () => { turn.current++; }, []);
  if (!during || !read || read.key !== during.start) return null;
  return read.spans.some((s) => s.start < Math.min(now, during.end) && s.end > during.start);
}

export function usePlansMove(a: PlansMoveArgs): PlansMove {
  const { now, stored, hour12 } = a;
  const place = a.on && a.ready ? a.place : null;
  const { note, setNote, writing, run, changeOf } = useBlockWrites({ place, roomNow: a.roomNow, onWritten: a.onWritten });
  const [by, setBy] = useState<Delay | null>(null);
  const [hand, setHand] = useState<ReadonlyMap<string, number>>(new Map());
  const [stay, setStay] = useState<ReadonlySet<string>>(new Set());
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [left, setLeft] = useState<readonly string[] | null>(null);
  const cancel = () => { setBy(null); setHand(new Map()); setStay(new Set()); setOff(new Set()); };
  useEffect(() => { cancel(); setNote(null); }, [place]);
  useEffect(() => {
    if (place === null) return;
    let live = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LEFT_KEY })
      .then((r) => { if (live) setLeft((was) => withLeft(parseLeft(r?.value), was ?? [])); }, () => { if (live) setLeft((was) => was ?? []); });
    return () => { live = false; };
  }, [place]);

  // The clock is read once a minute here: what is offered does not change under a press in between.
  const today = startOfDay(now);
  const blocks = useMemo(() => (place === null ? [] : ownBlocks(stored, a.allMine)), [stored, a.allMine, place]);
  const taken = useMemo(() => (blocks.length === 0 ? [] : expandEvents(stored, { start: today, end: fitRange(today, today).end })
    .filter((o) => (a.allMine || takesTimeOf(o, a.me, a.me)) && !a.out(o))), [blocks, stored, a.allMine, a.me.id, a.me.name, a.out, today]);
  const tasks = useMemo(() => new Map(a.tasks.map((t) => [t.id, t])), [a.tasks]);
  const done = useMemo(() => new Set(a.tasks.filter((t) => t.done).map((t) => t.id)), [a.tasks]);
  const onThem = useMemo(() => coveredBlocks(blocks, taken, now), [blocks, taken, now]);
  /** What is there around these blocks, in this schedule and in the others that are drawn here. */
  const spaceFor = (moving: OwnBlock[]) => { const around = aroundOf(moving, blocks, taken, now); return { ...around, busy: [...around.busy, ...a.alsoTaken] }; };
  const kept = new Set(left ?? []);
  const known = left !== null;

  const offered = known ? toOffer(onThem, { done, now, writtenAt: a.writtenAt }).filter((c) => !kept.has(coveredKey(c))) : [];
  const covered = movesFor(offered.map((c) => c.block), tasks, spaceFor(offered.map((c) => c.block)))
    .flatMap((m, i): OfferedMove[] => { const c = offered[i]; return c ? [{ ...m, covered: c, key: coveredKey(c) }] : []; });

  const all = useMemo(() => (place === null ? [] : blocksOf(stored, a.allMine, today)), [stored, a.allMine, place, today]);
  const passed = missedToday(blocks, a.tasks, all, now);
  const rest = restOfToday(blocks, passed, done, now);
  const started = rest.find((b) => b.value.start <= now - LATE_AFTER * MINUTE && b.value.end > now) ?? null;
  const focused = useFocused(a.client, started ? { start: started.value.start, end: started.value.end } : null, now);
  const late = known && started && a.today && focused === false && !kept.has(passedKey("late", started)) ? started : null;
  const missedList = known && a.today && dayIsEnding(now) ? passed.filter((b) => !kept.has(passedKey("missed", b))) : [];
  const missed = missedList.length ? laterDay(missedList, spaceFor(missedList)) : [];

  // Running late: worked out again as the clock goes on, with what the person moved by hand where they put it.
  const first = rest[0];
  const around = spaceFor(rest);
  // Worked out only once it is asked for.
  const delaysNow = () => (first ? delaysFor(rest, around) : []);
  const delays = by === null ? [] : delaysNow();
  const chosen = by === null ? null : delays.includes(by) ? by : delays[0] ?? null;
  const plan = ((): Late | null => {
    if (chosen === null || !first) return null;
    const p = runLate(rest, chosen, around);
    const put = (m: { block: OwnBlock; to: Span }) => { const at = hand.get(m.block.id); return at === undefined ? m : { ...m, to: { start: at, end: at + (m.to.end - m.to.start) } }; };
    return { moves: p.moves.filter((m) => !stay.has(m.block.id)).map(put), over: p.over.filter((m) => !stay.has(m.block.id)).map((m) => (m.to ? put({ block: m.block, to: m.to }) : m)) };
  })();
  const proposed = plan ? [...plan.moves, ...plan.over.flatMap((m) => (m.to && !off.has(m.block.id) ? [{ block: m.block, to: m.to }] : []))] : [];
  const signature = proposed.map((m) => `${m.block.id}@${m.to.start}`).join();
  const ghosts = useMemo(() => proposed.map(({ block, to }): Occurrence => ({
    id: `${GHOST}${block.id}`, eventId: block.id, value: { ...block.value, ...to }, day: dayKey(to.start), repeating: false, private: block.private, readOnly: false,
  })), [signature, blocks]);
  // One that has nowhere to go stays in sight where it is.
  const hiddenKey = plan ? [...plan.moves, ...plan.over.filter((m) => m.to || off.has(m.block.id))].map((m) => m.block.id).join() : "";
  const hidden = useMemo(() => new Set(hiddenKey ? hiddenKey.split(",") : []), [hiddenKey]);
  useEffect(() => { if (by !== null && place !== null && !first) cancel(); }, [by, place, !first]);

  const goTo = (written: Written[]) => { const at = written[0]?.after?.start; if (at !== undefined && !a.today) a.onShowDay(startOfDay(at)); };
  const changes = (list: Move[]): Change[] => list.flatMap(({ block, to }) => (to ? changeOf(block, { ...block.value, start: to.start, end: to.end }) : []));
  const move = (list: Move[]) => {
    const all = changes(list);
    if (all.length === 0) { setNote("No open time was found in the coming weeks."); return; }
    void run(all, (n) => {
      const one = n === 1 ? all[0] : undefined;
      return one?.after && one.before ? `Moved “${one.after.title}” to ${whereSaid(one.after, one.before, Date.now(), hour12)}` : `Moved ${blocksWord(n)}`;
    }, goTo);
  };
  const leave = (keys: string[]) => {
    const next = withLeft(left ?? [], keys);
    setLeft(next); setNote(null);
    mini.cap("storage.kv", "set", { key: LEFT_KEY, value: next }).catch(() => { /* left alone while Schedule is open */ });
  };
  const idOf = (ghost: string) => ghost.slice(GHOST.length);

  return {
    has: { draft: plan !== null, covered: covered.length > 0 && a.shown, late: late !== null && a.shown, missed: missed.length > 0 && a.shown },
    covered, late, missed, tasks, canRunLate: first !== undefined && a.today,
    draft: plan && chosen ? { by: chosen, delays, late: plan, off } : null,
    runLate: () => { cancel(); setNote(null); setBy(delaysNow()[0] ?? null); },
    delay: (next) => { setHand(new Map()); setStay(new Set()); setBy(next); },
    takeOff: (id, on) => setOff((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; }),
    cancel, move, leave, leftAlone: (b) => a.on && kept.has(passedKey("missed", b)), writing, note, ghosts, hidden,
    moveTo: (block, to) => move([{ block, to }]),
    apply: () => {
      if (!plan) return;
      if (proposed.some((m) => m.to.start < Date.now() - MINUTE)) { setNote("One of these times has just passed. Choose how late you are again."); return; }
      const dropped = plan.over.filter((m) => off.has(m.block.id) || !m.to);
      void run([...changes(proposed), ...dropped.flatMap((m) => (off.has(m.block.id) ? changeOf(m.block, null) : []))],
        (n) => (dropped.length > 0 ? `Changed ${blocksWord(n)} of your plan` : `Moved ${blocksWord(n)}`), cancel);
    },
    others: (b) => {
      const { busy, blocks: near } = spaceFor([b]);
      return otherTimes({ at: b.value, busy, blocks: near, from: startOfDay(b.value.start), now: Date.now() });
    },
    ghostMove: (id, start) => {
      if (start < Date.now()) { setNote("That time has already passed."); return; }
      setNote(null);
      setHand((was) => new Map(was).set(idOf(id), start));
    },
    ghostLeave: (id) => setStay((was) => new Set(was).add(idOf(id))),
    mark: (o) => { const c = o.repeating ? undefined : onThem.find((x) => x.block.id === o.eventId && x.block.private === o.private); return c ? coveredMark(c) : null; },
  };
}
