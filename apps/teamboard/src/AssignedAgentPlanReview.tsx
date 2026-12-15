import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { planFeedback, type AssignedAgentReviewPlan, type PublishedAgentRevision, type PublishedAgentSuccessor, type RevisedPlanChoice } from "./portal";

import { RevisedPlanDecision } from "./RevisedPlanDecision";
import { AgentPlanComparison } from "./AgentPlanComparison";

export type PlanReviewScope = { account: string; workspace: string; project?: string | undefined; reviewer: string; task: string; workflow: string; revision: string };
export type ReadPlanFeedbackDraft = () => symbol | "composing" | undefined;
type Pending = { witness: string };
type Decision = "busy" | "missing" | "check_failed" | "uncertain" | "signed" | "changes_uncertain" | "changes";
const digest = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value))))]
  .map(b => b.toString(16).padStart(2,"0")).join("");

function exactText(expected: AssignedAgentReviewPlan, actual: AssignedAgentReviewPlan | null) {
  if (!actual || actual.id !== expected.id || actual.digest !== expected.digest || actual.output !== expected.output)
    throw new Error("The exact published plan changed.");
  return actual.output;
}

/** Reading a plan or a decision never approves it, sends feedback or moves the task. */
export function AssignedAgentPlanReview({ read, signoff, changes, readRevision, decideRevision, readSuccessor, decideSuccessor, scope, current, feedbackDraft }: {
  read: () => Promise<AssignedAgentReviewPlan | null>;
  signoff: (method: "GET" | "POST", plan: AssignedAgentReviewPlan) => Promise<boolean>;
  changes: (method: "GET" | "POST", plan: AssignedAgentReviewPlan, feedback?: string) => Promise<string | null>;
  readRevision: (plan: AssignedAgentReviewPlan) => Promise<PublishedAgentRevision | null>;
  decideRevision: (plan: AssignedAgentReviewPlan, revised: PublishedAgentRevision, input?: RevisedPlanChoice) => Promise<RevisedPlanChoice | null>;
  readSuccessor?: (plan: AssignedAgentReviewPlan, parent: PublishedAgentRevision) => Promise<PublishedAgentSuccessor | null>;
  decideSuccessor?: (plan: AssignedAgentReviewPlan, successor: PublishedAgentSuccessor, input?: RevisedPlanChoice) => Promise<RevisedPlanChoice | null>;
  scope: PlanReviewScope; current: () => boolean;
  feedbackDraft?: { current: ReadPlanFeedbackDraft | undefined };
}) {
  const [state,setState] = useState<"idle" | "loading" | "absent" | "error" | AssignedAgentReviewPlan>("idle");
  const [decision,setDecision] = useState<Decision>("busy");
  const [feedback,showFeedback] = useState("");
  const currentFeedback = useRef("");
  const feedbackVersion = useRef(Symbol());
  const setFeedback = (value: string) => {
    if (value !== currentFeedback.current) feedbackVersion.current = Symbol();
    currentFeedback.current = value;
    showFeedback(value);
  };
  const revisedFeedbackDraft = useRef<ReadPlanFeedbackDraft>();
  const successorFeedbackDraft = useRef<ReadPlanFeedbackDraft>();
  const [revision,setRevision] = useState<"loading" | "absent" | "error" | PublishedAgentRevision>();
  const [successor,setSuccessor] = useState<"loading" | "absent" | "error" | PublishedAgentSuccessor>();
  const [editing,showEditing] = useState<symbol>();
  const exactEdit = useRef<symbol>();
  const [composing, paintComposing] = useState(false);
  const composingNow = useRef(false);
  const setComposing = (value: boolean) => { composingNow.current = value; paintComposing(value); };
  const setEditing = (value?: symbol) => { setComposing(false); exactEdit.current = value; showEditing(value); };
  const hasUnsentOriginalFeedback = () => !!exactEdit.current && (composingNow.current || !!currentFeedback.current);
  const live = useRef(true);
  const lock = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; },[]);
  const active = () => live.current && current();
  useLayoutEffect(() => {
    if (!feedbackDraft) return;
    const read = () => {
      if (!active()) return;
      if (decision === "changes") return successorFeedbackDraft.current?.() ?? revisedFeedbackDraft.current?.();
      if (lock.current || decision !== "missing" || !hasUnsentOriginalFeedback()) return;
      return composingNow.current ? "composing" : feedbackVersion.current;
    };
    feedbackDraft.current = read;
    return () => { if (feedbackDraft.current === read) feedbackDraft.current = undefined; };
  });
  const keyFor = async (p: AssignedAgentReviewPlan) => `teamboard.plan-change:${await digest([
    scope.account,scope.workspace,scope.project ?? "",scope.reviewer,scope.task,scope.workflow,scope.revision,p.id,p.digest,
  ])}`;
  const readSaved = async (key: string) => {
    const saved = await mini.kv.get<Pending>(key,scope.workspace);
    if (saved != null && !/^[a-f0-9]{64}$/.test(saved.witness)) throw new Error("Invalid plan change check.");
    return saved ?? undefined;
  };
  const check = async (plan: AssignedAgentReviewPlan, signUncertain = false) => {
    const key = plan.supportsChangeRequests ? await keyFor(plan) : undefined;
    if (!active()) return;
    const saved = key ? await readSaved(key) : undefined;
    if (!active()) return;
    const [signed, note] = await Promise.all([signoff("GET",plan), plan.supportsChangeRequests ? changes("GET",plan) : null]);
    if (!active()) return;
    if (signed && note !== null) throw new Error("Portal returned contradictory plan decisions.");
    if (saved && key) {
      if (note === null || saved.witness !== await digest([key,note])) {
        if (active()) setDecision("changes_uncertain");
        return;
      }
      if (!active() || await mini.kv.compareExchange?.(key,saved,undefined,scope.workspace) !== true)
        throw new Error("Mini could not clear the exact saved change check.");
    }
    if (active()) {
      if (note !== null) { setFeedback(note); setDecision("changes"); }
      else setDecision(signed ? "signed" : signUncertain ? "uncertain" : "missing");
    }
  };
  const open = async () => {
    if (!active() || lock.current) return;
    lock.current = true;
    setState("loading");
    try {
      const plan = await read();
      if (!active()) return;
      setState(plan ?? "absent");
      if (plan) {
        try {
          const saved = plan.supportsChangeRequests ? await readSaved(await keyFor(plan)) : undefined;
          if (!active()) return;
          if (saved) setDecision("changes_uncertain");
          else await check(plan);
        } catch {
          if (active()) setDecision("check_failed");
        }
      }
    } catch {
      if (active()) setState("error");
    } finally { lock.current = false; }
  };
  const actOnPlan = async (action: "check" | "sign" | "changes") => {
    if (!active() || lock.current || typeof state !== "object" ||
      (action !== "check" && decision !== "missing") || decision === "signed" || decision === "changes") return;
    const plan = state;
    const oldDecision = decision;
    const note = planFeedback(currentFeedback.current);
    if (action === "sign" && exactEdit.current) return;
    if (action === "check" && decision === "missing" && hasUnsentOriginalFeedback()) return;
    if (action === "changes" && (composingNow.current || !note || !plan.supportsChangeRequests || !editing || editing !== exactEdit.current)) return;
    lock.current = true;
    setDecision("busy");
    try {
      if (action === "check") await check(plan,oldDecision === "uncertain");
      else if (action === "sign") {
        if (plan.supportsChangeRequests && await readSaved(await keyFor(plan))) {
          if (active()) setDecision("changes_uncertain");
          return;
        }
        if (!active()) return;
        const signed = await signoff("POST",plan);
        if (active()) setDecision(signed ? "signed" : "uncertain");
      } else if (note) {
        const key = await keyFor(plan);
        const saved = {witness:await digest([key,note])};
        if (!active()) return;
        if (await mini.kv.compareExchange?.(key,undefined,saved,scope.workspace) !== true)
          throw new Error("Mini could not save this private check.");
        if (!active()) {
          // Nothing was sent: remove only the unused check this review reserved.
          await mini.kv.compareExchange?.(key,saved,undefined,scope.workspace);
          return;
        }
        const confirmed = await changes("POST",plan,note);
        if (!active()) return;
        if (confirmed !== note || await mini.kv.compareExchange?.(key,saved,undefined,scope.workspace) !== true)
          throw new Error("Portal did not confirm this exact note.");
        if (active()) { setFeedback(confirmed); setDecision("changes"); }
      }
    } catch {
      if (active()) setDecision(action === "changes" || oldDecision === "changes_uncertain" ? "changes_uncertain" :
        action === "sign" || oldDecision === "uncertain" ? "uncertain" : "check_failed");
    } finally { lock.current = false; }
  };

  const openRevision = async () => {
    if (!active() || lock.current || decision !== "changes" || typeof state !== "object" || !state.supportsChangeRequests) return;
    lock.current = true;
    setRevision("loading");
    try {
      const result = await readRevision(state);
      if (active()) setRevision(result ?? "absent");
    } catch {
      if (active()) setRevision("error");
    } finally { lock.current = false; }
  };

  const openSuccessor = async () => {
    if (!active() || lock.current || typeof state !== "object" || typeof revision !== "object" || !readSuccessor) return;
    lock.current = true;
    setSuccessor("loading");
    try {
      const result = await readSuccessor(state,revision);
      if (active()) setSuccessor(result ?? "absent");
    } catch {
      if (active()) setSuccessor("error");
    } finally { lock.current = false; }
  };

  const reread = async (previous: AssignedAgentReviewPlan, v2: PublishedAgentRevision, v3?: PublishedAgentSuccessor) => {
    const root = await read();
    if (!active() || !root) throw new Error("This review is no longer current.");
    const first = exactText(previous, root);
    const parent = await readRevision(root);
    if (!active() || !parent || parent.version !== v2.version) throw new Error("This review is no longer current.");
    const second = exactText(v2, parent);
    if (!v3) return [first, second] as const;
    const child = await readSuccessor?.(root, parent);
    if (!active() || !child || child.parentId !== parent.id || child.version !== v3.version)
      throw new Error("The exact published successor is unavailable.");
    return [second, exactText(v3, child)] as const;
  };

  const checkingBlockedByDraft = decision === "missing" && hasUnsentOriginalFeedback();

  return <section aria-label="Agent text plan">
    {state === "idle" && <Button onClick={() => void open()}>Open Agent text plan</Button>}
    {state === "loading" && <p class="gate-p" role="status">Checking for an Agent text plan…</p>}
    {state === "absent" && <>
      <p class="gate-p" role="status">No Agent text plan is available for this exact task version.</p>
      <Button onClick={() => void open()}>Check again for Agent text plan</Button>
    </>}
    {state === "error" && <>
      <p class="gate-p" role="alert">Mini could not verify an Agent text plan for this task version.</p>
      <Button onClick={() => void open()}>Retry Agent text plan</Button>
    </>}
    {typeof state === "object" && <>
      <h4>Agent text plan</h4>
      <p class="gate-p">This is a proposed plan, not proof that the work was done.</p>
      <p class="gate-p" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{state.output}</p>
      {decision === "missing" && !editing && <Button onClick={() => void actOnPlan("sign")}>Sign off on text plan</Button>}
      {decision === "missing" && state.supportsChangeRequests && (editing ? <>
        <label>Feedback for the plan author <textarea value={feedback} aria-label="Plan change feedback"
          onCompositionStart={() => { if (editing === exactEdit.current) setComposing(true); }}
          onCompositionEnd={event => {
            if (!lock.current && editing === exactEdit.current) { setFeedback(event.currentTarget.value); setComposing(false); }
          }}
          onInput={event => { if (!lock.current && editing === exactEdit.current) setFeedback(event.currentTarget.value); }} /></label>
        <p class="gate-p">The author of this plan can read your feedback. This does not move the card or rerun the Agent.</p>
        <Button disabled={composing || !planFeedback(feedback)} onClick={() => void actOnPlan("changes")}>Confirm change request</Button>
        <Button onClick={() => { if (!lock.current && editing === exactEdit.current) { setEditing(); setFeedback(""); } }}>Cancel change request</Button>
      </> : <Button onClick={() => { if (!lock.current && !exactEdit.current) setEditing(Symbol()); }}>Request changes to text plan</Button>)}
      {checkingBlockedByDraft && <p class="gate-p" role="status">Finish or cancel your plan feedback before checking sign-off.</p>}
      {decision !== "signed" && decision !== "changes" && <Button disabled={decision === "busy" || checkingBlockedByDraft}
        onClick={() => void actOnPlan("check")}>{decision === "changes_uncertain" ? "Check plan change receipt" : "Check plan sign-off"}</Button>}
      {decision === "busy" && <p class="gate-p" role="status">Checking the plan sign-off…</p>}
      {decision === "missing" && <p class="gate-p" role="status">No matching plan sign-off is recorded.</p>}
      {decision === "check_failed" && <p class="gate-p" role="alert">Mini could not check the plan sign-off. Check again before signing.</p>}
      {decision === "uncertain" && <p class="gate-p" role="alert">Portal did not confirm this plan sign-off. Check the receipt or reopen the current task. Mini won’t resend it from this review.</p>}
      {decision === "signed" && <p class="gate-p" role="status">Signed off on the text plan. This does not mark the task Done.</p>}
      {decision === "changes_uncertain" && <p class="gate-p" role="status">Check whether Portal recorded your plan change request. Nothing is resent.</p>}
      {decision === "changes" && <>
        <p class="gate-p" role="status">Changes requested on this text plan. The card has not moved.</p>
        <p class="gate-p" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{feedback}</p>
        {state.supportsChangeRequests && typeof revision !== "object" &&
          <Button disabled={revision === "loading"} onClick={() => void openRevision()}>Open revised plan</Button>}
        {revision === "loading" && <p class="gate-p" role="status">Checking for a published revision…</p>}
        {revision === "absent" && <p class="gate-p" role="status">No published revision is available for this exact review.</p>}
        {revision === "error" && <p class="gate-p" role="alert">Mini could not verify the published revision.</p>}
        {typeof revision === "object" && <section aria-label="Published revised plan">
          <h4>Revised plan (version {revision.version})</h4>
          <p class="gate-p">The feedback above applies to the original plan. Opening this revision does not approve it or move the card.</p>
          <p class="gate-p" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{revision.output}</p>
          <AgentPlanComparison key={JSON.stringify([state.id, state.digest, revision.id, revision.digest])}
            from={1} to={revision.version} current={active} load={() => reread(state,revision)} />
          {revision.supportsRevisionDecision && <RevisedPlanDecision key={revision.id}
            scope={scope} original={state} plan={revision} current={active} feedbackDraft={revisedFeedbackDraft}
            decide={input => decideRevision(state,revision,input)}>
              {readSuccessor && typeof successor !== "object" &&
                <Button disabled={successor === "loading"} onClick={() => void openSuccessor()}>Open version 3</Button>}
              {successor === "loading" && <p class="gate-p" role="status">Checking for published version 3…</p>}
              {successor === "absent" && <p class="gate-p" role="status">No version 3 is published for this exact review.</p>}
              {successor === "error" && <p class="gate-p" role="alert">Mini could not verify the published version 3.</p>}
          </RevisedPlanDecision>}
          {typeof successor === "object" && <section aria-label="Published version 3 plan">
            <h4>Revised plan (version 3)</h4>
            <p class="gate-p">Earlier feedback stays with its own version. Opening version 3 does not approve it or move the card.</p>
            <p class="gate-p" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{successor.output}</p>
            <AgentPlanComparison key={JSON.stringify([revision.id, revision.digest, successor.id, successor.digest])}
              from={revision.version} to={successor.version} current={active} load={() => reread(state,revision,successor)} />
            {decideSuccessor && successor.supportsRevisionDecision && <RevisedPlanDecision key={successor.id}
              scope={scope} original={state} plan={successor} current={active} feedbackDraft={successorFeedbackDraft}
              decide={input => decideSuccessor(state,successor,input)} />}
          </section>}
        </section>}
      </>}
    </>}
  </section>;
}
