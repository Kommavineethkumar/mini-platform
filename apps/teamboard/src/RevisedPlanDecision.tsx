import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { planFeedback, type AssignedAgentReviewPlan, type PublishedAgentRevision, type PublishedAgentSuccessor, type RevisedPlanChoice } from "./portal";
import type { PlanReviewScope, ReadPlanFeedbackDraft } from "./AssignedAgentPlanReview";

type Pending = { witness: string };
const digest = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value))))]
  .map(b => b.toString(16).padStart(2,"0")).join("");
const witnessFor = (key: string, decision: RevisedPlanChoice) => digest([key,decision.decision,decision.feedback ?? null]);

export function RevisedPlanDecision({scope,original,plan,current,decide,children,feedbackDraft}: {
  scope:PlanReviewScope; original:AssignedAgentReviewPlan; plan:PublishedAgentRevision | PublishedAgentSuccessor; current:() => boolean; children?:ComponentChildren;
  decide:(input?:RevisedPlanChoice) => Promise<RevisedPlanChoice | null>;
  feedbackDraft?: { current: ReadPlanFeedbackDraft | undefined };
}) {
  const active = useRef(true), lock = useRef(false);
  const [phase,setPhase] = useState<"busy"|"ready"|"pending"|"unmatched"|"error"|"recorded">("busy");
  const [review,showReview] = useState<{ decision: RevisedPlanChoice["decision"] }>();
  const exactReview = useRef<typeof review>();
  const [composing, paintComposing] = useState(false);
  const composingNow = useRef(false);
  const setComposing = (value: boolean) => { composingNow.current = value; paintComposing(value); };
  const setDraft = (decision?: RevisedPlanChoice["decision"]) => {
    setComposing(false);
    exactReview.current = decision ? { decision } : undefined;
    showReview(exactReview.current);
  };
  const draft = review?.decision;
  const [note,showNote] = useState("");
  const currentNote = useRef("");
  const feedbackVersion = useRef(Symbol());
  const setNote = (next: string) => {
    if (next !== currentNote.current) feedbackVersion.current = Symbol();
    currentNote.current = next;
    showNote(next);
  };
  const [receipt,setReceipt] = useState<RevisedPlanChoice>();
  const here = () => active.current && current();
  useLayoutEffect(() => {
    if (!feedbackDraft) return;
    const read = () => {
      if (!here() || lock.current || phase !== "ready" || exactReview.current?.decision !== "changes-requested") return;
      if (composingNow.current) return "composing" as const;
      if (currentNote.current) return feedbackVersion.current;
    };
    feedbackDraft.current = read;
    return () => { if (feedbackDraft.current === read) feedbackDraft.current = undefined; };
  });
  const keyFor = async () => `teamboard.revised-plan-decision:${await digest([
    scope.account,scope.workspace,scope.project ?? "",scope.reviewer,scope.task,scope.workflow,scope.revision,
    original.id,original.digest,plan.id,plan.digest,...(plan.version === 3 ? [3,plan.parentId] : []),
  ])}`;
  const load = async (key:string) => {
    const saved = await mini.kv.get<Pending>(key,scope.workspace);
    if (saved != null && (typeof saved.witness !== "string" || !/^[a-f0-9]{64}$/.test(saved.witness)))
      throw new Error("Invalid revised plan check.");
    return saved ?? undefined;
  };
  const check = async (initial: boolean, input?:RevisedPlanChoice) => {
    if (!here() || lock.current || (input && phase !== "ready")) return;
    lock.current = true; setPhase("busy");
    let hasPending = false;
    try {
      const key = await keyFor();
      if (!here()) return;
      let saved = await load(key);
      if (!here()) return;
      hasPending = !!saved;
      if (saved && (initial || input)) { setPhase("pending"); return; }
      if (input) {
        const candidate = {witness:await witnessFor(key,input)};
        if (!here()) return;
        if (await mini.kv.compareExchange?.(key,undefined,candidate,scope.workspace) !== true) {
          const other = await load(key);
          if (here()) setPhase(other ? "pending" : "error");
          return;
        }
        saved = candidate; hasPending = true;
        if (!here()) {
          // The decision never reached Portal: discard only our exact, unused local check.
          const cleared = await mini.kv.compareExchange?.(key,candidate,undefined,scope.workspace) === true;
          if (here()) setPhase(cleared ? "ready" : "pending");
          return;
        }
      }
      const result = await decide(input);
      if (!here()) return;
      if (!result) { setPhase(saved ? (input ? "pending" : "unmatched") : "ready"); return; }
      if (saved) {
        if (await witnessFor(key,result) !== saved.witness) { if (here()) setPhase("pending"); return; }
        if (!here()) return;
        if (await mini.kv.compareExchange?.(key,saved,undefined,scope.workspace) !== true)
          throw new Error("Mini could not clear the exact revised decision.");
      }
      if (here()) { setReceipt(result); setDraft(undefined); setNote(""); setPhase("recorded"); }
    } catch {
      if (here()) setPhase(hasPending ? "pending" : "error");
    } finally { lock.current = false; }
  };
  useEffect(() => {
    active.current = true;
    void check(true);
    return () => { active.current = false; };
  },[]);
  const clean = planFeedback(note);
  return <section aria-label={plan.version === 3 ? "Decision on version 3 plan" : "Decision on revised plan"}>
    {phase === "busy" && <p role="status" class="gate-p">Checking the revised plan decision…</p>}
    {phase === "pending" && <p role="status" class="gate-p">The revised plan decision needs checking. Mini will not submit it again.</p>}
    {phase === "unmatched" && <p role="status" class="gate-p">Portal did not return a matching decision for this version. Mini kept your saved check and will not submit the decision again.</p>}
    {phase === "error" && <p role="alert" class="gate-p">Mini could not verify the revised plan decision.</p>}
    {(phase === "pending" || phase === "unmatched" || phase === "error") && <Button onClick={() => void check(false)}>{plan.version === 3 ? "Check version 3 decision" : "Check revised decision"}</Button>}
    {phase === "recorded" && receipt && <>
      <p role="status" class="gate-p">{receipt.decision === "signed-off" ? `Signed off on the ${plan.version === 3 ? "version 3" : "revised"} text plan.`
        : `Changes requested on the ${plan.version === 3 ? "version 3" : "revised"} text plan.`} The card did not move.</p>
      {receipt.decision === "changes-requested" && <>
        <p class="gate-p" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{receipt.feedback}</p>{children}
      </>}
    </>}
    {phase === "ready" && !draft && <>
      <Button onClick={() => setDraft("signed-off")}>{plan.version === 3 ? "Review version 3 sign-off" : "Review revised plan sign-off"}</Button>
      <Button onClick={() => setDraft("changes-requested")}>{plan.version === 3 ? "Request changes to version 3" : "Request changes to revised plan"}</Button>
    </>}
    {phase === "ready" && draft && <>
      <p class="gate-p">This decision applies only to version {plan.version}. It does not mark the card Done or start Agent.</p>
      {draft === "changes-requested" && <>
        <label>Feedback on version {plan.version} <textarea class="inp notes" rows={3} aria-label={plan.version === 3 ? "Version 3 plan feedback" : "Revised plan feedback"} value={note}
          onCompositionStart={() => { if (exactReview.current === review) setComposing(true); }}
          onCompositionEnd={event => {
            if (!lock.current && exactReview.current === review) { setNote(event.currentTarget.value); setComposing(false); }
          }}
          onInput={event => { if (!lock.current && exactReview.current === review) setNote(event.currentTarget.value); }} /></label>
        <p class="gate-p">The author can read this feedback. It does not create another revision.</p>
      </>}
      <Button disabled={draft === "changes-requested" && (composing || !clean)} onClick={() => {
        if (!review || exactReview.current !== review || composingNow.current) return;
        const latest = planFeedback(currentNote.current);
        if (draft === "signed-off") void check(false,{decision:draft});
        else if (latest) void check(false,{decision:draft,feedback:latest});
      }}>{plan.version === 3 ? (draft === "signed-off" ? "Confirm version 3 sign-off" : "Confirm version 3 changes") :
        (draft === "signed-off" ? "Confirm revised plan sign-off" : "Confirm revised plan changes")}</Button>
      <Button onClick={() => { if (!lock.current && exactReview.current === review) { setDraft(); setNote(""); } }}>Cancel revised decision</Button>
    </>}
  </section>;
}
