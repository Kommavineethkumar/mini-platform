// Help for a teammate who said that they are stuck, in the task sheet under what they said: "I can help" for everybody else who
// may write here, who is helping, and for the holder a way to answer each offer. When it is offered and what is sent is
// @mini/briefs/help, as on a project's Home in Portal. The offer gives nobody the task.
import { useLayoutEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Icon } from "@mini/kit";
import { helpingWords, type Stuck } from "@mini/briefs/handover";
import { useHelp } from "@mini/briefs/help";
import { explain } from "./core";
import type { Comment, Task } from "./core";
import type { Answer, BoardFacts } from "./howGoing";
import { nameIn } from "./howGoing";
import type { BoardApi } from "./portal";

/** On a card, after "Stuck, Ben, today": "Cy is helping". */
export const helpLine = (a: Answer, f: Pick<BoardFacts, "people" | "meId">): string => helpingWords((a.help ?? []).map((id) => ({ id, name: nameIn(f.people, id) })), f.meId, a.by);

export function StuckHelp({ stuck, task, meId, api, may, locked, isOpen, onRows, onReply }: {
  stuck: Stuck; task: Task; meId: string; api: BoardApi;
  /** This person may write here. */
  may: boolean;
  /** The sheet is saving, or asking about a draft. */
  locked: boolean; isOpen: () => boolean;
  onRows: (rows: Comment[], sent: boolean) => void; onReply: (commentId: string) => void;
}) {
  const mine = stuck.by.id === meId, line = useRef<HTMLDivElement>(null), pressed = useRef(false);
  const help = useHelp<Task>(JSON.stringify(["help", mini.context?.account, meId, task.id]), {
    stuck, meId, may: may && !locked,
    ports: {
      read: () => api.task(task.id), comments: () => api.comments(task.id), reason: explain,
      comment: async (body, parentId) => { const c = await api.addComment(task.id, body, undefined, parentId); if (c?.id && isOpen()) onRows([c], true); return c; },
    },
    seen: (r) => { if (isOpen()) onRows(r.comments as Comment[], false); },
    over: (words) => mini.ui.toast(words),
  });
  // The button goes with its press: the keyboard stays with the line that says who is helping, from the moment it is drawn.
  useLayoutEffect(() => { if (pressed.current && !help.act && document.activeElement === document.body) { pressed.current = false; line.current?.focus({ preventScroll: true }); } }, [help.act]);
  const open = mine ? stuck.helpers.filter((h) => !h.answered) : [];
  return (
    <div ref={line} class="hg-help" tabIndex={-1}>
      {mine ? open.map((h) => <p key={h.id} class="hg-line"><Icon name="user" size={12} /><span>{h.name} can help</span>{may && <Button size="sm" disabled={locked} label={`Reply to ${h.name}`} onClick={() => onReply(h.comment)}>Reply</Button>}</p>)
        : help.words && <p class="hg-line" role="status"><Icon name="user" size={12} /><span>{help.words}</span></p>}
      {mine && open.length < stuck.helpers.length && <p class="hg-line"><Icon name="user" size={12} /><span>{helpingWords(stuck.helpers.filter((h) => h.answered), "", stuck.by.id)}</span></p>}
      {help.act && <div class="hg-line"><Button size="sm" class="hg-offer" disabled={help.sending || locked} busy={help.sending} onClick={() => { pressed.current = true; help.act?.press(); }}>{help.act.label}</Button><span>{stuck.by.name} will be told</span></div>}
      <ErrorNote error={help.notice || null} />
    </div>
  );
}
