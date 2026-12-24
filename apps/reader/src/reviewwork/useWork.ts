// See a review through (Labs: `labsReviewWork`): the tasks of the review that is open. Which comment has one is kept on this
// device, or said by a teammate's reply; how it stands is asked of Board once when the review opens, once each time the Reader
// comes back into sight, and once when a teammate's reply names a task not known yet. Never on a timer, and nothing about the
// review goes along with the question. Made for one review in one place: another of either starts from nothing.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { BOARD_APP, rec, read, useActionsHere } from "../neighbours/client";
import { inFront } from "../live/useSharedReview";
import { ACTIONS, readMade, readOpenTimes, TASKS_MAX } from "../passon/apps";
import { refusal, type Hooks } from "../passon/sending";
import { STATUS_MS } from "../passon/useMarks";
import type { Note, ReviewView } from "../review";
import { claimsKey, type Kept, type Link, meetingData, minutesFor, NOTHING, openNotes, PEOPLE, progressOf, readBoard, readKept, readPeople, type BoardSeen, type TaskAsk, taskInput, type Teammate, withLink, withMade, workKey, workOf, writeKept } from "./model";

const WANTED = [ACTIONS.addTask, ACTIONS.tasks, PEOPLE, ACTIONS.openTimes];
/** Coming back is heard more than once: one look is enough. */
const AGAIN_MS = 1000;
export const ELSEWHERE = "This review’s project is not in front any more, so nothing was added.";
const NOT_OPENED = "Schedule could not be opened. Try again.";

/** Tasks made in a workspace that was left before Board answered: kept when the person is back at that review. */
const late = new Map<string, Link[]>();

export interface Work {
  board: BoardSeen | null;
  /** A task can be made here now: Board takes one, and this person may add to the project's board. */
  canMake: boolean;
  works: ReturnType<typeof workOf>;
  settled: ReadonlySet<string>;
  progress: boolean[] | null;
  /** All of it is settled, and this is the visit to say so. */
  all: boolean;
  people: readonly Teammate[] | null;
  askPeople(): void;
  /** The task's id, or why there is none. */
  make(note: Note, ask: TaskAsk, hooks: Hooks): Promise<{ item: string } | { why: string }>;
  open(item: string): void;
  /** The comments to go over, when Schedule is here to plan it. */
  toMeet: readonly Note[] | null;
  meet(): Promise<void>;
}

