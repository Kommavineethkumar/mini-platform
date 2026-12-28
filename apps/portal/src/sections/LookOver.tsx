// A "Finished" note in Home's "Needs you", for whoever gave the task: "Looks good" tells the person who finished it, and "Not
// finished yet…" asks what is missing, puts the task back and tells them. What is written, and in which order, is
// @mini/briefs/look-over, as on Board. Anybody else who was told, and work that moved on, keeps the plain Reply.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { Button } from "@mini/kit";
import type { OrgNotification } from "@mini/types";
import { answerAt, checkAnswer, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import { ASKED_WORDS, askerIn, askerNotYetBody, linkedOff } from "@mini/briefs/handover";
import { dropLook, lookAt, sayLooksGood, sayNotYet, toldWords, type Look, type LookInput } from "@mini/briefs/look-over";
import * as api from "../portal";
import { useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { isWaiting, type NeedItem } from "../whatNeedsMe";
import { readable, replyProblem, type TaskRead } from "../answerHere";
import { Actions, Done, SayBox, Under, answerKey, holds, useFollow, useKeep, useMarkRead, type Draw } from "./answerParts";
import { commentPorts, namesOf } from "./answerPorts";

type Task = TaskRead["task"];
export function LookOver({ it, n, mark, keep, reply, children }: {
  it: Extract<NeedItem, { type: "notice" }>; /** The note on the task, or Board's own message to whoever asked for it (`it.fit`). */ n: Extract<OrgNotification, { kind: "task" | "message" }>;
  mark: (id: string, failure: string, also?: readonly string[]) => boolean; keep: (on: boolean) => void;
  /** The row as any other comment has it. */
  reply: (children: Draw) => ComponentChildren; children: Draw;
}): ComponentChildren {
  const s = useSession(), me = bare(s.me.user.id), { fit } = it, note = n.kind === "task" ? n.commentId : "", taskId = fit?.task ?? (n.kind === "task" ? n.taskId : ""), key = answerKey(s, `look:${taskId}:${fit?.ask ?? note}`);
  const a = useAnswer(key), { at, pressed } = useFollow(a), t = api.answersFor(s.account), asks = a.open === "missing";
  const fresh = () => api.withFreshPortalReads(() => t.read(taskId));
  const lookNow = (task: Task, comments: TaskRead["comments"], done: boolean) => { // The Board asks this person as whoever made the request; they made the task, whatever its words say by now.
    const asker = askerIn(task) ?? (fit && bare(task.createdBy?.id ?? "") === me ? me : undefined);
    return { look: lookAt(task, comments, done, { me, asker }), asker };
  };
  const columns = () => api.withFreshPortalReads(() => t.columns({ workspaceId: n.workspaceId ?? "", projectId: n.projectId }));
  const read = useResource(async () => { const [{ task, comments }, board] = await Promise.all([fresh(), columns()]); return lookNow(task, comments, task.column === board.doneColumn); },
    [key], !isWaiting(it), ["tasks"]);
  useKeep(keep, holds(a));
  useMarkRead({ it, mark }, a, "This was sent, but Mini could not mark this item as read.");
  // An older note of the same task is not answered any more: the newest one has a row of its own.
  const now = read.data?.look, mine = now?.giver.id === me && (now.note === note || (fit && now.asker)) ? now : undefined;
  // Who and what is answered stays as it was on screen, also once the task has moved on.
  const about = useRef<Look>();
  if (mine?.is === "waiting" && !a.decided && a.phase === "idle") about.current = mine;
  const seen = about.current;

  if (a.phase === "done") return <>{children({ actions: a.fresh || !n.readAt ? <Actions at={at}><Done>{toldWords(a.decided, seen?.holder.name ?? n.sender, !!seen?.asker)}</Done></Actions> : undefined })}</>;
  const going = !!a.decided || a.phase !== "idle";
  if (!isWaiting(it) && !holds(a)) return <>{children({})}</>;
  if (!seen || (!going && !asks && mine?.is !== "waiting")) {
    if (read.loading && !read.data) return <>{children({ lines: <span class="pt-need-due" role="status">Reading the task…</span> })}</>;
    const said = a.notice || (mine?.is === "good" ? (mine.asker ? "You said that this is it." : "You said that it looks good.") : mine?.is === "missing" ? "You said what is missing." : "");
    return <>{reply((slots) => children({ ...slots, lines: <>{slots.lines}{said && <span class={a.notice ? "pt-answer-notice" : "pt-need-due"} role={a.notice ? "alert" : undefined}>{said}</span>}</> }))}</>;
  }

  const { holder } = seen, input: LookInput<Task> = { meId: me, asker: read.data?.asker, seen: { holder, note: seen.note },
    ports: { ...commentPorts(s.account, taskId), read: fresh, board: columns, move: t.move },
    onRead: (task, comments, done) => read.set(lookNow(task, comments, done)) };
  const good = () => { pressed(); void sayLooksGood(key, input); };
  const missing = () => { pressed(); void sayNotYet(key, input); };
  const check = () => { pressed(); void checkAnswer(key, input.ports, me); };
  const open = () => { pressed(); setAnswer(key, { open: "missing", notice: "" }); };
  // Closing keeps what was typed. Once the task went back, closing leaves the words unsaid.
  const close = () => { pressed(); if (answerAt(key).decided) dropLook(key); else setAnswer(key, { open: "", notice: "" }); };
  const back = !!a.decided, over = !going && mine?.is !== "waiting";

  return <>{children({
    lines: <>
      {n.kind === "message" && linkedOff(seen.what) && <span class="pt-need-due">{readable(linkedOff(seen.what), namesOf(s))}</span>}
      {!asks && !back && <span class="pt-need-due">{seen.asker && n.kind === "task" ? `${ASKED_WORDS} ` : ""}{holder.name ? `Your answer tells ${holder.name}.` : "Your answer goes on the task."}</span>}
      {!asks && a.notice && <span class="pt-answer-notice" role="alert">{a.notice}</span>}
    </>,
    actions: <Actions at={at} wide>
      {asks ? null : a.phase === "unclear" ? <Button size="sm" onClick={check}>Check again</Button> : <>
        <Button size="sm" busy={a.phase === "sending"} disabled={a.phase !== "idle"} onClick={good}>{a.phase === "sending" ? "Sending…" : seen.asker ? "This is it" : "Looks good"}</Button>
        <Button size="sm" kind="ghost" disabled={a.phase !== "idle"} onClick={open}>{seen.asker ? "Not quite…" : "Not finished yet…"}</Button>
      </>}
    </Actions>,
    panel: asks && (over ? <Under label="Your answer was not sent" onClose={() => { pressed(); dropLook(key); }}>
      <p class="pt-answer-notice" role="alert">{a.notice || "This task changed since, so there is nothing to answer any more."}</p>
      {a.text.trim() && <p class="pt-answer-quote">What you wrote: “{a.text.trim()}”</p>}
      <div class="pt-answer-foot"><Button size="sm" onClick={() => { pressed(); dropLook(key); }}>Close</Button></div>
    </Under> : <SayBox id={key} a={a} title={holder.name ? `Tell ${holder.name} what is missing` : "Say what is missing"} label="What is missing?" send={back ? (holder.name ? `Tell ${holder.name} again` : "Send again") : seen.asker ? "Send it back" : "Not finished yet"}
      problem={replyProblem(askerNotYetBody(holder.id, a.text))}
      tells={!holder.name ? (back ? "The task is open again, but your words are not on it yet." : "The task is opened again. Everyone on the board can read it.")
        : back ? `The task is open again and still with ${holder.name}, but ${holder.name} was not told yet.` : `The task goes back to ${holder.name}, who is told what is missing. Everyone on the board can read it.`}
      onSend={missing} onCheck={check} onClose={close} />),
  })}</>;
}
