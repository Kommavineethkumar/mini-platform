// See a review through (Labs: the Reader's `labsReviewWork`; docs/design/document-review.md, "See a review through"). A comment
// becomes a task on the project's own board and then says how that task stands; the panel's head says how much of the review is
// settled, one small segment a comment; and what is still open can be gone over together, in an event the person makes in
// Schedule. This draws nothing by itself: the review panel and the markers on the page show what it hands them (seam.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, LinkButton, MenuItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import { shownName } from "../live/people";
import type { Hooks } from "../passon/sending";
import type { Note, ReviewView } from "../review";
import { inFront } from "../live/useSharedReview";
import { MoreMenu } from "../study/MoreMenu";
import { offerAction } from "../toastActions";
import { ALL_SETTLED, dayWords, minutesFor, type NoteWork, replyWords, settledWords, type TaskAsk } from "./model";
import type { SayInComment, WorkApi } from "./seam";
import { TaskSlip } from "./TaskSlip";
import { useWork, type Work } from "./useWork";
import "./reviewwork.css";

/** A review with more comments than this says how many are settled in words only: its segments would be too thin to tell apart. */
const SEGMENTS_MAX = 80;

export function ReviewWork({ view, onApi }: { view: ReviewView; onApi(api: WorkApi | null): void }) {
  const work = useWork(view);
  const { board, canMake, works, settled, progress, all, people, toMeet, meet } = work;
  const [slip, setSlip] = useState<string | null>(null);
  // The comment was taken away, or the board may not be added to any more.
  const gone = slip !== null && (!canMake || !view.comments.some((n) => n.id === slip));
  useEffect(() => { if (gone) setSlip(null); }, [gone]);

  const api = useMemo<WorkApi>(() => ({
    settled,
    head: progress && <Progress each={progress} all={all} />,
    more: toMeet && <MoreMenu label="More for this review">{(close) => (
      <MenuItem icon="cal" onClick={() => { close(); void meet(); }} sub={`A new event with your ${toMeet.length} open comments as its notes, ${minutesFor(toMeet.length)} minutes. You add people and create it in Schedule.`}>Go over it together…</MenuItem>
    )}</MoreMenu>,
    note: (n, say) => <NoteTask key={`work-${n.id}`} note={n} view={view} task={works.get(n.id)} work={work} slip={slip === n.id} say={say}
      onSlip={(open) => { if (open) work.askPeople(); setSlip((was) => (open ? n.id : was === n.id ? null : was)); }} />,
  }), [view, works, settled, progress, all, board, canMake, people, toMeet, meet, slip]);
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

/** Under a comment: how its task stands, the way to make one, or the slip it opens. Nothing where neither applies. */
function NoteTask({ note, view, task, work, slip, say, onSlip }: { note: Note; view: ReviewView; task: NoteWork | undefined; work: Work; slip: boolean; say: SayInComment; onSlip(open: boolean): void }) {
  const root = useRef<HTMLDivElement>(null), was = useRef(slip);
  // The slip goes with the field that had the keyboard: what stands in its place takes it.
  useLayoutEffect(() => {
    const doc = root.current?.ownerDocument;
    if (was.current && !slip && (!doc?.activeElement || doc.activeElement === doc.body)) root.current?.querySelector("button")?.focus({ preventScroll: true });
    was.current = slip;
  }, [slip]);
  const send = async (ask: TaskAsk, tell: boolean, hooks: Hooks): Promise<string> => {
    const made = await work.make(note, ask, hooks);
    if ("why" in made) return made.why;
    onSlip(false);
    if (!inFront(view)) return "";
    const told = !tell || say.send(note.id, replyWords(ask.title));
    offerAction(told ? "Added to Board" : "Added to Board. The comment does not say so yet", "Open", () => work.open(made.item));
    return "";
  };
  if (slip && work.board && work.canMake) return (
    <div class="rw" ref={root}><TaskSlip note={note} board={work.board.name} people={work.people} me={self()} canSay={say.can(note.id)} onSend={send} onClose={() => onSlip(false)} /></div>
  );
  if (!task && !work.canMake) return null;
  return (
    <div class="rw" ref={root}>
      {task && <TaskLine task={task} onOpen={work.open} />}
      {!task?.item && work.canMake && <LinkButton size="inline" label={`Make it a task: ${shownName(note.author.name)}’s comment`} onClick={() => onSlip(true)}>Make it a task</LinkButton>}
    </div>
  );
}

const self = (): string | undefined => { try { return mini.collab?.scope()?.self?.id; } catch { return undefined; } };

/** One coloured word, and who and by when beside it. */
function TaskLine({ task, onOpen }: { task: NoteWork; onOpen(item: string): void }) {
  if (!task.item) return <p class="note-status">Task · no longer on the board</p>;
  const day = task.due && dayWords(task.due, new Date());
  const words = ["Task", task.word, task.who, day && `due ${day}`].filter(Boolean).join(", ");
  return (
    <button type="button" class="rw-line" data-done={task.done ? "" : undefined} aria-label={`${words}. Open “${task.title}” in Board`} title={`Open “${task.title}” in Board`} onClick={() => onOpen(task.item)}>
      <span class="rw-state"><Icon name={task.done ? "check" : "kanban"} size={12} />Task{task.word && <> · <b>{task.word}</b></>}</span>
      {task.who && <span class="rw-fact"><Icon name="user" size={11} />{task.who}</span>}
      {day && !task.done && <span class="rw-fact"><Icon name="cal" size={11} />{day}</span>}
    </button>
  );
}