export function useWork(view: ReviewView): Work {
  const [workspace] = useState(() => mini.context?.workspace ?? "");
  const key = workKey(workspace, view.review.id);
  // The rooms' scope can say where the person is a moment after the workspace does.
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => mini.collab?.onScope(() => moved(undefined)), []);
  const front = inFront(view);
  const here = useActionsHere(true, WANTED);
  const now = useRef({ view, here });
  now.current = { view, here };
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // ---- kept on this device ---------------------------------------------------------------------------------------------
  const [kept, setKept] = useState<Kept | null>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  /** Read fresh from storage first, so what another Reader pane kept stays. What cannot be saved still counts while this is open. */
  const change = useCallback((fn: (k: Kept) => Kept): Promise<void> => {
    const run = writes.current.then(async () => {
      const next = fn(readKept(await mini.kv.get(key, workspace)));
      await mini.kv.set(key, writeKept(next), workspace);
      if (live.current) setKept(next);
    });
    writes.current = run.catch(() => { if (live.current) setKept((was) => fn(was ?? NOTHING)); });
    return run;
  }, [key, workspace]);
  useEffect(() => {
    const waited = late.get(key);
    if (waited) { late.delete(key); void change((k) => waited.reduce(withLink, k)).catch(() => {}); return; }
    void mini.kv.get(key, workspace).then(readKept, () => NOTHING).then((k) => { if (live.current) setKept((was) => was ?? k); });
  }, []);

  // ---- the board ---------------------------------------------------------------------------------------------------------
  const [seen, setSeen] = useState(0);
  const looked = useRef(Date.now());
  useEffect(() => mini.on("visibility", (visible) => {
    if (!visible || Date.now() - looked.current < AGAIN_MS) return;
    looked.current = Date.now();
    setSeen((n) => n + 1);
  }), []);
  const [board, setBoard] = useState<BoardSeen | null>(null);
  /** Tasks made here, each with the look at the board it came after. */
  const made = useRef<{ after: number; task: unknown }[]>([]);
  const looks = useRef(0);
  const links = kept?.links ?? NOTHING.links;
  const claims = useMemo(() => (kept ? claimsKey(view, kept.links) : null), [view, kept]);
  const asks = here.has(ACTIONS.tasks);
  useEffect(() => {
    if (!asks || claims === null || !front) return;
    const look = ++looks.current;
    void read(ACTIONS.tasks, { limit: TASKS_MAX }, STATUS_MS).then((answer) => {
      if (!live.current || look !== looks.current || !inFront(now.current.view)) return;
      const next = readBoard(answer);
      // No answer: an old word may not be so any more. A task made while the answer was on its way is not missing from the board.
      setBoard(next && withMade(next, made.current.filter((m) => m.after >= look).map((m) => m.task)));
    });
  }, [asks, claims, seen, front]);

  const works = useMemo(() => workOf(view, links, board), [view, links, board]);
  const settled = useMemo(() => new Set([...works].filter(([, w]) => w.done).map(([id]) => id)), [works]);
  const progress = useMemo(() => progressOf(view, works, board), [view, works, board]);

  // ---- said once -----------------------------------------------------------------------------------------------------------
  const total = progress?.length ?? 0, complete = total > 0 && progress?.every(Boolean) === true;
  const [toldNow, setToldNow] = useState(0);
  useEffect(() => {
    if (!complete || !kept || kept.told === total) return;
    setToldNow(total);
    void change((k) => ({ ...k, told: total })).catch(() => {});
  }, [complete, total, kept]);

  // ---- making one ------------------------------------------------------------------------------------------------------------
  const [people, setPeople] = useState<readonly Teammate[] | null>(null);
  const askPeople = useCallback(() => {
    if (now.current.here.has(PEOPLE)) void read(PEOPLE, {}, STATUS_MS).then((r) => { if (live.current) setPeople(readPeople(r)); });
  }, []);
  const make = useCallback(async (note: Note, ask: TaskAsk, hooks: Hooks): Promise<{ item: string } | { why: string }> => {
    const { view: asked } = now.current;
    if (!live.current || !inFront(asked)) return { why: ELSEWHERE };
    let answer: unknown;
    try { answer = await mini.call<unknown>(ACTIONS.addTask, taskInput(asked.review.title, note, ask), { signal: hooks.signal, onPending: hooks.waiting }); }
    catch (e) { return { why: refusal(e, "task") }; }
    const got = readMade("task", answer, Date.now());
    if ("problem" in got) return { why: got.problem };
    const link: Link = { note: note.id, item: got.item, title: ask.title }, { task } = rec(answer);
    made.current.push({ after: looks.current, task });
    if (live.current) setBoard((was) => was && withMade(was, [task]));
    // The person may be in another workspace by now, whose storage this is not: it waits for them to come back.
    await change((k) => withLink(k, link)).catch(() => { if (mini.context?.workspace !== workspace) late.set(key, [...late.get(key) ?? [], link]); });
    return { item: got.item };
  }, [change, key, workspace]);
  const open = useCallback((item: string) => {
    if (!inFront(now.current.view)) { mini.ui.toast("That is on another project’s board."); return; }
    try { mini.ui.openView({ app: BOARD_APP, view: "main", params: { task: item } }); } catch { mini.ui.toast("Board could not be opened. Try again."); }
  }, []);

  // ---- going over it together --------------------------------------------------------------------------------------------------
  const plans = here.has(ACTIONS.openTimes);
  const toMeet = useMemo(() => { const notes = openNotes(view, works); return front && plans && notes.length > 1 ? notes : null; }, [front, plans, view, works]);
  const meeting = useRef(false);
  const meet = useCallback(async () => {
    if (meeting.current || !toMeet) return;
    meeting.current = true;
    try {
      const times = readOpenTimes(await read(ACTIONS.openTimes, { minutes: minutesFor(toMeet.length), limit: 1 }));
      if (!live.current || !inFront(view)) return;
      const r = await mini.intents.send({ intent: "create.event", data: meetingData(view, toMeet, times[0], Date.now()) });
      if (!r.ok && r.status !== "cancelled") mini.ui.toast(r.status === "pending" ? "Opening Schedule is waiting for your approval in Requests." : r.status === "none" ? "No app here can plan it." : NOT_OPENED);
    } catch { mini.ui.toast(NOT_OPENED); } finally { meeting.current = false; }
  }, [view, toMeet]);

  return { board, canMake: front && here.has(ACTIONS.addTask) && !!board && !board.readOnly, works, settled, progress, all: complete && toldNow === total, people, askPeople, make, open, toMeet, meet };
}
