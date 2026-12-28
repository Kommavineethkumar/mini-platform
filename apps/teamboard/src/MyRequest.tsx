// One thing this person asked for with a request form, under "Your requests" here and in "Ask another team": where it stands, who has
// it, what was made for it, and once it is done "Is this what you needed?" (LookOver.tsx).
import { Badge, ListRow } from "@mini/kit";
import type { BoardData, Comment, Task } from "./core";
import { boardDoneColumn } from "./core";
import { dueWords } from "./howGoing";
import { AskerLook } from "./LookOver";
import { WorkIcon } from "./WorkLinks";
import type { WorkLink } from "./linkedWork";
import type { BoardApi } from "./portal";
import { faceOf, type AppNames } from "./privateWork";
import { holderOf, holderWords } from "./whoWaits";

/** What is shown of the things linked to it: the newest. */
const RESULTS = 3;
/** Work that was done longer ago than this asks nothing in the list; the task itself still does. */
const ASK_MS = 30 * 86_400_000;
/** Whether what was written on the task is needed for its row. */
export const saysMore = (t: Task, now: number): boolean => now - t.updatedAt < ASK_MS;

/** "Ben has it · due Friday 8 January". Of days only the task's own due date, which everyone on its board sees. */
export function standsWords(task: Task, data: Pick<BoardData, "board" | "people">, meId: string): string {
  if (task.column === boardDoneColumn(data.board)) return "";
  return [holderWords(holderOf(task, data.people, meId)), task.due && `due ${dueWords(task.due)}`].filter(Boolean).join(" · ");
}

export function MyRequest({ task, data, sub, meId, api, comments, links, names, onOpen, onOpenWork, onRead, onSaid }: {
  task: Task; data: BoardData; /** The form, the team and when. */ sub: string; meId: string; api: BoardApi;
  /** Null while they are not known: then nothing is asked. */
  comments: Comment[] | null;
  links: readonly WorkLink[]; names: AppNames;
  onOpen: () => void;
  /** Opens what was linked. Left out where it cannot be opened from here: then only its name is shown. */
  onOpenWork?: ((link: WorkLink) => void) | undefined;
  onRead: (t: Task) => void; onSaid: (c: Comment) => void;
}) {
  const done = task.column === boardDoneColumn(data.board), stands = standsWords(task, data, meId), shown = links.slice(-RESULTS), more = links.length - shown.length;
  return (
    <li class="rf-req">
      <ListRow icon={done ? "check" : "kanban"} wrap title={task.title} sub={<>{sub}{stands && <><br />{stands}</>}</>}
        trail={<Badge kind={done ? "ok" : "neutral"}>{data.board.columns.find((c) => c.id === task.column)?.name ?? "On the board"}</Badge>} onClick={onOpen} />
      {shown.length > 0 && <ul class="rf-made" aria-label={`Made for “${task.title}”`}>
        {shown.map((l) => { const face = faceOf(l, names), what = <><WorkIcon face={face} /><span class="ell">{l.title}</span></>; return (
          <li key={l.key} class={onOpenWork && "rf-made-b"}>{onOpenWork ? <button type="button" class="btn sm ghost" title={`Open in ${face.name}`} onClick={() => onOpenWork(l)}>{what}</button> : <span class="rf-made-t" title={`${l.title}, in ${face.name}`}>{what}</span>}</li>
        ); })}
        {more > 0 && <li class="muted rf-note">{more} more on the task</li>}
      </ul>}
      <div class="rf-look"><AskerLook task={task} data={data} comments={comments} meId={meId} api={api} onRead={onRead} onSaid={onSaid} /></div>
    </li>
  );
}
