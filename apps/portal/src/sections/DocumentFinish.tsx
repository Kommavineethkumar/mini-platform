// The end of a shared document's review: finishing it, what came of it, and a reminder for somebody who was asked and has not looked.
// The rules and the words are in ../docFinish.ts, the writes in ../docRoundApi.ts; DocumentReviews.tsx puts these on the page.
import { useEffect, useState } from "preact/hooks";
import { Button, LinkButton } from "@mini/kit";
import { agreedWords, lateWords, mayRemind, notesWords, onDay, outcomeText, saidWords, type Outcome } from "../docFinish";
import { agreed, leftOver, whoWords, type Reviewer } from "../docRound";
import { sendFinish, sendReminder } from "../docRoundApi";
import type { NoteTask } from "../docTasks";
import { copyText, toast } from "../kitx";
import { Under } from "./answerParts";
import { Problem, useEnter, useSend, type TurnProps } from "./DocumentRound";
import { TaskLines } from "./NoteTask";

/** "Finish this review": first what is not settled, when something is, and then one press. */
export function FinishBox({ team, detail, st, refresh, onClose }: TurnProps & { onClose: () => void }) {
  const [about] = useState(st.latest);
  const { busy, problem, send } = useSend(refresh);
  const { at, enter } = useEnter();
  useEffect(() => { enter(".btn.primary"); }, []);
  const left = leftOver(st, team.me.id), done = agreed(st), waiting = st.reviewers.filter((r) => r.asked && !r.look && r.id !== team.me.id);
  // Finished meanwhile, here or by a teammate: what came of it stands under this.
  useEffect(() => { if (st.closed && !busy) onClose(); }, [st.closed, busy]);
  return (
    <div ref={at}><Under label="Finish this review" onClose={onClose}>
      {done ? <p>Everyone who was asked says revision {st.latest} looks good, and no note is open.</p> : <>
        <p>Not everything is settled:</p>
        <ul class="pt-doc-left">{left.map((l) => <li key={l}>{l}</li>)}</ul>
      </>}
      <Problem>{problem}</Problem>
      <div class="pt-answer-foot">
        <span class="muted">{waiting.length ? `${whoWords(waiting)} will no longer be asked. ` : ""}Everyone in the project can see how it ended. Notes can still be answered.</span>
        <Button size="sm" kind="ghost" onClick={onClose}>Keep it open</Button>
        <Button size="sm" kind={done ? "primary" : undefined} busy={busy} disabled={busy} onClick={() => void send(() => sendFinish(team, detail.review.id, about, st.ask?.at ?? 0, left))}>
          {busy ? "Finishing…" : done ? "Finish this review" : "Finish anyway"}</Button>
      </div>
    </Under></div>
  );
}

/** Who was asked a few working days ago and has not looked, with a reminder once a day. */
export function LateLine({ team, detail, st, refresh, late, now }: TurnProps & { late: readonly Reviewer[]; now: number }) {
  const { busy, problem, send } = useSend(refresh), free = late.filter((r) => mayRemind(r, now)), who = whoWords(free);
  if (!late.length) return null;
  return (
    <section class="pt-doc-late" aria-label="Not looked yet">
      <div>{late.map((r) => <p key={r.id}>{lateWords(r, now)}</p>)}</div>
      {free.length > 0 && <Button size="sm" busy={busy} disabled={busy} onClick={() => void send(() => sendReminder(team, detail.review.id, st.latest, st.ask?.at ?? 0, free))}>{busy ? "Sending…" : `Remind ${who}`}</Button>}
      <Problem>{problem}</Problem>
      {free.length > 0 && <p class="muted">{who} will see your ask again, at the top of Needs you on Portal’s Home. Mini sends nothing else.</p>}
    </section>
  );
}

/** What came of a finished review. `tasks`: undefined while they are not known. */
export function OutcomeCard({ title, o, tasks, tasksFailed, openTask, onAgain }: {
  title: string; o: Outcome; tasks: readonly NoteTask[] | undefined; tasksFailed: boolean; openTask: (id: string) => void;
  /** Asks people again, for somebody who may. */ onAgain?: (() => void) | undefined;
}) {
  const now = Date.now();
  const copy = async () => {
    const ok = await copyText(outcomeText(title, o, tasks));
    toast(ok ? (tasksFailed ? "Copied, without the tasks. Mini could not read them." : "Copied") : "Could not copy. Select the text and copy it by hand.", ok ? "ok" : "error");
  };
  return (
    <section class="pt-doc-changed pt-doc-outcome" aria-label="What came of it">
      <h4>{agreedWords(o)}</h4>
      <p class="muted">{o.by} finished the review {onDay(o.at, now)}.{o.newer ? " A newer revision came after that, and nobody has said anything about it here." : ""}</p>
      {o.said.length > 0 && <ul>{o.said.map((s, i) => <li key={i}><b>{s.name}</b> {saidWords(s)}{s.at ? <span class="muted"> · {onDay(s.at, now)}</span> : null}</li>)}</ul>}
      {o.notes.all > 0 && <p>{notesWords(o)}</p>}
      {tasksFailed ? <p class="muted">Mini could not read the tasks that came of it.</p>
        : !!tasks?.length && <div><p>{tasks.length === 1 ? "One task came of it:" : `${tasks.length} tasks came of it:`}</p><TaskLines tasks={tasks} open={openTask} /></div>}
      <div class="pt-doc-acts"><Button size="sm" icon="copy" onClick={() => void copy()}>Copy as text</Button>
        {onAgain && <LinkButton onClick={onAgain}>Ask again…</LinkButton>}</div>
    </section>
  );
}
