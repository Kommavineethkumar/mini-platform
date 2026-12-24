// "That time is free again" (spent.ts) on this screen: what the line above Week and Day, the window of a block and its card share.
// The Board is asked only while time for one of its tasks is still to come in the days shown, or the window of such a block is open,
// and not a second time while "Fit my tasks" reads the same. A block goes on a press alone, with an Undo (fitWrites.ts, undo.ts).
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { boardTaskOf, thingsOf } from "./about";
import { write, type BlockRoom, type Written } from "./fitWrites";
import { LEFT, readKnown, withKnown, type Known } from "./landedOn";
import type { Occurrence, ScheduleEvent, Span, Stored } from "./model";
import { LEFT_KEY, canFree, freedSaid, leftKey, spentIn, whyOf, type Spent, type Why } from "./spent";
import { blocksOf, type PlanTask, type TaskBlock } from "./taskBlocks";
import { useBoardTasks, type BoardState } from "./useBoardTasks";

export interface SpentArgs {
  /** Which schedule is open; null while it is opening. */
  place: string | null;
  stored: Stored[];
  allMine: boolean;
  now: number;
  drawn: Span;
  /** The event whose window is open. */
  open: ScheduleEvent | undefined;
  /** The Board as "Fit my tasks" already reads it; null while that is off. */
  board: { board: BoardState; tasks: PlanTask[]; whole: boolean } | null;
  /** The room that holds this person's own blocks. */
  roomNow: () => BlockRoom | null;
  onCannot: (why: string) => void;
  onFreed: (written: Written[], said: string) => void;
}
export interface SpentUse {
  /** What the line speaks of: without the ones that were left. */
  line: Spent[];
  /** Why a block is not needed; null when it is, or nobody said. */
  why: (e: ScheduleEvent) => Why | null;
  /** The Board's answer, for whoever else needs a task of it; null while it is not asked here. */
  board: { board: BoardState; tasks: PlanTask[] } | null;
  freeing: boolean;
  /** Takes these away; answers whether they all went. */
  free: (blocks: Pick<TaskBlock, "id">[]) => Promise<boolean>;
  leave: (spent: Spent[]) => void;
}

const kept = async (): Promise<Known> => readKnown((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LEFT_KEY }))?.value);
const CHANGED = "That time changed just now, so it was left as it is.";

export function useSpent(a: SpentArgs): SpentUse {
  const { place, stored, now } = a;
  const minute = Math.floor(now / 60_000);
  const blocks = useMemo(() => (place === null ? [] : blocksOf(stored, a.allMine, now)), [stored, a.allMine, place, minute]);
  const forBoard = (b: TaskBlock) => boardTaskOf(b.value) !== null && canFree(b, now) && b.value.start >= a.drawn.start && b.value.start < a.drawn.end;
  const asks = place !== null && a.board === null && (blocks.some(forBoard) || (!!a.open && boardTaskOf(a.open) !== null));
  const own = useBoardTasks(asks ? place : null);
  const said = a.board ?? { board: own.state, tasks: own.tasks, whole: own.whole };
  const read = place !== null && said.board === "ok";
  const here = { team: isTeamWorkspace(mini.context), project: mini.context?.project };

  // What was left stays left: here, in another window, and the next time.
  const [left, setLeft] = useState<{ place: string; is: Known } | null>(null);
  const placeNow = useRef(place);
  placeNow.current = place;
  const found = useMemo(() => (read ? spentIn(blocks, said, here, now, a.drawn) : []), [read, blocks, said.tasks, said.whole, here.team, here.project, minute, a.drawn.start, a.drawn.end]);
  const some = found.length > 0;
  useEffect(() => {
    if (place === null || !some) return;
    let live = true;
    void kept().catch((): Known => ({})).then((is) => { if (live) setLeft((was) => ({ place, is: withKnown(was?.place === place ? was.is : {}, is) })); });
    return () => { live = false; };
  }, [place, some]);
  const leave = (spent: Spent[]) => {
    if (place === null) return;
    const more = Object.fromEntries(spent.map((s) => [leftKey(s.block), LEFT]));
    setLeft((was) => ({ place, is: withKnown(was?.place === place ? was.is : {}, more) }));
    void kept().then(async (is) => { if (placeNow.current === place) await mini.cap("storage.kv", "set", { key: LEFT_KEY, value: withKnown(is, more) }); })
      .catch(() => { /* left while Schedule is open */ });
  };

  const [freeing, setFreeing] = useState(false);
  const busy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const free = async (list: Pick<TaskBlock, "id">[]): Promise<boolean> => {
    const room = a.roomNow(), at = place;
    if (busy.current || list.length === 0) return false;
    if (!room) { a.onCannot("Your planned time cannot be changed right now, so nothing was freed."); return false; }
    // As it is now, and only while all of it is still to come.
    const changes = list.flatMap(({ id }) => { const e = room.get(id); return e && canFree(e, Date.now()) && thingsOf(e.value).length > 0 ? [{ id, before: e.value, after: null, ifSeq: e.seq }] : []; });
    if (changes.length === 0) { a.onCannot(CHANGED); return false; }
    busy.current = true; setFreeing(true);
    const { written, error } = await write(room, changes);
    busy.current = false;
    if (!alive.current) return false;
    setFreeing(false);
    if (placeNow.current !== at) return false;
    if (written.length > 0) a.onFreed(written, freedSaid(written.length));
    if (written.length < list.length) a.onCannot(`${written.length ? "Not all of it" : "Nothing"} was freed. ${error instanceof Error ? error.message : CHANGED}`);
    return written.length === list.length;
  };

  return {
    line: left?.place === place ? found.filter((s) => left.is[leftKey(s.block)] !== LEFT) : [],
    why: (e) => (read ? whyOf(e, thingsOf(e), said, here) : null),
    board: asks ? { board: own.state, tasks: own.tasks } : null, freeing, free, leave,
  };
}

/** What a block's card says while "Fit my tasks" is off: only that its task is done. */
export const doneOnCard = (use: SpentUse, o: Pick<Occurrence, "value">): { done: true; words: string } | null => (use.why(o.value)?.is === "done" ? { done: true, words: "Task done" } : null);
