// The maker's side of showing an app to the team (docs/design/builder-team-apps.md): what the team gets and a question for them
// before the first time; after it what they said, a newer version for them, and the way to stop.
import { ago, Banner, Button, Dialog, Field } from "@mini/kit";
import { useState } from "preact/hooks";
import { MAX_QUESTION, type TeamAnswer, type TeamApp, type TeamComment } from "../core/teamApps";
import { TeamAnswers, TeamComments } from "./TeamComments";
import "./TeamApps.css";

export interface TeamDialogProps {
  /** The app, the workspace or project, and the version that is open here. */
  name: string;
  team: string;
  number: number;
  /** The app as the team has it. Absent: it is not shown yet. */
  shown?: TeamApp;
  /** The open version is not the one that the team has. */
  behind: boolean;
  comments: readonly TeamComment[];
  answers: readonly TeamAnswer[];
  /** False for someone who may only look: everything can be read and nothing changed. */
  canWrite: boolean;
  /** A change is being made: the version on screen is about to be another one, so nothing is shown until it is done. */
  busy: boolean;
  onShow: (question: string) => Promise<void>;
  onStop: () => Promise<void>;
  onChange: (c: TeamComment) => void;
  onDone: (c: TeamComment, done: boolean) => Promise<void>;
  onClose: () => void;
}

export function TeamDialog({ name, team, number, shown, behind, comments, answers, canWrite, busy: making, onShow, onStop, onChange, onDone, onClose }: TeamDialogProps) {
  const [question, setQuestion] = useState(shown?.question ?? "");
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (work: () => Promise<void>, then?: () => void) => {
    setBusy(true); setError(undefined);
    try { await work(); then?.(); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); }
    setBusy(false);
  };
  const ask = (
    <Field label="What do you want to know? (optional)" value={question} onInput={(v) => setQuestion(v.slice(0, MAX_QUESTION))} autoFocus={!shown}
      placeholder="For example: is the first screen clear?" onEnter={() => { if (!busy && !making && canWrite) void run(() => onShow(question)); }} />
  );
  const problem = error && <Banner tone="warn" role="alert" title={error} />;
  if (!shown) {
    return (
      <Dialog title={`Show ${name} to ${team}`} width={460} onClose={onClose} sub={`Everyone there can try version ${number} and comment on it.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || making || !canWrite} onClick={() => void run(() => onShow(question))}>Show it</Button></>}>
        <div class="bd-team-dialog">
          {problem}
          {ask}
          <p class="muted small">It isn't added to anyone's Mini, and nobody sees what you kept in it or your chat with Builder. Words and examples written into the app itself go along, so check them first.</p>
          {!canWrite && <p class="muted small">You can only look at what {team} has. Ask someone who manages it to let you add to it.</p>}
        </div>
      </Dialog>
    );
  }
  if (stopping) {
    return (
      <Dialog title={`Stop showing ${name}?`} alert width={420} onClose={() => setStopping(false)} sub={comments.length ? "The app and everything the team said about it go from here. Your own app stays as it is." : "The team can't open it any more. Your own app stays as it is."}
        footer={<><Button onClick={() => setStopping(false)}>Keep showing it</Button><Button kind="danger" disabled={busy} onClick={() => void run(onStop, onClose)}>Stop showing it</Button></>}>
        {problem}
      </Dialog>
    );
  }
  const asked = question.trim() !== shown.question;
  return (
    <Dialog title={`${name} in ${team}`} width={520} onClose={onClose}
      sub={`The team has version ${shown.number}, shown ${ago(shown.at).toLowerCase()}.${behind ? ` You are on version ${number}.` : ""}`}
      footer={(
        <>
          {canWrite && <Button kind="ghost" onClick={() => setStopping(true)}>Stop showing it</Button>}
          {canWrite && (behind || asked)
            ? <Button kind="primary" disabled={busy || making} onClick={() => void run(() => onShow(question))}>{behind ? `Show version ${number}` : "Save the question"}</Button>
            : <Button onClick={onClose}>Close</Button>}
        </>
      )}>
      <div class="bd-team-dialog">
        {problem}
        <TeamAnswers answers={answers} version={shown.version} />
        {comments.length
          ? <TeamComments comments={comments} number={shown.number} onChange={onChange} {...(canWrite ? { onDone: (c, done) => void run(() => onDone(c, done)) } : {})} />
          : <p class="muted">{answers.length ? "No comments." : "No comments yet."} The team finds the app on Builder's first screen, under {`“Shown in ${team}”`}.</p>}
        {canWrite && ask}
      </div>
    </Dialog>
  );
}
