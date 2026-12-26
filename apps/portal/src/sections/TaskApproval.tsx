// A high-risk task that waits for a yes before an agent may run it, decided in the row that lists it: Home's "Needs you" and a
// project's "Waiting for review". First what would be approved, read now, then Approve or Send back. The decision counts only
// for the version on screen, and the reason for sending back goes to whoever asked as a comment, since the Portal keeps its own
// note in the activity log alone. Drawn only for somebody who may decide (`mayDecideTask`); the Portal checks again.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { Button, Field, useGrantReady } from "@mini/kit";
import { approvalSaid } from "@mini/briefs/handover";
import * as api from "../portal";
import { useResource } from "../kitx";
import { Reveal } from "../moves";
import { useSession } from "../session";
import { bare } from "../util";
import { askerOf, checkDecision, decideTask, readable, reasonProblem, sentBackBody, underReview, type Decided, type TaskRead, type Verdict } from "../answerHere";
import { answerAt, begin, checkAnswer, finish, sendAnswer, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import { Actions, Done, Under, answerKey, busy, holds, useFollow, useKeep, type Draw } from "./answerParts";
import { commentPorts, namesOf } from "./answerPorts";

interface Seen extends TaskRead { /** Who asked, by name, and as somebody who can be told. */ asked?: string | undefined; asker?: { id: string; name: string } | undefined }
const CHANGED = "This task changed after you opened it, so nothing was recorded. This is how it is now.";

export function TaskApproval({ taskId, asked, since = 0, canTell, keep, onDecided, children }: {
  taskId: string;
  /** Who asked, when the row knows it; a project's list does not, so it is read from this person's own inbox. */
  asked?: string;
  /** When it was asked: a decision from before belongs to an earlier request. */
  since?: number;
  /** May write on this task. Somebody who may decide but only reads here cannot leave the reason as a comment. */
  canTell: boolean;
  keep: (on: boolean) => void; onDecided: () => void; children: Draw;
}): ComponentChildren {
  const s = useSession(), org = bare(s.org.id), me = s.me.user.id, id = answerKey(s, `approve:${taskId}`);
  const a = useAnswer(id, since), { at, pressed } = useFollow(a), t = api.answersFor(s.account), ports = commentPorts(s.account, taskId);
  const fresh = (task: string) => api.withFreshPortalReads(() => t.read(task));
  const review = useResource(async (): Promise<Seen> => {
    const [name, people, read] = await Promise.all([
      asked ?? api.notifications(s.account, org).then(list => list.find(n => n.kind === "review_requested" && bare(n.taskId) === bare(taskId))?.sender, () => undefined),
      api.people(org).catch(() => null), fresh(taskId)]);
    return { ...read, asked: name, asker: askerOf(name, people, read, me) };
  }, [id, asked, since], !a.open, ["tasks"]);
  useKeep(keep, holds(a));

  const seen = review.data, task = seen?.task, key = task ? underReview(task) : "";
  // Approve waits half a second on a task that just came into view, or that now says something else.
  const ready = useGrantReady(key) && !!key;
  const first = useRef<string>();
  if (!a.open) first.current = undefined; else if (key) first.current ??= key;
  const open = () => { pressed(); setAnswer(id, { open: "read", notice: "" }); };
  const close = () => {
    pressed();
    // The decision is made; closing leaves the reason unsaid, and the row may go.
    if (answerAt(id).decided && answerAt(id).phase === "idle") finish(id, Math.max(since, task?.updatedAt ?? 0));
    else setAnswer(id, { open: "", notice: "" });
  };

  const settle = async (r: Decided, verdict: Verdict, was: Seen) => {
    if (r.kind === "done") {
      setAnswer(id, { decided: verdict, phase: "idle" });
      if (verdict === "rejected" && canTell) await tell(was);
      else finish(id, r.at);
      onDecided();
    } else if (r.kind === "changed") {
      setAnswer(id, { phase: "idle", open: "read", notice: CHANGED });
      first.current = undefined;
      await review.reload();
    } else setAnswer(id, r.kind === "refused" ? { phase: "idle", notice: `Nothing was recorded. ${r.error.message}` }
      : r.kind === "absent" ? { phase: "idle", notice: "Your decision was not recorded. You can decide again." }
        : { phase: "unclear", notice: "Mini could not confirm your decision. Check before you decide again." });
  };
  const decision = (verdict: Verdict) => ({ id: taskId, verdict, seen: task?.updatedAt ?? 0, meId: me, note: verdict === "rejected" ? answerAt(id).text : "" });
  const decide = async (verdict: Verdict) => {
    if (!seen || task?.approvalStatus !== "pending" || !Number.isSafeInteger(task.updatedAt) || answerAt(id).decided) return;
    if (verdict === "approved" ? !ready : !!reasonProblem(answerAt(id).text)) return;
    pressed();
    if (begin(id)) await settle(await decideTask({ decide: t.decide, read: fresh }, decision(verdict)), verdict, seen);
  };
  const check = async () => {
    pressed();
    if (answerAt(id).decided) return checkAnswer(id, ports, me);
    const verdict: Verdict = answerAt(id).open === "back" ? "rejected" : "approved";
    if (seen && begin(id)) await settle(await checkDecision({ read: fresh }, decision(verdict)), verdict, seen);
  };
  /** The reason, to whoever asked. The decision stands whatever becomes of it, and the words stay until they are there. */
  const tell = (to: Seen) => sendAnswer(id, ports, me, { body: sentBackBody(to.asker?.id, answerAt(id).text), known: to.comments.map(c => c.id) });

  if (a.phase === "done") return <>{children({ actions: <Actions at={at}><Done>{a.decided === "rejected" ? "Sent back" : "Approved"}</Done></Actions> })}</>;
  if (!a.open) return <>{children({ actions: <Actions at={at}><Button size="sm" label={asked ? `Review what ${asked} asks` : "Review this task"} onClick={open}>Review</Button></Actions> })}</>;

  const locked = busy(a), sentBack = a.decided === "rejected", names = namesOf(s, seen ? [...(seen.task.createdBy ? [seen.task.createdBy] : []), ...seen.comments.map(c => c.author)] : []);
  const said = seen && approvalSaid(seen.comments, "pending");
  const over = task && !a.decided && !locked && task.approvalStatus !== "pending";
  const problem = a.text ? reasonProblem(a.text) : undefined;
  const told = !canTell ? "You can only read here, so your reason stays in the activity log and nobody is told."
    : seen?.asker ? `${seen.asker.name} is told, and everyone on the board can read your reason.` : "Nobody is told, but everyone on the board can read your reason.";
  const failed = a.notice && <p class="pt-answer-notice" role="alert">{a.notice}</p>;
  const shut = <Button size="sm" kind="ghost" onClick={close}>Close</Button>;
  return <>{children({
    actions: <Actions at={at} />,
    panel: <Under label="Review this task" onClose={close}><Reveal shows={task ? "task" : "reading"}>
      {!seen || !task ? <div class="pt-answer-foot">
        <span class="muted" role="status">{review.error ? "Could not read this task. Nothing was decided." : "Reading the task…"}</span>
        {shut}{review.error && <Button size="sm" onClick={() => void review.reload()}>Try again</Button>}
      </div> : <>
        <div class="pt-answer-task">
          <b>{task.title}</b>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long notes scroll here, and the keyboard must reach them before Approve */}
          {task.notes?.trim() ? <section class="pt-answer-notes" aria-label="Notes" tabIndex={0}>{readable(task.notes, names)}</section> : <span class="muted">This task has no notes.</span>}
          {said && <span><span class="muted">What to check:</span> {readable(said.words, names)}</span>}
          <span class="muted">{[seen.asked ? `Asked by ${seen.asked}` : task.createdBy ? `Made by ${task.createdBy.name}` : "", task.assigneeLabel ? `For ${task.assigneeLabel}` : "Nobody has this task yet", task.due ? `Due ${task.due}` : ""].filter(Boolean).join(" · ")}</span>
        </div>
        {failed || (!locked && !over && !a.decided && first.current !== undefined && first.current !== key && <p class="pt-answer-notice" role="status">This task just changed. Read it again before you decide.</p>)}
        {/* What is to be decided stays where it is; only the part under it is another one. */}
        <Reveal shows={over ? "over" : a.open === "back" || sentBack ? "back" : "read"}>
        {over ? <div class="pt-answer-foot"><span class="muted" role="status">{decidedAlready(task, bare(me), names)}</span>{shut}</div>
          : a.open === "back" || sentBack ? <>
            <Field label="Why are you sending it back?" value={a.text} disabled={locked} required error={problem} onInput={text => setAnswer(id, { text })} />
            <div class="pt-answer-foot">
              <span class="muted">{sentBack ? "The task was sent back. Your reason is not on it yet." : told}</span>
              {sentBack ? shut : <Button size="sm" kind="ghost" disabled={locked} onClick={() => { pressed(); setAnswer(id, { open: "read", notice: "" }); }}>Back</Button>}
              {a.phase === "unclear" ? <Button size="sm" onClick={() => void check()}>Check again</Button>
                : <Button size="sm" kind="primary" busy={locked} disabled={locked || !!reasonProblem(a.text)} onClick={() => { if (sentBack) { pressed(); void tell(seen); } else void decide("rejected"); }}>{locked ? "Sending…" : sentBack ? "Post the reason" : "Send back"}</Button>}
            </div>
          </> : <div class="pt-answer-foot">
            <span class="muted">Approving lets an agent run this task.</span>
            {shut}
            {a.phase === "unclear" ? <Button size="sm" onClick={() => void check()}>Check again</Button> : <>
              <Button size="sm" disabled={locked} onClick={() => { pressed(); setAnswer(id, { open: "back", notice: "" }); }}>Send back</Button>
              <Button size="sm" kind="primary" busy={locked} disabled={locked || !ready} onClick={() => void decide("approved")}>{locked ? "Approving…" : "Approve"}</Button>
            </>}
          </div>}
        </Reveal>
      </>}
    </Reveal></Under>,
  })}</>;
}

/** Somebody was faster: who, where the Portal says so, and what they decided. */
function decidedAlready(task: Seen["task"], me: string, nameOf: (id: string) => string | undefined): string {
  const by = bare(task.approvedBy), who = by === me ? "You" : (by && nameOf(by)) || "Someone";
  return task.approvalStatus === "approved" ? `${who} already approved this.` : task.approvalStatus === "rejected" ? `${who} already sent this back.` : "This task no longer waits for approval.";
}
