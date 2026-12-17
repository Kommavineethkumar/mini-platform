import { useEffect, useRef, useState } from "preact/hooks";
import { Button, TextArea } from "@mini/kit";
import { MiniApiError, type Mini } from "@mini/sdk";

interface RevisionSource {
  account: string; hostWorkspace: string; projectId: string | null; ownerId: string; taskId: string; admissionId: string;
  originalResultId: string; planDigest: string; reviewerId: string; workflowRevision: string; reviewedRevision: string;
  feedbackRecordedAt: number; path: string;
}
type ParentRevision = { id: string; digest: string; decisionRecordedAt: number };
type PendingSave = { digest: string; previewDigest: string };
const sameSave = (a: PendingSave, b?: PendingSave) => a.digest === b?.digest && a.previewDigest === b.previewDigest;
type Preview = PendingSave & { output: string; reviewerName: string };
type Saved = PendingSave & { id: string; output: string };
type PendingPublication = PendingSave & { id: string };
const samePublication = (a: PendingPublication, b?: PendingPublication) => a.id === b?.id && sameSave(a,b);
type Decision = { decision: "signed-off" } | { decision: "changes-requested"; feedback: string; recordedAt: number };
const sameDecision = (a: Decision, b: Decision) => a.decision === b.decision &&
  (a.decision === "signed-off" || (b.decision === "changes-requested" && a.feedback === b.feedback && a.recordedAt === b.recordedAt));
type DecisionReply = { kind?: string; version?: number; parentId?: string; receipt?: {
  taskId?: string; originalResultId?: string; draftId?: string; planDigest?: string; reviewerId?: string;
  workflowRevision?: string; reviewedRevision?: string; decision?: string; feedback?: unknown; recordedAt?: number;
} };
type PublicationReply = { kind?: string; version?: number; receipt?: {
  taskId?:string; draftId?:string; originalResultId?:string; digest?:string; reviewerId?:string; parentId?:string;
  workflowRevision?:string; reviewedRevision?:string; publishedAt?:number;
} };
type PreviewReply = { kind?: string; previewDigest?: string; preview?: {
  taskId?: string; ownerId?: string; admissionId?: string; originalResultId?: string; originalPlanDigest?: string;
  reviewer?: { id?: string; name?: string }; workflowRevision?: string; reviewedRevision?: string;
  feedbackRecordedAt?: number; replacementDigest?: string;
  parentId?: string; parentDigest?: string; decisionRecordedAt?: number; version?: number; parentVersion?: number;
} };
type DraftReply = { kind?: string; version?: number; receipt?: { id?: string; admissionId?: string; originalResultId?: string;
  parentId?: string; digest?: string; savedAt?: number; previewDigest?: string };
  draft?: { output?: string } };
const hash = /^[0-9a-f]{64}$/;
const idPattern = /^[A-Za-z0-9_.-]{1,160}$/;
const digest = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text)))]
  .map(n => n.toString(16).padStart(2,"0")).join("");
const exactFeedback = (text: unknown): text is string => typeof text === "string" && !!text &&
  text === text.trim() && new TextEncoder().encode(text).length <= 2000 &&
  ![...text].some(ch => /\p{Cc}/u.test(ch) && ch !== "\n" && ch !== "\t");
const plainPlan = (text: string) => !!text.trim() && new TextEncoder().encode(text).length <= 16000 &&
  ![...text].some(ch => /\p{Cc}/u.test(ch) && !"\r\n\t".includes(ch));

