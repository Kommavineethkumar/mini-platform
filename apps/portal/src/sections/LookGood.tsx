// "Ready for review" in a row of Needs you: whoever was asked for a look says "Looks good" in one press, as on Board and in the
// bell. It is a comment under what was asked; it approves nothing. What should change goes in Reply. The comments are read again
// before anything is sent, so a request that was answered, or asked anew, meanwhile is said and not answered twice.
import type { ComponentChildren } from "preact";
import { Button } from "@mini/kit";
import type { OrgNotification } from "@mini/types";
import { looksGoodBody, readyNote, saidLooksGood } from "@mini/briefs/handover";
import { answerAt, begin, checkAnswer, finish, sendAnswer, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import { toPortalError } from "../host";
import { useResource } from "../kitx";
import type { Session } from "../session";
import { bare } from "../util";
import { isWaiting } from "../whatNeedsMe";
import type { CommentPorts, TaskComment } from "../answerHere";
import type { RowProps } from "./AnswerHere";
import { Actions, Done, answerKey, holds, useFollow, useKeep, useMarkRead, type Draw } from "./answerParts";
import { commentPorts } from "./answerPorts";

type Asked = { is: "waiting"; asker: { id: string; name: string }; known: string[] } | { is: "said" | "newer" | "gone" | "other" };
/** Where a request for a look stands for `me`. `other`: not one `me` can answer with a press. */
export function lookAsked(comments: readonly TaskComment[], id: string, me: string): Asked {
  const ask = comments.find(c => c.id === id);
  if (!ask) return { is: "gone" };
  if (readyNote(ask) === undefined || !ask.author.id || ask.author.id === me) return { is: "other" };
  if (saidLooksGood(comments, ask, me)) return { is: "said" };
  if (comments.some(c => c.createdAt > ask.createdAt && readyNote(c) !== undefined)) return { is: "newer" };
  return { is: "waiting", asker: ask.author, known: comments.map(c => c.id) };
}
const WORDS: Partial<Record<Asked["is"], string>> = {
  said: "You already said that it looks good.",
  newer: "There is a newer request for a look at this task.",
  gone: "This request is no longer on the task.",
};

/** Says it once: two presses take one turn, and the comments are read first. `seen` gets them as they are now. */
async function sayGood(key: string, ports: CommentPorts, me: string, id: string, seen: (rows: TaskComment[]) => void): Promise<void> {
  if (!begin(key)) return;
  let rows: TaskComment[];
  try { rows = await ports.comments(); } catch (e) { setAnswer(key, { phase: "idle", notice: `Nothing was sent. ${toPortalError(e).message}` }); return; }
  const now = lookAsked(rows, id, me);
  seen(rows);
  // A try whose answer was lost earlier is there after all.
  if (now.is === "said" && answerAt(key).attempt) { finish(key, Date.now()); return; }
  setAnswer(key, { phase: "idle" });
  if (now.is === "waiting") await sendAnswer(key, ports, me, { body: looksGoodBody(now.asker.id), parentId: id, known: now.known });
}

export function LookGood({ it, n, s, mark, reading, keep, reply, children }: Pick<RowProps, "it" | "mark" | "reading" | "keep"> & {
  n: Extract<OrgNotification, { kind: "task" }>; s: Session;
  /** The row's Reply, quiet beside another answer. */ reply: (children: Draw, quiet: boolean) => ComponentChildren; children: Draw;
}): ComponentChildren {
  const me = bare(s.me.user.id), key = answerKey(s, `look-good:${n.taskId}:${n.commentId}`), ports = commentPorts(s.account, n.taskId);
  // A reminder that comes after the answer is a row of its own again: it says what was answered.
  const a = useAnswer(key, it.remindedAt ?? n.createdAt), r = useAnswer(answerKey(s, `reply:${n.taskId}:${n.commentId}`), n.createdAt), { at, pressed } = useFollow(a);
  const read = useResource(() => ports.comments(), [key], !isWaiting(it), ["tasks"]);
  useKeep(keep, holds(a));
  useMarkRead({ it, mark }, a, "This was sent, but Mini could not mark this item as read.");
  const now = read.data && lookAsked(read.data, n.commentId, me), said = now && WORDS[now.is];
  const told = a.phase === "done", going = a.phase !== "idle" && !told;
  // While a reply is written or on its way it is the answer, and this one steps back.
  const mine = !r.open && r.phase === "idle" && (isWaiting(it) || holds(a)), good = mine && (going || now?.is === "waiting");
  const press = () => { pressed(); void sayGood(key, ports, me, n.commentId, rows => read.set(rows)); };
  const check = () => { pressed(); void checkAnswer(key, ports, me); };
  return <>{reply(slots => {
    if (told) return children({ actions: a.fresh || !n.readAt ? <Actions at={at}><Done>{`Told ${n.sender}`}</Done></Actions> : undefined });
    if (!mine) return children(slots);
    return children({ ...slots,
      lines: <>
        {slots.lines}
        {a.notice ? <span class="pt-answer-notice" role="alert">{a.notice}</span> : good && now?.is === "waiting" ? <span class="pt-need-due">Your answer tells {now.asker.name}.</span>
          : said ? <span class="pt-need-due">{said}</span>
          : read.error && !read.data && <span class="pt-need-due">Could not read the comments. <Button size="sm" onClick={() => void read.reload()}>Try again</Button></span>}
      </>,
      actions: <>
        <Actions at={at}>
          {a.phase === "unclear" ? <Button size="sm" onClick={check}>Check again</Button>
            : good ? <Button size="sm" label={`Looks good, tell ${n.sender}${n.title ? ` about ${n.title}` : ""}`} busy={going} disabled={going} onClick={press}>{going ? "Sending…" : "Looks good"}</Button>
            : said && <Button size="sm" disabled={reading} onClick={() => { mark(n.id, "Could not mark this item as read. Try again.", it.also); }}>Mark as read</Button>}
        </Actions>
        {!going && slots.actions}
      </>,
    });
  }, good || !!said)}</>;
}
