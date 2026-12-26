// "Plans that move with the day" (Labs, `labsPlansMove`): what the one line above the days needs. What became of a block, and where
// it could go, is in planShift.ts; the writes and their one Undo are those of Fit my tasks (useBlockWrites.ts).
//
// Nothing here moves by itself. Everything is worked out again on each draw from the events as they are, so an offer is never
// older than the schedule beside it, and a block that somebody changed since is refused by the room, not written over.
// Running late in the middle of the day is "Move the rest of the day" (useRestOfDay.ts): this is only about the evening.
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import { fitRange } from "./fitTasks";
import type { BlockRoom, Change, Written } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { LEFT_KEY, aroundOf, dayIsEnding, laterDay, missedToday, otherTimes, ownBlocks, parseLeft, passedKey, whereSaid, withLeft, type Move, type OwnBlock } from "./planShift";
import { blocksOf, type PlanTask } from "./taskBlocks";
import { blocksWord, useBlockWrites } from "./useBlockWrites";
import type { WorkHours } from "./workHours";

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
  hours: WorkHours | undefined;
  now: number;
  hour12: boolean;
  /** The Board's tasks, and the to-dos of Notes where Fit my tasks reads them. */
  tasks: PlanTask[];
  roomNow: () => BlockRoom | null;
  onShowDay: (day: number) => void;
  onWritten: (written: Written[], said: string) => void;
}

export interface PlansMove {
  /** There is something to say above the days. */
  says: boolean;
  missed: Move[];
  tasks: ReadonlyMap<string, PlanTask>;
  move: (list: Move[]) => void;
  moveTo: (b: OwnBlock, at: Span) => void;
  others: (b: OwnBlock) => Span[];
  leave: (keys: string[]) => void;
  /** The person said to leave this block that did not happen: no other line brings it up again. */
  leftAlone: (b: { id: string; value: Span }) => boolean;
  writing: boolean;
  note: string | null;
}

export function usePlansMove(a: PlansMoveArgs): PlansMove {
  const { now, stored, hour12, hours } = a;
  const place = a.on && a.ready ? a.place : null;
  const { note, setNote, writing, run, changeOf } = useBlockWrites({ place, roomNow: a.roomNow, onWritten: a.onWritten });
  const [left, setLeft] = useState<readonly string[] | null>(null);
  useEffect(() => { setNote(null); }, [place]);
  useEffect(() => {
    if (place === null) return;
    let live = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LEFT_KEY })
      .then((r) => { if (live) setLeft((was) => withLeft(parseLeft(r?.value), was ?? [])); }, () => { if (live) setLeft((was) => was ?? []); });
    return () => { live = false; };
  }, [place]);

  const today = startOfDay(now);
  const blocks = useMemo(() => (place === null ? [] : ownBlocks(stored, a.allMine)), [stored, a.allMine, place]);
  const taken = useMemo(() => (blocks.length === 0 ? [] : expandEvents(stored, { start: today, end: fitRange(today, today).end })
    .filter((o) => (a.allMine || takesTimeOf(o, a.me, a.me)) && !a.out(o))), [blocks, stored, a.allMine, a.me.id, a.me.name, a.out, today]);
  const tasks = useMemo(() => new Map(a.tasks.map((t) => [t.id, t])), [a.tasks]);
  /** What is there around these blocks, in this schedule and in the others that are drawn here. */
  const spaceFor = (moving: OwnBlock[]) => { const around = aroundOf(moving, blocks, taken, now); return { ...around, busy: [...around.busy, ...a.alsoTaken], hours }; };
  const kept = new Set(left ?? []);

  const all = useMemo(() => (place === null ? [] : blocksOf(stored, a.allMine, today)), [stored, a.allMine, place, today]);
  const ending = left !== null && a.today && blocks.length > 0 && dayIsEnding(now, hours);
  const missedList = ending ? missedToday(blocks, a.tasks, all, now).filter((b) => !kept.has(passedKey("missed", b))) : [];
  const missed = missedList.length ? laterDay(missedList, spaceFor(missedList)) : [];

  const goTo = (written: Written[]) => { const at = written[0]?.after?.start; if (at !== undefined && !a.today) a.onShowDay(startOfDay(at)); };
  const move = (list: Move[]) => {
    const changes = list.flatMap(({ block, to }): Change[] => (to ? changeOf(block, { ...block.value, start: to.start, end: to.end }) : []));
    if (changes.length === 0) { setNote("No open time was found in the coming weeks."); return; }
    void run(changes, (n) => {
      const one = n === 1 ? changes[0] : undefined;
      return one?.after && one.before ? `Moved “${one.after.title}” to ${whereSaid(one.after, one.before, Date.now(), hour12)}` : `Moved ${blocksWord(n)}`;
    }, goTo);
  };
  const leave = (keys: string[]) => {
    const next = withLeft(left ?? [], keys);
    setLeft(next); setNote(null);
    mini.cap("storage.kv", "set", { key: LEFT_KEY, value: next }).catch(() => { /* left alone while Schedule is open */ });
  };

  return {
    says: missed.length > 0 && a.shown, missed, tasks, move, leave, leftAlone: (b) => a.on && kept.has(passedKey("missed", b)), writing, note,
    moveTo: (block, to) => move([{ block, to }]),
    others: (b) => {
      const { busy, blocks: near } = spaceFor([b]);
      return otherTimes({ at: b.value, busy, blocks: near, from: startOfDay(b.value.start), now: Date.now(), hours });
    },
  };
}