/** Human-edited private revision. The original Agent run and shared review are untouched. */
export function AssignedPlanRevision({ mini, source, current, parent, parentBusy }: {
  mini: Pick<Mini,"portal"|"kv">; source: RevisionSource; current: () => boolean; parent?: ParentRevision; parentBusy?: () => boolean;
}) {
  const [editing,setEditing] = useState(false);
  const [text,paintText] = useState("");
  const inputText = useRef("");
  const composing = useRef(false);
  const setText = (value: string) => { inputText.current = value; paintText(value); };
  const [preview,paintPreview] = useState<Preview>();
  const exactPreview = useRef<Preview>();
  const setPreview = (value?: Preview) => { exactPreview.current = value; paintPreview(value); };
  const [saved,setSaved] = useState<Saved>();
  const [localCopy,setLocalCopy] = useState<string>();
  const [pending,setPending] = useState<PendingSave>();
  const [saveMissing,setSaveMissing] = useState(false);
  const [publication,setPublication] = useState<PendingPublication>();
  const [publicationMissing,setPublicationMissing] = useState(false);
  const [publicationReview,setPublicationReview] = useState<{reviewer: string}>();
  const exactPublicationReview = useRef<typeof publicationReview>();
  const clearPublicationReview = () => {
    exactPublicationReview.current = undefined;
    setPublicationReview(undefined);
  };
  const [published,setPublished] = useState<PendingPublication>();
  const [decision,setDecision] = useState<Decision>();
  const [ready,setReady] = useState(false);
  const [readFailed,setReadFailed] = useState(false);
  const [checkingRecords,setCheckingRecords] = useState(false);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState("");
  const active = useRef(true);
  const lock = useRef(false);
  const here = () => active.current && current();
  const canStart = () => here() && !parentBusy?.();
  const draftRoute = parent ? `${source.path}/successor-drafts/${encodeURIComponent(parent.id)}` : `${source.path}/revision-draft`;
  const address = async () => {
    const scope = [source.account,source.hostWorkspace,source.projectId,source.ownerId,source.taskId,source.admissionId,
      source.originalResultId,source.reviewedRevision,source.feedbackRecordedAt];
    if (parent) return `assigned-plan-successor:${await digest(JSON.stringify([...scope,source.workflowRevision,source.reviewerId,
      parent.id,parent.digest,parent.decisionRecordedAt]))}`;
    return `assigned-plan-revision:${await digest(JSON.stringify(scope))}`;
  };
  const publicationAddress = async () => `${await address()}:publication`;
  const loadPublication = async (key: string) => {
    const value = await mini.kv.get<PendingPublication>(key,source.hostWorkspace);
    if (value !== undefined && (!value || typeof value.id !== "string" || !idPattern.test(value.id) ||
      !hash.test(value.digest) || !hash.test(value.previewDigest))) throw new Error("Invalid publication check.");
    return value;
  };
  const load = async (key: string) => {
    const record = await mini.kv.get<PendingSave>(key,source.hostWorkspace);
    if (record !== undefined && (!record || !hash.test(record.digest) || !hash.test(record.previewDigest)))
      throw new Error("Invalid revision receipt check.");
    return record;
  };
  const readChecks = async () => {
    if (!canStart() || lock.current) return;
    lock.current = true;
    setCheckingRecords(true); setReadFailed(false); setStatus("");
    try {
      const key = await address();
      if (!here()) return;
      const [record, confirmation] = await Promise.allSettled([load(key), loadPublication(`${key}:publication`)]);
      if (!here()) return;
      if (record.status !== "fulfilled" || confirmation.status !== "fulfilled") throw new Error("Private checks unreadable.");
      setPending(record.value); setPublication(confirmation.value); setReady(true);
    } catch {
      if (here()) { setStatus("Mini could not read the private revision check."); setReadFailed(true); }
    } finally {
      lock.current = false;
      if (active.current) setCheckingRecords(false);
    }
  };
  useEffect(() => {
    active.current = true;
    void readChecks();
    return () => { active.current = false; };
  }, []);
  const reviewInput = (replacementDigest: string) => parent ? {
    originalResultId:source.originalResultId,parentId:parent.id,parentDigest:parent.digest,workflowRevision:source.workflowRevision,
    reviewedRevision:source.reviewedRevision,decisionRecordedAt:parent.decisionRecordedAt,replacementDigest,
  } : ({
    resultId:source.originalResultId, planDigest:source.planDigest, workflowRevision:source.workflowRevision,
    reviewedRevision:source.reviewedRevision, feedbackRecordedAt:source.feedbackRecordedAt, replacementDigest,
  });
  const checkIdentity = async () => {
    const identity = await mini.portal.request<{ user?: { id?: string } }>(source.account,"GET","/me");
    if (!here() || identity?.user?.id !== source.ownerId) throw new Error("Original author required.");
  };
  const checkPreview = async (candidate: string) => {
    if (!here()) throw new Error("Plan view changed.");
    const reply = await mini.portal.request<PreviewReply>(source.account,"POST",
      `${source.path}/${parent ? "successor-preview" : "revision-preview"}`,reviewInput(candidate));
    const p = reply?.preview;
    if (!p || typeof reply.previewDigest !== "string" || !hash.test(reply.previewDigest) || p.taskId !== source.taskId ||
      p.ownerId !== source.ownerId || p.admissionId !== source.admissionId || p.originalResultId !== source.originalResultId ||
      p.reviewer?.id !== source.reviewerId || typeof p.reviewer.name !== "string" || !p.reviewer.name.trim() ||
      p.workflowRevision !== source.workflowRevision || p.reviewedRevision !== source.reviewedRevision || p.replacementDigest !== candidate ||
      (parent ? reply.kind !== "assigned-plan-successor-preview" || p.version !== 3 || p.parentVersion !== 2 ||
        p.parentId !== parent.id || p.parentDigest !== parent.digest || p.decisionRecordedAt !== parent.decisionRecordedAt :
        p.originalPlanDigest !== source.planDigest || p.feedbackRecordedAt !== source.feedbackRecordedAt)) throw new Error("Unexpected preview.");
    return { previewDigest:reply.previewDigest, reviewerName:p.reviewer.name };
  };
  const run = async (action: "preview" | "save" | "check") => {
    const candidateText = inputText.current;
    if (!canStart() || !ready || lock.current || (action !== "check" && (composing.current || (pending && !saveMissing) || saved || !plainPlan(candidateText))) ||
        (action === "save" && (!preview || exactPreview.current !== preview || candidateText !== preview.output || (pending && !sameSave(pending,preview))))) return;
    lock.current = true;
    setBusy(true); setStatus("");
    if (action === "check" || action === "save") { setSaveMissing(false); setPreview(undefined); }
    try {
      await checkIdentity();
      if (!here()) return;
      if (action === "preview") {
        const candidate = await digest(candidateText);
        if (!here()) return;
        if (pending && candidate !== pending.digest) {
          setStatus("Enter the exact text of the original private save to retry.");
          return;
        }
        const exact = await checkPreview(candidate);
        if (pending && exact.previewDigest !== pending.previewDigest) throw new Error("The pending review changed.");
        if (here() && !composing.current && inputText.current === candidateText) setPreview({output:candidateText, digest:candidate, ...exact});
        return;
      }
      const key = await address();
      if (!here()) return;
      let witness = pending;
      if (action === "save" && pending && preview) {
        // Retry the same immutable save, not a new attempt with another digest.
        const exact = await checkPreview(preview.digest);
        if (!here()) return;
        const existing = await load(key);
        if (!here()) return;
        if (exact.previewDigest !== pending.previewDigest || !sameSave(pending,existing))
          throw new Error("The pending save changed.");
      } else if (action === "save" && preview) {
        witness = {digest:preview.digest,previewDigest:preview.previewDigest};
        if (await mini.kv.compareExchange?.(key,undefined,witness,source.hostWorkspace) !== true) {
          const competing = await load(key);
          if (here()) { setPending(competing); setStatus("Mini could not start a new save. Check the existing draft first."); }
          return;
        }
        if (!here()) return;
        setPending(witness);
      }
      let reply: DraftReply;
      try {
        reply = await mini.portal.request<DraftReply>(source.account,action === "save" ? "POST" : "GET",draftRoute,
          action === "save" && preview ? {review:reviewInput(preview.digest),previewDigest:preview.previewDigest,
            output:preview.output,...(parent ? {acknowledgment:"save-private-successor-only"} : {})} : undefined);
      } catch (e) {
        if (action === "check" && e instanceof MiniApiError && e.status === 404) {
          if (here()) {
            setStatus("No saved revision was found. Mini did not resend it.");
            setSaveMissing(!!witness);
            if (witness) setEditing(true);
          }
          return;
        }
        throw e;
      }
      const r = reply?.receipt, output = reply?.draft?.output;
      if ((parent && (reply?.kind !== "assigned-plan-successor-draft" || reply.version !== 3 || r?.parentId !== parent.id)) ||
        !r?.id || !idPattern.test(r.id) || r.admissionId !== source.admissionId || r.originalResultId !== source.originalResultId ||
        !r.digest || !hash.test(r.digest) || !r.previewDigest || !hash.test(r.previewDigest) ||
        !r.savedAt || !Number.isSafeInteger(r.savedAt) || r.savedAt < 1 || typeof output !== "string" || !plainPlan(output) ||
        await digest(output) !== r.digest || (witness && !sameSave(witness,{digest:r.digest,previewDigest:r.previewDigest})) ||
        (publication && !samePublication(publication,{id:r.id,digest:r.digest,previewDigest:r.previewDigest})))
        throw new Error("Unexpected saved revision.");
      if (!here()) return;
      if (witness && await mini.kv.compareExchange?.(key,witness,undefined,source.hostWorkspace) !== true)
        throw new Error("Mini could not clear the exact saved check.");
      if (here()) {
        if (action === "check" && candidateText.trim() && candidateText !== output) setLocalCopy(candidateText);
        setSaved({id:r.id,digest:r.digest,previewDigest:r.previewDigest,output});
        setPending(undefined); setText(""); setPreview(undefined); setEditing(false);
      }
    } catch {
      if (here()) setStatus(action === "preview" ? "Mini could not confirm a preview for this exact plan." :
        "Mini could not verify the saved revision. Checking will not send it again.");
    } finally { lock.current = false; if (here()) setBusy(false); }
  };

  const runPublication = async (action: "review" | "publish" | "check", review?: typeof publicationReview) => {
    const draft = saved;
    const confirmed = publication ?? draft;
    if (!canStart() || !ready || lock.current || !confirmed || published ||
      (action !== "check" && (!draft || (publication && (!publicationMissing || !samePublication(publication,draft))))) ||
      (action === "publish" && (!review || review !== exactPublicationReview.current))) return;
    lock.current = true;
    setBusy(true); setStatus("");
    if (action !== "review") { setPublicationMissing(false); clearPublicationReview(); }
    try {
      await checkIdentity();
      if (!here()) return;
      if (action === "review" && draft) {
        const exact = await checkPreview(draft.digest);
        if (exact.previewDigest !== draft.previewDigest) throw new Error("The review changed.");
        if (here()) {
          const review = {reviewer: exact.reviewerName};
          exactPublicationReview.current = review;
          setPublicationReview(review);
        }
        return;
      }
      const key = await publicationAddress();
      if (!here()) return;
      let witness = publication;
      if (action === "publish" && publication && draft) {
        const exact = await checkPreview(draft.digest);
        if (!here()) return;
        const existing = await loadPublication(key);
        if (!here()) return;
        if (exact.previewDigest !== publication.previewDigest || !samePublication(publication,existing))
          throw new Error("The pending publication changed.");
      } else if (action === "publish" && draft) {
        witness = {id:draft.id,digest:draft.digest,previewDigest:draft.previewDigest};
        if (await mini.kv.compareExchange?.(key,undefined,witness,source.hostWorkspace) !== true) {
          const existing = await loadPublication(key);
          if (here()) { setPublication(existing); setStatus("Mini could not start a new publication check."); }
          return;
        }
        if (!here()) return;
        setPublication(witness);
      }
      let reply: PublicationReply;
      try {
        reply = await mini.portal.request<PublicationReply>(source.account,action === "publish" ? "POST" : "GET",
          parent ? `${draftRoute}/publication` : `${source.path}/revision-publication`,
          action === "publish" && draft ? {review:reviewInput(draft.digest),draftId:draft.id,previewDigest:draft.previewDigest,
            acknowledgment:parent ? "publish-text-successor-only" : "publish-text-revision-only"} : undefined);
      } catch (e) {
        if (action === "check" && e instanceof MiniApiError && e.status === 404) {
          if (here()) {
            setStatus("No publication receipt was found. Mini did not resend the revision.");
            setPublicationMissing(!!witness);
          }
          return;
        }
        throw e;
      }
      if (!here()) return;
      const r = reply?.receipt;
      if ((parent ? reply?.kind !== "assigned-plan-successor-published" || reply.version !== 3 || r?.parentId !== parent.id
        : reply?.kind !== "text-plan-revision-published") || r?.taskId !== source.taskId || r.originalResultId !== source.originalResultId ||
        r.draftId !== confirmed.id || r.digest !== confirmed.digest || r.reviewerId !== source.reviewerId ||
        r.workflowRevision !== source.workflowRevision || r.reviewedRevision !== source.reviewedRevision ||
        !r.publishedAt || !Number.isSafeInteger(r.publishedAt) || r.publishedAt < 1)
        throw new Error("Unexpected publication receipt.");
      if (witness && await mini.kv.compareExchange?.(key,witness,undefined,source.hostWorkspace) !== true)
        throw new Error("Mini could not clear the exact publication check.");
      if (here()) { setPublication(undefined); setPublished({id:confirmed.id,digest:confirmed.digest,previewDigest:confirmed.previewDigest}); }
    } catch {
      if (here()) setStatus(action === "review" ? "Mini could not confirm where this revision would be shared." :
        "Mini could not verify publication. Checking will not send the revision again.");
    } finally { lock.current = false; if (here()) setBusy(false); }
  };

  const checkDecision = async () => {
    if (!published || !canStart() || lock.current) return;
    const previous = decision;
    lock.current = true;
    setBusy(true); setStatus("Checking the revised decision…");
    try {
      await checkIdentity();
      if (!here()) return;
      const base = `/tasks/${encodeURIComponent(source.taskId)}/assigned-agent/review-plan/${encodeURIComponent(source.originalResultId)}/published-revision`;
      const route = parent ? `${base}/${encodeURIComponent(parent.id)}/successor/${encodeURIComponent(published.id)}/decision`
        : `${base}/${encodeURIComponent(published.id)}/decision`;
      const reply = await mini.portal.request<DecisionReply>(source.account,"GET",route);
      if (!here()) return;
      const r = reply?.receipt;
      if ((parent ? reply?.kind !== "assigned-plan-successor-decision" || reply.version !== 3 || reply.parentId !== parent.id
        : reply?.kind !== "revised-text-plan-decision" || reply.version !== 2) || !r || r.taskId !== source.taskId ||
        r.originalResultId !== source.originalResultId || r.draftId !== published.id || r.planDigest !== published.digest ||
        r.reviewerId !== source.reviewerId || r.workflowRevision !== source.workflowRevision || r.reviewedRevision !== source.reviewedRevision ||
        typeof r.recordedAt !== "number" || !Number.isSafeInteger(r.recordedAt) || r.recordedAt < 1)
        throw new Error("Unexpected revised decision.");
      let confirmed: Decision;
      if (r.decision === "signed-off" && r.feedback === null) confirmed = {decision:r.decision};
      else if (r.decision === "changes-requested" && exactFeedback(r.feedback)) {
        confirmed = {decision:r.decision,feedback:r.feedback,recordedAt:r.recordedAt};
      } else throw new Error("Unrecognized revised decision.");
      if (previous && !sameDecision(previous, confirmed)) throw new Error("The revised decision changed.");
      setDecision(previous ?? confirmed);
      setStatus("");
    } catch (e) {
      if (here()) {
        setDecision(undefined);
        setStatus(e instanceof MiniApiError && e.status === 404 ? "No decision on the revised plan was found." :
          "Mini could not verify the decision for this exact revised plan.");
      }
    } finally { lock.current = false; if (here()) setBusy(false); }
  };

  return <section aria-label={parent ? "Private version 3 draft" : "Private plan revision"}>
    {checkingRecords && here() ? <p role="status">Checking private revision records…</p> : status && <p role="status">{status}</p>}
    {readFailed && <Button size="sm" onClick={() => void readChecks()}>Retry private revision check</Button>}
    {published && <>
      <p role="status">{parent ? "Version 3 published for fresh review. The card did not move." :
        "Revised plan published for fresh review. The card did not move."}</p>
      <Button disabled={busy} onClick={() => void checkDecision()}>{parent ? "Check version 3 decision" : "Check revised decision"}</Button>
      {decision && <section aria-label={parent ? "Version 3 decision" : "Version 2 decision"}>
        <p role="status">{decision.decision === "signed-off" ? `Reviewer signed off on version ${parent ? 3 : 2} text.` :
          `Reviewer requested changes to version ${parent ? 3 : 2}.`}</p>
        {decision.decision === "changes-requested" && <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{decision.feedback}</p>}
      </section>}
      {!parent && decision?.decision === "changes-requested" &&
        <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minInlineSize: 0 }}>
          <AssignedPlanRevision key={`${published.id}:${published.digest}:${decision.recordedAt}`} mini={mini}
            source={source} current={here} parentBusy={() => lock.current}
            parent={{id:published.id,digest:published.digest,decisionRecordedAt:decision.recordedAt}} />
        </fieldset>}
    </>}
    {!published && publication && <>
      <p>A revision publication needs checking before another can be made.</p>
      <Button disabled={!ready || busy} onClick={() => void runPublication("check")}>{parent ? "Check version 3 publication" : "Check revision publication"}</Button>
      {publicationMissing && (!saved || !samePublication(publication,saved)) &&
        <Button disabled={busy} onClick={() => void run("check")}>{parent ? "Open exact saved version 3" : "Open exact saved revision"}</Button>}
    </>}
    {saved ? <>
      {!published && <p role="status">{parent ? "Version 3 saved privately. It has not been shared for review." :
        "Revised plan saved privately. Saving does not send it for review."}</p>}
      <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{saved.output}</p>
      {localCopy !== undefined && here() && <div>
        <p>Your text in this pane differs from the saved draft. It was not used for this draft, but you can still copy it.</p>
        <textarea class="inp" rows={4} readOnly aria-label="Local text not in the saved draft" value={localCopy} />
      </div>}
      {!published && (!publication || (publicationMissing && samePublication(publication,saved))) && (publicationReview ? <>
        <p>Publish {parent ? "this exact version 3 plan" : "this exact revised plan"} to {publicationReview.reviewer} for fresh review. Earlier feedback will stay with its own version.</p>
        <Button disabled={busy} onClick={clearPublicationReview}>Cancel publication</Button>
        <Button kind="primary" disabled={busy} onClick={() => void runPublication("publish",publicationReview)}>{parent ? (publication ? "Confirm version 3 publication retry" : "Confirm publish version 3") :
          (publication ? "Confirm publication retry" : "Confirm publish revised plan")}</Button>
      </> : <>
        {!publication && <Button disabled={busy} onClick={() => void runPublication("check")}>{parent ? "Check version 3 publication" : "Check revision publication"}</Button>}
        <Button disabled={busy} onClick={() => void runPublication("review")}>{parent ? (publication ? "Review version 3 publication retry" : "Review version 3 publication") :
          (publication ? "Review publication retry" : "Review publication")}</Button>
      </>)}
    </> : !publication && !published && <>
      <Button disabled={!ready || busy} onClick={() => void run("check")}>{parent ? "Check saved version 3" : "Check saved revision"}</Button>
      {pending && !saveMissing ? <p>A private revision save needs checking before another can be made.</p> :
        editing ? <>
          {pending && <p>Enter the exact text again to review a retry of the private save.</p>}
          <div onCompositionStart={() => { composing.current = true; setPreview(undefined); }}
            onCompositionEnd={e => {
              composing.current = false;
              if (!lock.current && e.target instanceof HTMLTextAreaElement) { setText(e.target.value); setPreview(undefined); }
            }}>
            <TextArea label={parent ? "Version 3 plan text" : "Revised plan text"} value={text} rows={4} disabled={busy} onInput={value => { if (!lock.current) { setText(value); setPreview(undefined); } }} />
          </div>
          {!preview ? <Button disabled={!ready || busy || !plainPlan(text)} onClick={() => void run("preview")}>{parent ? (pending ? "Review version 3 save retry" : "Preview private version 3") :
            (pending ? "Review private save retry" : "Preview private revision")}</Button> : <>
            <p>This revision is intended for {preview.reviewerName}. Saving keeps it private and does not send it for review.</p>
            <Button kind="primary" disabled={busy} onClick={() => void run("save")}>{parent ? (pending ? "Confirm version 3 save retry" : "Save version 3 privately") :
              (pending ? "Confirm private save retry" : "Save revised plan privately")}</Button>
          </>}
        </> : <Button disabled={!ready || busy} onClick={() => setEditing(true)}>{parent ? "Write version 3" : "Write revised plan"}</Button>}
    </>}
  </section>;
}
