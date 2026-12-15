import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { layoutBundle } from "@mini/types";
import { mini, toPortalError } from "../host";
import { deliverySubmission, getAccount, validDeliveryFixtureEvidence, type DeliveryDraft, type DeliverySubmissionContext,
  type DeliverySubmissionPreview, type DeliverySubmissionReceipt, type DeliveryEvidenceChoices } from "../portal";
import { fmtTime } from "../util";
import { deliveryReceiptStore, isDeliveryReceipt, submissionDigest, type PendingDelivery } from "../deliverySubmissionReceipt";

const blank = ():DeliveryDraft => ({ title:"", sections:[{heading:"",body:""}], evidence:[], checklist:[] });

export function DeliverySubmission({account,person,workspace,order,onClose}:{
  account:string; person?:string; workspace:string; order:string; onClose:()=>void;
}) {
  const [context,setContext] = useState<DeliverySubmissionContext>();
  const [localTextAvailable, setLocalTextAvailable] = useState(false);
  const previouslyConfirmed = useRef(false);
  const [draft,setDraft] = useState<DeliveryDraft>(blank);
  const [choices,setChoices] = useState<DeliveryEvidenceChoices>();
  const [referenceNote,setReferenceNote] = useState("");
  const [preview,setPreview] = useState<{report:DeliverySubmissionPreview; draft:DeliveryDraft}>();
  const [pending,setPending] = useState<PendingDelivery>();
  const [ready,setReady] = useState(false);
  const [busy,setBusy] = useState(false);
  const [confirm,paintConfirm] = useState<symbol>();
  const activeConfirm = useRef<symbol>();
  const setConfirm = (review?:symbol) => {
    activeConfirm.current=review;
    paintConfirm(review);
  };
  const [absent,setAbsent] = useState(false);
  const [saved,setSaved] = useState<DeliverySubmissionReceipt>();
  const [cleanup,setCleanup] = useState<PendingDelivery>();
  const [error,setError] = useState("");
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const authorScope = JSON.stringify([account, person, workspace, order]);
  const openingAuthorScope = useRef(authorScope).current;
  const receipt = deliveryReceiptStore(account,person ?? "",workspace,order,hostWorkspace);
  const live = useRef(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const compositionTarget = useRef<EventTarget | null>(null);
  const composing = () => compositionTarget.current instanceof Node && compositionTarget.current.isConnected;
  const renderedGeneration = generation.current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const localTextScope = () => !!person && !!hostWorkspace && authorScope === openingAuthorScope && current();
  const close = () => {
    if (!live.current || lock.current) return;
    live.current = false;
    setConfirm();
    onClose();
  };
  const run = async (work:()=>Promise<void>) => {
    if (!current() || lock.current) return;
    lock.current=true; setBusy(true); setError("");
    try { await work(); } catch (e) { if (current()) setError(toPortalError(e).message); }
    finally { lock.current=false; if (current()) setBusy(false); }
  };
  const change = (update:(d:DeliveryDraft)=>DeliveryDraft) => {
    if (!current() || lock.current) return;
    generation.current++; setPreview(undefined); setConfirm();
    setDraft(old => {
      const next=update(old);
      return next.run?.id.trim() === old.run?.id.trim() ? next : {...next,evidenceGrantIds:undefined};
    });
  };
  const contextRead = async () => {
    setContext(undefined); setChoices(undefined); setPreview(undefined); setConfirm(); generation.current++;
    setLocalTextAvailable(false);
    let info:DeliverySubmissionContext;
    try { info = await deliverySubmission.context(account,order); }
    catch (e) {
      const failure=toPortalError(e);
      const temporary = (failure.status === 503 && ["unavailable", "network_error", "upstream_error", "timeout"].includes(failure.code)) ||
        (failure.status === 0 && ["network_error", "timeout"].includes(failure.code));
      if (temporary && previouslyConfirmed.current && localTextScope()) setLocalTextAvailable(true);
      else previouslyConfirmed.current = false;
      if (failure.code==="not_found" && failure.status===404 && failure.message==="No such endpoint.") {
        throw new Error("This Portal version does not support reviewed delivery submissions.");
      }
      throw e;
    }
    if (!current()) return;
    if (info?.workOrderId !== order || !info.deliverableId || !Number.isSafeInteger(info.contractVersion) ||
        info.contractVersion < 1 || !Array.isArray(info.checks) ||
        (info.latestRevision !== null && (!Number.isSafeInteger(info.latestRevision) || info.latestRevision < 1)) ||
        (info.availableFixtureEvidence !== undefined && !validDeliveryFixtureEvidence(info.availableFixtureEvidence))) {
      previouslyConfirmed.current = false;
      throw new Error("Portal did not return the contract for the selected work order.");
    }
    setDraft(old => old.fixturePublicationId && old.fixturePublicationId !== info.availableFixtureEvidence?.publicationId
      ? { ...old, fixturePublicationId: undefined } : old);
    previouslyConfirmed.current = localTextScope();
    setContext(info);
  };
  const readInitial = () => run(async () => {
    if (!person) throw new Error("Sign in to Portal again before submitting a report.");
    const prior = await receipt.read();
    if (!current()) return;
    setPending(prior); setReady(true);
    if (!prior) await contextRead();
  });
  useEffect(() => {
    live.current=true;
    void readInitial();
    const off = mini.on?.("context", () => {
      if (!localTextScope()) { previouslyConfirmed.current = false; setLocalTextAvailable(false); }
    });
    return () => { live.current=false; off?.(); };
  }, []);
  const normalized = ():DeliveryDraft => ({
    title:draft.title.trim(),
    sections:draft.sections.map(s=>({heading:s.heading.trim(),body:s.body.trim()})),
    evidence:draft.evidence.map(e=>({source:e.source.trim(),url:e.url?.trim() || undefined,quote:e.quote?.trim() || undefined})),
    checklist:draft.checklist.map(c=>({item:c.item.trim(),done:c.done})),
    ...(draft.run ? {run:{id:draft.run.id.trim(),status:draft.run.status}} : {}),
    ...(draft.evidenceGrantIds?.length ? {evidenceGrantIds:[...draft.evidenceGrantIds].sort()} : {}),
    ...(draft.fixturePublicationId ? {fixturePublicationId:draft.fixturePublicationId} : {}),
  });
  const runId=draft.run?.id.trim();
  const currentChoices=runId && choices?.runId===runId ? choices : undefined;
  const ids=draft.evidenceGrantIds ?? [];
  const offeredFixture = context?.availableFixtureEvidence;
  const referencesReady=(!ids.length || (context?.evidenceReferenceOptions===true &&
    !!currentChoices && ids.every(id=>currentChoices.options.some(item=>item.id===id)))) &&
    (!draft.fixturePublicationId || draft.fixturePublicationId===offeredFixture?.publicationId);
  const changeRun = (id:string) => {
    if (!current() || lock.current) return;
    if (id.trim() !== runId) {
      setReferenceNote(ids.length ? "Changing the run cleared its declared references." : "");
      setChoices(undefined);
    }
    change(d=>({...d,run:id ? {id,status:d.run?.status ?? "succeeded"} : undefined}));
  };
  const loadReferences = () => composing() ? undefined : run(async () => {
    if (!context?.evidenceReferenceOptions || !runId || generation.current !== renderedGeneration) return;
    setChoices(undefined); setReferenceNote(""); setPreview(undefined); setConfirm(); generation.current++;
    const result=await deliverySubmission.evidenceOptions(account,order,runId);
    if (!current()) return;
    if (result?.workOrderId!==order || result.deliverableId!==context.deliverableId || result.runId!==runId ||
        !Array.isArray(result.options) || result.options.length>50 ||
        new Set(result.options.map(item=>item?.id)).size!==result.options.length ||
        !result.options.every(item=>typeof item?.id==="string" && typeof item.sourceTitle==="string" && Number.isSafeInteger(item.expiresAt))) {
      throw new Error("Portal did not return evidence for this exact run.");
    }
    const stillAllowed=ids.filter(id=>result.options.some(item=>item.id===id));
    if (stillAllowed.length!==ids.length) {
      setDraft(d=>({...d,evidenceGrantIds:stillAllowed}));
      setReferenceNote("An earlier selection is no longer eligible and was removed. Review the report again.");
    }
    setChoices(result);
  });
  const prepare = () => composing() ? undefined : run(async () => {
    if (!context || pending || !referencesReady || generation.current !== renderedGeneration) return;
    const input=normalized();
    const {run:inputRun,...artifact}=input;
    setPreview(undefined); setConfirm();
    const next=await deliverySubmission.preview(account,order,input);
    if (!current() || generation.current !== renderedGeneration) return;
    if (next?.submitted !== false || next.workOrderId !== order || next.deliverableId !== context.deliverableId ||
        next.contractVersion !== context.contractVersion || next.baseRevision !== context.latestRevision ||
        next.candidateRevision !== (context.latestRevision ?? 0)+1 || !submissionDigest.test(next.reviewBinding) ||
        !submissionDigest.test(next.artifactDigest) || typeof next.checks?.passed !== "boolean" || !Array.isArray(next.checks.results) ||
        layoutBundle.canonicalJson(next.artifact)!==layoutBundle.canonicalJson(artifact) ||
        (artifact.fixturePublicationId ? !validDeliveryFixtureEvidence(next.fixtureEvidence) ||
          next.fixtureEvidence.publicationId!==artifact.fixturePublicationId ||
          layoutBundle.canonicalJson(next.fixtureEvidence)!==layoutBundle.canonicalJson(offeredFixture)
          : next.fixtureEvidence!==undefined) ||
        layoutBundle.canonicalJson(next.run)!==layoutBundle.canonicalJson(inputRun ?? null)) {
      throw new Error("This report or contract changed. Refresh submission context and review your draft again.");
    }
    setPreview({report:next,draft:input});
  });
  const clearConfirmedCheck = async (record:PendingDelivery) => {
    try {
      const cleared=await receipt.exchange(record,undefined);
      if (!current()) return;
      const newer=cleared ? undefined : await receipt.read();
      if (!current()) return;
      if (newer && layoutBundle.canonicalJson(newer)===layoutBundle.canonicalJson(record)) {
        throw new Error("The local submission check was not cleared.");
      }
      setPending(newer); setCleanup(undefined);
      if (newer) setError("Another view changed this device’s check. Reopen the report to see it.");
    } catch {
      if (current()) setError("This device couldn’t clear the submission check. Retry local cleanup; Portal already confirmed the report.");
    }
  };
  const acceptReceipt = async (record:PendingDelivery, response:DeliverySubmissionReceipt) => {
    if (!isDeliveryReceipt(response,record,order)) throw new Error("Portal returned a different submission. Check the original receipt.");
    if (current()) { setSaved(response); setCleanup(record); }
    await clearConfirmedCheck(record);
  };
  const send = (review:symbol) => {
    if (composing() || !ready || activeConfirm.current !== review || !preview || pending || saved || generation.current !== renderedGeneration) return;
    const {report,draft:prepared}=preview;
    const seq=generation.current;
    return run(async () => {
      setConfirm(); setAbsent(false);
      const record:PendingDelivery={v:1,deliverableId:report.deliverableId,reviewBinding:report.reviewBinding,
        artifactDigest:report.artifactDigest,expectedRevision:report.candidateRevision};
      if (!(await receipt.exchange(undefined,record))) {
        const prior=await receipt.read();
        if (current()) setPending(prior);
        throw new Error("Another view is checking a submission for this order.");
      }
      if (!current() || seq !== generation.current) { await receipt.exchange(record,undefined); return; }
      setPending(record);
      try {
        const response=await deliverySubmission.send(account,order,record.reviewBinding,prepared);
        await acceptReceipt(record,response);
      } catch (e) {
        if (!current()) return;
        const failure=toPortalError(e);
        if (failure.code === "conflict" && failure.status === 409) {
          // Confirm that this exact binding has no recorded send before freeing the local slot.
          try {
            const existing=await deliverySubmission.receipt(account,order,record.reviewBinding);
            await acceptReceipt(record,existing);
            return;
          } catch (readError) {
            if (current() && missing(readError)) {
              const cleared=await receipt.exchange(record,undefined);
              if (!current()) return;
              const newer=cleared ? undefined : await receipt.read();
              if (!current()) return;
              setPending(newer); setPreview(undefined);
              setError(failure.message);
              return;
            }
          }
        }
        setError("Portal did not confirm the submission. Check the exact receipt without sending again.");
      }
    });
  };
  function missing(e:unknown) {
    const {code,status,message}=toPortalError(e);
    return code === "not_found" && status === 404 && message === "Reviewed delivery submission not found.";
  }
  const check = (dismiss=false) => run(async () => {
    if (!pending || (dismiss && !absent)) return;
    const record=pending;
    setAbsent(false);
    let found:DeliverySubmissionReceipt;
    try { found=await deliverySubmission.receipt(account,order,record.reviewBinding); }
    catch(e) {
      if (!missing(e)) throw e;
      if (!current()) return;
      if (!dismiss) {
        setAbsent(true);
        setError("Portal has no receipt for this exact report yet. The original request could still arrive.");
        return;
      }
      const cleared=await receipt.exchange(record,undefined);
      if (!current()) return;
      const newer=cleared ? undefined : await receipt.read();
      if (!current()) return;
      setPending(newer); setPreview(undefined);
      if (cleared) await contextRead();
      else setError("Another view changed this receipt. Check the current submission.");
      return;
    }
    if (current()) await acceptReceipt(record,found);
  });
  return <section aria-label="Prepare delivery report">
    <h4>Prepare delivery report</h4>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{saved && cleanup ? "Clearing this device’s check…" : "Checking Portal…"}</p>}
    {saved && <p role="status">Report submitted as revision {saved.revision}. Submitting does not accept the work order.</p>}
    {saved && cleanup && <Button disabled={busy} onClick={()=>run(()=>clearConfirmedCheck(cleanup))}>Retry local cleanup</Button>}
    {pending && !saved && <div>
      <p>Check the exact report submission before sending another.</p>
      <Button disabled={busy} onClick={()=>check()}>Check exact submission</Button>
      {absent && <><p>Dismissing clears only this device’s check. It does not cancel a delayed send.</p>
        <Button disabled={busy} onClick={()=>check(true)}>Dismiss local submission check</Button></>}
    </div>}
    {!ready && person && error && !busy &&
      <Button onClick={readInitial}>Retry delivery check</Button>}
    {!pending && !saved && ready && !context &&
      <Button disabled={busy} onClick={()=>run(contextRead)}>Reload submission context</Button>}
    {localTextAvailable && localTextScope() && !context && !pending && !saved &&
      (draft.title.trim() || draft.sections.some(section => section.heading.trim() || section.body.trim())) &&
      <section aria-label="Unsent report text">
        <p>Your report title and section text are still here. They were not submitted.</p>
        {[draft.title, ...draft.sections.flatMap(section => [section.heading, section.body])].filter(text => text.trim()).map((text, index) =>
          <pre key={index} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</pre>)}
      </section>}
    {context && !pending && !saved && <>
      <p>Agreed contract revision {context.contractVersion}. Preview checks the draft without delivering it.</p>
      <ul aria-label="Delivery contract checks">{context.checks.map((check,i)=><li key={i}>{check.name}</li>)}</ul>
      <fieldset disabled={busy} style={{display:"grid",gap:"var(--sp-2)"}}
        onCompositionStart={e=>{
          if (!current() || lock.current) return;
          compositionTarget.current=e.target;
          generation.current++; setPreview(undefined); setConfirm();
        }}
        onCompositionEnd={e=>{
          if (compositionTarget.current!==e.target) return;
          compositionTarget.current=null;
          // Commit the field's final value even when the platform has not delivered the final input event yet.
          if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
            e.target.dispatchEvent(new Event("input", {bubbles:true}));
          }
        }}>
        <legend>Report draft</legend>
        <label>Report title <input value={draft.title} maxLength={200} onInput={e=>change(d=>({...d,title:e.currentTarget.value}))}/></label>
        {draft.sections.map((s,i)=><div key={i}>
          <label>Section {i+1} heading <input value={s.heading} maxLength={120} onInput={e=>change(d=>({...d,sections:d.sections.map((row,n)=>n===i?{...row,heading:e.currentTarget.value}:row)}))}/></label>
          <label>Section {i+1} text <textarea value={s.body} maxLength={20000} onInput={e=>change(d=>({...d,sections:d.sections.map((row,n)=>n===i?{...row,body:e.currentTarget.value}:row)}))}/></label>
          {i>0 && <Button size="sm" onClick={()=>change(d=>({...d,sections:d.sections.filter(row=>row!==s)}))}>Remove section {i+1}</Button>}
        </div>)}
        <Button size="sm" disabled={draft.sections.length>=20} onClick={()=>change(d=>({...d,sections:[...d.sections,{heading:"",body:""}]}))}>Add section</Button>
        {draft.evidence.map((e,i)=><div key={i}>
          <label>Citation {i+1} source <input value={e.source} maxLength={120} onInput={ev=>change(d=>({...d,evidence:d.evidence.map((row,n)=>n===i?{...row,source:ev.currentTarget.value}:row)}))}/></label>
          <label>Citation {i+1} URL <input value={e.url ?? ""} maxLength={2000} onInput={ev=>change(d=>({...d,evidence:d.evidence.map((row,n)=>n===i?{...row,url:ev.currentTarget.value}:row)}))}/></label>
          <label>Citation {i+1} quote <textarea value={e.quote ?? ""} maxLength={2000} onInput={ev=>change(d=>({...d,evidence:d.evidence.map((row,n)=>n===i?{...row,quote:ev.currentTarget.value}:row)}))}/></label>
          <Button size="sm" onClick={()=>change(d=>({...d,evidence:d.evidence.filter(row=>row!==e)}))}>Remove citation {i+1}</Button>
        </div>)}
        <Button size="sm" disabled={draft.evidence.length>=50} onClick={()=>change(d=>({...d,evidence:[...d.evidence,{source:""}]}))}>Add citation</Button>
        {draft.checklist.map((item,i)=><div key={i}>
          <label>Checklist item {i+1} <input value={item.item} maxLength={200} onInput={e=>change(d=>({...d,checklist:d.checklist.map((row,n)=>n===i?{...row,item:e.currentTarget.value}:row)}))}/></label>
          <label><input type="checkbox" checked={item.done} onChange={e=>change(d=>({...d,checklist:d.checklist.map((row,n)=>n===i?{...row,done:e.currentTarget.checked}:row)}))}/>Item {i+1} checked</label>
          <Button size="sm" onClick={()=>change(d=>({...d,checklist:d.checklist.filter(row=>row!==item)}))}>Remove checklist item {i+1}</Button>
        </div>)}
        <Button size="sm" disabled={draft.checklist.length>=30} onClick={()=>change(d=>({...d,checklist:[...d.checklist,{item:"",done:false}]}))}>Add checklist item</Button>
        <label>Reported Agent run (optional) <input maxLength={120} value={draft.run?.id ?? ""} onInput={e=>changeRun(e.currentTarget.value)}/></label>
        {draft.run && <label>Reported outcome <select value={draft.run.status} onChange={e=>{
          const status=e.currentTarget.value === "failed" ? "failed" : "succeeded";
          change(d=>({...d,run:d.run && {...d.run,status}}));
        }}><option value="succeeded">Succeeded</option><option value="failed">Failed</option></select></label>}
        {!!runId && context.evidenceReferenceOptions===true && <section aria-label="Evidence reference options">
          <p>Declare evidence for this named run without attaching its excerpt.</p>
          <Button size="sm" onClick={loadReferences}>{currentChoices ? "Refresh eligible evidence" : "Find eligible evidence"}</Button>
          {currentChoices && (currentChoices.options.length ? currentChoices.options.map(item=><div key={item.id}>
            <label><input type="checkbox" checked={ids.includes(item.id)} onChange={e=>{
              const checked=e.currentTarget.checked;
              change(d=>({...d,evidenceGrantIds:checked ? [...ids,item.id] : ids.filter(id=>id!==item.id)}));
            }}/>Declare {item.sourceTitle} ({item.id.slice(-8)})</label>
            {" "}<span class="muted">Grant expires {fmtTime(item.expiresAt)}</span>
          </div>) : <p>No grants for this run currently permit sharing back.</p>)}
        </section>}
        {offeredFixture && <section aria-label="Checked test result option">
          <label><input type="checkbox" checked={draft.fixturePublicationId===offeredFixture.publicationId}
            onChange={e=>{
              const checked=e.currentTarget.checked;
              change(d=>({...d, fixturePublicationId:checked ? offeredFixture.publicationId : undefined}));
            }}/>Attach checked local test result</label>
          <p>Sum {offeredFixture.sum} · Test completed {fmtTime(offeredFixture.observedAt)}. No private runner details are included.</p>
        </section>}
        {referenceNote && <p role="status">{referenceNote}</p>}
        {!referencesReady && <p>Refresh eligible evidence before previewing this report.</p>}
      </fieldset>
      <Button size="sm" disabled={busy || !referencesReady || !draft.title.trim() || !draft.sections.every(s=>s.heading.trim())} onClick={prepare}>Preview delivery report</Button>{" "}
      <Button size="sm" disabled={busy} onClick={()=>{ if (!composing()) void run(contextRead); }}>Refresh submission context</Button>
      {preview && <section aria-label="Exact submission preview">
        <h5>{preview.report.artifact.title} · proposed revision {preview.report.candidateRevision}</h5>
        <p>{preview.report.checks.passed ? "Contract checks passed" : "Contract checks failed; this report cannot be accepted as is."}</p>
        <p>{preview.report.run ? "Agent outcome is self-reported, not verified by Portal." : "No Agent outcome reported."}</p>
        {preview.report.fixtureEvidence && <p role="note" aria-label="Checked test evidence preview">
          Checked local test result: sum {preview.report.fixtureEvidence.sum} · {fmtTime(preview.report.fixtureEvidence.observedAt)}.
        </p>}
        <ul>{preview.report.checks.results.map((c,i)=><li key={i}>{c.name}: {c.passed ? "Passed" : "Failed"}{c.detail && ` · ${c.detail}`}</li>)}</ul>
        <section aria-label="Exact report content">
          {preview.report.artifact.sections.map((section,i)=><div key={i}>
            <strong>{section.heading}</strong><p style={{whiteSpace:"pre-wrap"}}>{section.body || "No text supplied."}</p>
          </div>)}
          {!!preview.report.artifact.evidence.length && <ul aria-label="Preview citations">{preview.report.artifact.evidence.map((c,i)=><li key={i}>
            {c.source}{c.quote && ` · ${c.quote}`}{c.url && <> <code>{c.url}</code></>}
          </li>)}</ul>}
          {!!preview.report.artifact.checklist.length && <ul aria-label="Preview checklist">{preview.report.artifact.checklist.map((item,i)=><li key={i}>
            {item.done ? "Checked" : "Not checked"}: {item.item}
          </li>)}</ul>}
        </section>
        {!!preview.report.artifact.evidenceGrantIds?.length && <section aria-label="Preview evidence references">
          <p>These declarations keep the reference, not the excerpt:</p>
          <ul>{preview.report.artifact.evidenceGrantIds.map(id=><li key={id}>
            {currentChoices?.options.find(item=>item.id===id)?.sourceTitle ?? id}
          </li>)}</ul>
        </section>}
        {confirm ? <fieldset class="portal-fieldset" aria-label="Confirm report submission">
          <p>Submit exactly this report to the requesting team? This does not accept the work order.</p>
          <Button kind="primary" disabled={busy} onClick={()=>send(confirm)}>Confirm report submission</Button>{" "}
          <Button disabled={busy} onClick={()=>{ if (activeConfirm.current === confirm) setConfirm(); }}>Cancel report submission</Button>
        </fieldset> : <Button kind="primary" disabled={busy} onClick={()=>{ if (!composing() && generation.current === renderedGeneration) setConfirm(Symbol()); }}>Submit reviewed report</Button>}
      </section>}
    </>}
    <Button disabled={busy} onClick={close}>Back to timeline</Button>
  </section>;
}
