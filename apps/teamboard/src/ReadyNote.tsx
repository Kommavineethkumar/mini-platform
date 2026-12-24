// In the task sheet of a team board, on a task that waits for a review: what a teammate asked to be looked at, "Looks good" for
// the person they asked, and who has said so. It is a comment under what they asked, the same one that the inbox leaves. It
// approves nothing and the task stays in its column.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, ago } from "@mini/kit";
import { looksGoodBody, looksGoodNote, openAsk, readyNote, remindedWords, requestNote } from "@mini/briefs/handover";
import type { BoardData, Comment, Task } from "./core";
import { boardDoneColumn } from "./core";
import { NoteWords, newestNote } from "./TaskWaits";
import { AskElse, RemindRow, lateAsk, type RemindApi } from "./Remind";
import { reviewColumnOf } from "./reviewAsk";
import { tellOnce } from "./tellOnce";

/** Everybody who said that it looks good since it was asked, each once, in the order they first did. */
export function lookedBy(comments: readonly Comment[] | null, ask: Comment): Comment[] {
  const seen = new Set<string>();
  return (comments ?? []).filter((c) => c.createdAt >= ask.createdAt && looksGoodNote(c) !== undefined).sort((a, b) => a.createdAt - b.createdAt)
    .filter((c) => !seen.has(c.author.id) && !!seen.add(c.author.id));
}

interface Props { task: Task; data: BoardData; comments: readonly Comment[] | null; meId: string; api: RemindApi; /** The comments as they are now. */ onRows: (rows: Comment[], sent: boolean) => void; /** May this person comment here? */ canSay: boolean; /** It was said: read the comments again. */ onSaid: () => void }

export function ReadyNote(props: Props) {
  const { task, data, comments } = props;
  const ask = useMemo(() => newestNote(comments, readyNote), [comments]);
  if (!ask || data.board.personal || task.column !== reviewColumnOf(data.board, boardDoneColumn(data.board))) return null;
  return <Look key={ask.id} {...props} ask={ask} />;
}

function Look({ task, data, comments, meId, api, canSay, onSaid, onRows, ask }: Props & { ask: Comment }) {
  const [now, setNow] = useState<{ sending?: boolean; error?: string; /** It may have been posted: when it was first tried. */ since?: number; saidAt?: number }>({});
  const busy = useRef(false);
  const line = useRef<HTMLDivElement>(null);
  const looked = useMemo(() => lookedBy(comments, ask), [comments, ask]);
  const mine = looked.some((c) => c.author.id === meId) || now.saidAt !== undefined;
  const asked = canSay && ask.author.id !== meId && requestNote(ask.body, meId)?.asks === "review";
  // The button goes once it is said: the keyboard stays here, with the line that says so.
  useEffect(() => { if (now.saidAt !== undefined && document.activeElement === document.body) line.current?.focus({ preventScroll: true }); }, [now.saidAt]);
  const words = readyNote(ask);
  const late = lateAsk(comments, "look", task, meId);
  // For the one who was asked: the reminder is no second ask, it stands with the first.
  const reminded = asked && !mine ? remindedWords(openAsk(comments ?? [], "look")?.remindedAt, Date.now()) : "";
  if (!words && !asked && !looked.length && !late) return null;
  const say = async () => {
    if (busy.current) return;
    busy.current = true;
    const since = now.since ?? Date.now();
    setNow({ sending: true, since: now.since });
    const told = await tellOnce(api, { taskId: task.id, body: looksGoodBody(ask.author.id), meId, since, check: now.since !== undefined, parentId: ask.id });
    busy.current = false;
    setNow(told.ok ? { saidAt: Date.now() } : { error: told.error, since: told.unsure ? since : undefined });
    if (told.ok) onSaid();
  };
  const title = words ? "What to look at" : asked ? "Ready for you to look at" : "Ready for review";
  const again = now.since !== undefined && !!now.error;
  const names = looked.filter((c) => c.author.id !== meId);
  return (
    <section class="done-note ready mini-settle-sm" aria-label={title}>
      <h3 class="cap">{title}</h3>
      {words && <NoteWords words={words} people={data.people} />}
      {late ? <RemindRow task={task} data={data} meId={meId} api={api} onRows={onRows} ask={late}><AskElse task={task} data={data} meId={meId} api={api} onRows={onRows} ask={late} /></RemindRow>
        : <div class="muted done-note-by"><Icon name="eye" size={12} /> {ask.author.name} · {ago(ask.createdAt)}{reminded && ` · ${reminded}`}</div>}
      {names.map((c) => <div key={c.id} class="done-note-by look-said"><Icon name="check" size={12} /> {c.author.name} said it looks good · {ago(c.createdAt)}</div>)}
      {mine && <div ref={line} class="done-note-by look-said" role="status" tabIndex={-1}><Icon name="check" size={12} /> You said it looks good · {ago(looked.find((c) => c.author.id === meId)?.createdAt ?? now.saidAt ?? 0)}</div>}
      {asked && !mine && <Button size="sm" class="look-good" label={`${again ? "Try again, tell" : "Looks good, tell"} ${ask.author.name}`} busy={!!now.sending} onClick={() => void say()}>{again ? "Try again" : "Looks good"}</Button>}
      <ErrorNote error={now.error} />
    </section>
  );
}
