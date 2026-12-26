// "How is it going?" in a row of Needs you: the person who has the task answers whoever asked, in one press or a short line, as
// they can in Board's open task. The answer itself is @mini/briefs/how-answer.
import { useLayoutEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import type { OrgNotification } from "@mini/types";
import { askedOf, toldBy } from "@mini/briefs/handover";
import { HowAnswer } from "@mini/briefs/how-answer";
import { useAnswer } from "@mini/briefs/answer-store";
import { useResource } from "../kitx";
import type { Session } from "../session";
import { bare } from "../util";
import { isWaiting } from "../whatNeedsMe";
import { handed, handedWords } from "../answerHere";
import type { RowProps } from "./AnswerHere";
import { Actions, Done, Under, answerKey, holds, useFollow, useKeep, useMarkRead } from "./answerParts";
import { goingPorts } from "./answerPorts";

export function SayHow({ it, n, s, mark, reading, keep, done, children }: RowProps & { n: Extract<OrgNotification, { kind: "task" }>; s: Session }) {
  const me = bare(s.me.user.id), id = answerKey(s, `say-how:${n.taskId}`);
  const a = useAnswer(id, n.createdAt), { at } = useFollow(a), ports = goingPorts(s.account, n.taskId, true);
  const answering = holds(a) || !!a.moved, told = a.phase === "done";
  const read = useResource(() => ports.read(), [id, n.createdAt], !isWaiting(it) && !answering, ["tasks"]);
  useKeep(keep, answering);
  useMarkRead({ it, mark }, a, "Your answer was sent, but Mini could not mark this item as read.");
  // The buttons go once it is sent: the keyboard stays in the row, with the word that says so.
  useLayoutEffect(() => { if (told && a.fresh && document.activeElement === document.body) at.current?.querySelector<HTMLElement>(".pt-answer-done")?.focus({ preventScroll: true }); }, [told]);
  if (told) return <>{children({ actions: a.fresh || !n.readAt ? <Actions at={at}><Done>{`Told ${n.sender}`}</Done></Actions> : undefined })}</>;
  if (!isWaiting(it) && !answering) return <>{children({})}</>;
  if (!read.data) return <>{children({ lines: read.error && <span class="pt-need-due">Could not read this task. <Button size="sm" onClick={() => void read.reload()}>Try again</Button></span> })}</>;

  const { task, comments } = read.data, now = handed(read.data, { meId: me, sender: n.sender, givenAt: n.createdAt, done: !!done || !!task.done });
  const question = askedOf(comments, me), last = toldBy(comments, me);
  // A date that was moved and not told yet, or an answer nobody can vouch for, stays until that is settled.
  if (a.moved || a.phase === "unclear" || (now.kind === "yours" && question)) return <>{children({
    actions: <Actions at={at} />,
    panel: <Under label={`Tell ${n.sender} how it is going`}>
      <HowAnswer calm id={id} a={a} asker={question?.by ?? { id: comments.find(c => c.id === n.commentId)?.author.id ?? "", name: n.sender }} question={question?.id} due={task.due ?? null} ports={ports} meId={me} seen={r => read.set(r)} />
    </Under>,
  })}</>;
  const words = now.kind === "yours" ? (last && last.at >= n.createdAt ? `You already answered: ${last.words}` : "You already answered.") : handedWords(now);
  return <>{children({
    lines: <>{a.notice && <span class="pt-answer-notice" role="alert">{a.notice}</span>}{!n.readAt && <span class="pt-need-due">{words}</span>}</>,
    actions: !n.readAt && <Actions at={at}><Button size="sm" disabled={reading} onClick={() => { mark(n.id, "Could not mark this item as read. Try again.", it.also); }}>Mark as read</Button></Actions>,
  })}</>;
}
