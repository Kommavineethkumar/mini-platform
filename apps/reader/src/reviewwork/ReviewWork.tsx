// See a review through (Labs: the Reader's `labsReviewWork`; docs/design/review-tasks.md, "Seen through"). The line under a comment
// that became a task says how that task stands, its marker on the page gets a tick when it is done, and the panel's head says how
// much of the review is settled, one small segment a comment. What is still open can be gone over together, in an event the
// person makes in Schedule. This draws nothing by itself: the panel and the markers show what it hands them (seam.tsx).
import { useEffect, useLayoutEffect, useMemo } from "preact/hooks";
import { Icon, MenuItem } from "@mini/kit";
import type { ReviewView } from "../review";
import { MoreMenu } from "../study/MoreMenu";
import type { TasksApi } from "../tasks/ReviewTasks";
import { ALL_SETTLED, dayWords, type Life, minutesFor, settledWords } from "./model";
import type { WorkApi } from "./seam";
import { useWork } from "./useWork";
import "./reviewwork.css";

/** A review with more comments than this says how many are settled in words only: its segments would be too thin to tell apart. */
const SEGMENTS_MAX = 80;

export function ReviewWork({ view, marks, resolved, onApi }: { view: ReviewView; marks: TasksApi["marks"]; /** Somebody resolved the comment (tasks/). */ resolved?: (comment: string) => boolean; onApi(api: WorkApi | null): void }) {
  const { lives, settled, progress, all, toMeet, meet } = useWork(view, marks, resolved);
  const api = useMemo<WorkApi>(() => ({
    settled,
    head: progress && <Progress each={progress} all={all} />,
    more: toMeet && <MoreMenu label="More for this review">{(close) => (
      <MenuItem icon="cal" onClick={() => { close(); void meet(); }} sub={`Opens a new event of ${minutesFor(toMeet.length)} minutes in Schedule, with your ${toMeet.length} open comments in its notes. You add people and create it there.`}>Go over it together…</MenuItem>
    )}</MoreMenu>,
    life: { of: (task) => { const l = lives?.get(task); return l ? <LifeLine life={l} /> : null; }, stamp: lives ? JSON.stringify([...lives]) : "" },
  }), [settled, progress, all, toMeet, meet, lives]);
  useLayoutEffect(() => { onApi(api); }, [api, onApi]);
  useEffect(() => () => onApi(null), [onApi]);
  return null;
}

function Progress({ each, all }: { each: readonly boolean[]; all: boolean }) {
  return (
    <div class="rw-head">
      {each.length <= SEGMENTS_MAX && <span class="rw-bar" aria-hidden="true">{each.map((done, i) => <i key={i} data-done={done ? "" : undefined} />)}</span>}
      <p>{!all && settledWords(each)}<span role="status">{all && ALL_SETTLED}</span></p>
    </div>
  );
}

/** One coloured word, and who and by when beside it. */
function LifeLine({ life }: { life: Life }) {
  const day = life.due && !life.done ? dayWords(life.due, new Date()) : "";
  return (
    <span class="rw-life" data-done={life.done ? "" : undefined} title={life.title || undefined}>
      <span class="rw-state"><Icon name={life.done ? "check" : "kanban"} size={13} /><span>Task · {life.gone ? life.word : <b>{life.word}</b>}</span></span>
      {life.who && <span class="rw-fact"><Icon name="user" size={11} />{life.who}</span>}
      {day && <span class="rw-fact"><Icon name="cal" size={11} /><span class="sr-only">due </span>{day}</span>}
    </span>
  );
}
