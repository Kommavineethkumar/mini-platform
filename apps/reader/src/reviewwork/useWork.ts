// See a review through (Labs: `labsReviewWork`): how the tasks of the review that is open stand. Board is asked for its list once
// when the review opens, once each time the Reader comes back into sight, and once when a comment gets a task; never on a timer,
// never for a review with no task, and nothing about the review goes along with the question. Made for one review in one place:
// another of either starts from nothing.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { inFront } from "../live/useSharedReview";
import { read, useActionsHere } from "../neighbours/client";
import { ACTIONS, readOpenTimes, TASKS_MAX } from "../passon/apps";
import { STATUS_MS } from "../passon/useMarks";
import type { Note, ReviewView } from "../review";
import type { TasksApi } from "../tasks/ReviewTasks";
import { type Life, livesOf, type Made, meetingData, minutesFor, openNotes, progressOf, readTold, settledOf, toldKey } from "./model";

const WANTED = [ACTIONS.tasks, ACTIONS.openTimes];
/** Coming back is heard more than once: one look is enough. */
const AGAIN_MS = 1000;
const NOT_OPENED = "Schedule could not be opened. Try again.";

export interface Work {
  /** By task; null while Board has not said. */
  lives: ReadonlyMap<string, Life> | null;
  settled: ReadonlySet<string>;
  progress: boolean[] | null;
  /** All of it is settled, and this is the visit to say so. */
  all: boolean;
  /** The comments to go over, when Schedule is here to plan it. */
  toMeet: readonly Note[] | null;
  meet(): Promise<void>;
}

export function useWork(view: ReviewView, marks: TasksApi["marks"], resolved?: (comment: string) => boolean): Work {
  const here = useActionsHere(true, WANTED);
  const live = useRef(true), viewNow = useRef(view);
  viewNow.current = view;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // The rooms' scope can say where the person is a moment after the workspace does.
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => mini.collab?.onScope(() => moved(undefined)), []);
  const front = inFront(view);

  // ---- which comment has a task: the team's word (tasks/), as text, so that the same word changes nothing ------------------
  const key = JSON.stringify(view.comments.flatMap((n) => { const m = marks?.(n.id); return m?.is === "made" ? [[n.id, m.task]] : []; }));
  const made = useMemo(() => JSON.parse(key) as Made, [key]);

  // ---- how they stand --------------------------------------------------------------------------------------------------------
  const [seen, setSeen] = useState(0);
  const looked = useRef(Date.now());
  useEffect(() => mini.on("visibility", (visible) => {
    if (!visible || Date.now() - looked.current < AGAIN_MS) return;
    looked.current = Date.now();
    setSeen((n) => n + 1);
  }), []);
  const [lives, setLives] = useState<ReadonlyMap<string, Life> | null>(null);
  const asks = front && here.has(ACTIONS.tasks) && made.length > 0;
  useEffect(() => {
    if (!asks) { setLives(null); return; }
    let on = true;
    // With no answer an old word goes: it may not be so any more.
    void read(ACTIONS.tasks, { limit: TASKS_MAX }, STATUS_MS).then((r) => { if (on) setLives(inFront(viewNow.current) ? livesOf(r, made) : null); });
    return () => { on = false; };
  }, [asks, made, seen]);
  const settled = useMemo(() => settledOf(made, lives), [made, lives]);
  const progress = useMemo(() => progressOf(view, made, lives), [view, made, lives]);

  // ---- all of it: said in one visit, and not again for the same comments ---------------------------------------------------
  const total = progress?.length ?? 0, complete = total > 0 && progress?.every(Boolean) === true;
  const [told, setTold] = useState(0);
  useEffect(() => {
    if (!complete || told === total) return;
    const workspace = mini.context?.workspace ?? "", at = toldKey(workspace, viewNow.current.review.id);
    let on = true;
    void mini.kv.get(at, workspace).then(readTold, () => 0).then((was) => {
      if (!on || was === total) return;
      setTold(total);
      void mini.kv.set(at, { v: 1, told: total }, workspace).catch(() => { /* said again the next time */ });
    });
    return () => { on = false; };
  }, [complete, total]);

  // ---- going over the rest together -------------------------------------------------------------------------------------------
  const plans = front && here.has(ACTIONS.openTimes);
  // A comment that somebody resolved needs no going over either.
  const over = view.comments.filter((n) => resolved?.(n.id)).map((n) => n.id).join(" ");
  const toMeet = useMemo(() => { const notes = openNotes(view, new Set([...settled, ...over.split(" ")])); return plans && notes.length > 1 ? notes : null; }, [plans, view, settled, over]);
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

  return { lives, settled, progress, all: complete && told === total, toMeet, meet };
}
