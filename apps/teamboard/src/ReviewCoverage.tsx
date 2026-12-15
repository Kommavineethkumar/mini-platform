import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Person, Task } from "./core";
import type { BoardApi, CoverageOffer, CoverageSubmission, TaskReview } from "./portal";
import type { CoverageReceiptStore } from "./coveragePending";

type Props = {
  task: Task; meId: string; workflow: string; reviewColumn: string; people: Person[];
  controls: NonNullable<BoardApi["reviewCoverage"]>;
  readTask: NonNullable<BoardApi["readTaskReview"]>;
  writable: boolean; defaultReviewer?: string; manage?: boolean;
  receiptStore?: CoverageReceiptStore | null; enabled?: boolean;
};
type Preview = TaskReview & { reviewedRevision: string };

export function ReviewCoverage({ task, meId, workflow, reviewColumn, people, controls, readTask, writable, defaultReviewer,
  manage = false, receiptStore, enabled = true }: Props) {
  const [available, setAvailable] = useState(false);
  const [availability, setAvailability] = useState<"idle" | "failed" | "retrying">("idle");
  const retryAvailability = useRef<(control: HTMLButtonElement) => void>();
  const retryFocus = useRef<{ control: HTMLButtonElement; offer: CoverageOffer }>();
  const openOfferControl = useRef<HTMLButtonElement>(null);
  const [recipientId, setRecipientId] = useState("");
  const currentRecipientId = useRef("");
  const [uncertainSend, setUncertainSend] = useState<CoverageSubmission>();
  const [missingCheck, setMissingCheck] = useState(false);
  const [receiptReady, setReceiptReady] = useState(!receiptStore);
  const [receiptError, setReceiptError] = useState("");
  const retryReceipt = useRef<() => void>();
  const [offer, setOffer] = useState<CoverageOffer | null>(null);
  useLayoutEffect(() => {
    const source = retryFocus.current;
    retryFocus.current = undefined;
    const target = openOfferControl.current;
    if (source && source.offer === offer && target && !target.disabled &&
        (document.activeElement === source.control || (!source.control.isConnected && document.activeElement === document.body))) {
      target.focus({ preventScroll: true });
    }
  });
  const [preview, paintPreview] = useState<Preview | null>(null);
  const currentPreview = useRef<Preview | null>(null);
  const setPreview = (value: Preview | null) => { currentPreview.current = value; paintPreview(value); };
  const previewScope = useRef({ writable: writable && enabled });
  useLayoutEffect(() => {
    previewScope.current = { writable: writable && enabled };
    if (!previewScope.current.writable) setPreview(null);
  }, [writable, enabled]);
  const [busy, setBusy] = useState(false);
  const [checkNeeded, paintCheckNeeded] = useState(false);
  const needsCheck = useRef(false);
  const setCheckNeeded = (value: boolean) => { needsCheck.current = value; paintCheckNeeded(value); };
  const decisionGeneration = useRef(0);
  const renderedDecision = decisionGeneration.current;
  const claimDecision = () => {
    if (needsCheck.current || decisionGeneration.current !== renderedDecision) return false;
    decisionGeneration.current++;
    return true;
  };
  const [note, setNote] = useState("");
  const pending = useRef(false);
  const open = useRef(false);
  const taskId = task.id;
  useLayoutEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const matches = (row: CoverageOffer | null): row is CoverageOffer =>
    row !== null && row.taskId === taskId && row.workflowRevision === workflow;
  const addressed = (row: CoverageOffer | null): row is CoverageOffer => matches(row) && row.offeredTo === meId;
  const invalidatedSentOffer = matches(offer) && offer.offeredBy === meId && offer.status === "invalidated";
  const completedSentOffer = matches(offer) && offer.offeredBy === meId && offer.status === "completed";
  const canOffer = enabled && !invalidatedSentOffer && !completedSentOffer && (meId === defaultReviewer || manage);
  const canSend = writable && receiptReady && !receiptError && receiptStore !== null;
  const candidates = people.filter(p => p.id !== meId && p.id !== defaultReviewer && p.role !== "guest");
  const recipient = candidates.find(p => p.id === recipientId);
  const sendScope = useRef({ canSend: false, recipientId: recipient?.id, receiptStore });
  useLayoutEffect(() => {
    sendScope.current = { canSend: canSend && canOffer, recipientId: recipient?.id, receiptStore };
  });
  useEffect(() => {
    if (!receiptStore) return;
    let current = true, reading = false, failed = false;
    setReceiptReady(false);
    setReceiptError("");
    const read = async () => {
      if (!current || !open.current || reading) return;
      reading = true;
      try {
        const saved = await receiptStore.read();
        if (current && open.current) {
          failed = false; setUncertainSend(saved); setReceiptError(""); setReceiptReady(true);
        }
      } catch {
        if (current && open.current) {
          failed = true;
          setReceiptError("Mini could not read the saved review offer check.");
        }
      } finally { reading = false; }
    };
    const retry = () => { if (failed) void read(); };
    retryReceipt.current = retry;
    void read();
    return () => {
      current = false;
      if (retryReceipt.current === retry) retryReceipt.current = undefined;
    };
  }, [receiptStore]);
  useEffect(() => {
    if (!enabled) return;
    let current = true, reading = false, failed = false;
    const load = async (control?: HTMLButtonElement) => {
      if (!current || !open.current || reading) return;
      reading = true; failed = false;
      setAvailability(control ? "retrying" : "idle");
      setAvailable(false); setOffer(null);
      try {
        const reply = await controls.read(taskId);
        if (!current || !open.current) return;
        setAvailability("idle");
        if (!reply) return;
        setAvailable(true);
        if (matches(reply.offer) && (reply.offer.offeredTo === meId || reply.offer.offeredBy === meId || manage)) {
          if (control && document.activeElement === control && reply.offer.offeredTo === meId && reply.offer.status === "offered") {
            retryFocus.current = { control, offer: reply.offer };
          }
          setOffer(reply.offer);
        }
      } catch {
        if (current && open.current) { failed = true; setAvailability("failed"); }
      } finally { reading = false; }
    };
    const retry = (control: HTMLButtonElement) => { if (failed) void load(control); };
    retryAvailability.current = retry;
    void load();
    return () => {
      current = false;
      retryFocus.current = undefined;
      if (retryAvailability.current === retry) retryAvailability.current = undefined;
    };
  }, [controls, taskId, meId, workflow, manage, enabled]);

  const run = async (work: () => Promise<void>) => {
    if (pending.current || !open.current) return;
    pending.current = true;
    setBusy(true);
    try { await work(); } finally {
      pending.current = false;
      if (open.current) setBusy(false);
    }
  };
  const readExact = async () => {
    if (!matches(offer)) return;
    const row = await controls.exact(taskId, offer.id);
    if (!matches(row) || row.id !== offer.id || row.offeredBy !== offer.offeredBy || row.offeredTo !== offer.offeredTo) throw new Error("Offer changed.");
    return row;
  };
  const loadPreview = async (scope = previewScope.current) => {
    if (!scope.writable || previewScope.current !== scope) return;
    const fresh = await readTask(taskId);
    if (!open.current || previewScope.current !== scope) return;
    const { reviewedRevision, task: saved } = fresh;
    if (saved.id !== taskId || saved.projectId !== task.projectId || saved.column !== reviewColumn
        || typeof reviewedRevision !== "string" || !/^[a-f0-9]{64}$/.test(reviewedRevision)) {
      setNote("Portal could not confirm the saved task. Reopen it and try again.");
      return;
    }
    setPreview({ ...fresh, reviewedRevision });
  };
  const reviewOffer = () => void run(async () => {
    const scope = previewScope.current;
    if (!scope.writable) return;
    setNote("");
    try {
      const current = await readExact();
      if (!open.current || !current || !addressed(current) || previewScope.current !== scope) return;
      setOffer(current);
      if (current.status === "offered") await loadPreview(scope);
    } catch {
      if (open.current) setNote("Could not open the exact review offer. Reopen the task to try again.");
    }
  });
  const prepareSend = () => void run(async () => {
    if (!canSend || !canOffer || !recipient || recipient.id !== currentRecipientId.current || uncertainSend) return;
    setNote("");
    try { await loadPreview(); } catch {
      if (open.current) setNote("Could not open the saved task. Reopen it before sending an offer.");
    }
  });
  const send = () => void run(async () => {
    if (!canSend || !canOffer || !recipient || recipient.id !== currentRecipientId.current || !preview || preview !== currentPreview.current || uncertainSend) return;
    const body = { toUserId:recipient.id, workflowRevision:workflow,
      reviewedTaskRevision:preview.reviewedRevision, requestId:crypto.randomUUID() };
    setPreview(null);
    setNote("");
    if (receiptStore) {
      try {
        if (!await receiptStore.save(body)) {
          const existing = await receiptStore.read();
          if (open.current) {
            setUncertainSend(existing);
            setNote(existing ? "A review offer check is already saved. Check it before sending again."
              : "Mini could not save the review offer check. Nothing was sent.");
          }
          return;
        }
      } catch {
        if (open.current) setNote("Mini could not save the review offer check. Nothing was sent.");
        return;
      }
    }
    const current = sendScope.current;
    if (!open.current || !current.canSend || current.recipientId !== body.toUserId || current.receiptStore !== receiptStore) {
      // The POST has not started. Clear only the unused reservation, even if the sheet has already closed.
      let pendingCheck: CoverageSubmission | undefined;
      try {
        if (receiptStore && !await receiptStore.clear(body) && open.current) pendingCheck = await receiptStore.read();
      } catch { pendingCheck = body; }
      if (open.current) {
        if (sendScope.current.receiptStore === receiptStore) setUncertainSend(pendingCheck);
        setNote("The task or your ability to send changed. Nothing was sent.");
      }
      return;
    }
    try {
      const row = await controls.offer(taskId, body);
      if (!open.current) return;
      if (!matches(row) || row.offeredBy !== meId || row.offeredTo !== recipient.id
          || (row.status !== "offered" && row.status !== "accepted")) throw new Error("Offer not confirmed.");
      if (!await clearReceipt(body)) throw new Error("Saved check changed.");
      if (open.current) setOffer(row);
    } catch {
      if (open.current) {
        setUncertainSend(body);
        setNote("Could not confirm the send. Check the exact offer without sending again.");
      }
    }
  });
  const clearReceipt = async (entry: CoverageSubmission) => !receiptStore
    || await receiptStore.clear(entry) || await receiptStore.read() === undefined;
  const checkSend = (dismiss = false) => void run(async () => {
    if (!uncertainSend || (dismiss && !missingCheck)) return;
    setMissingCheck(false);
    try {
      const row = await controls.checkSent(taskId, meId, uncertainSend);
      if (!open.current) return;
      if (row === null) {
        if (!dismiss) {
          setMissingCheck(true);
          setNote("Portal has no record of this request yet. Dismissing stops this device from checking; it cannot stop an offer still on its way.");
          return;
        }
        if (!receiptStore || !await receiptStore.clear(uncertainSend)) {
          const saved = await receiptStore?.read();
          if (!open.current) return;
          setUncertainSend(saved);
          setNote("The saved check changed. No offer was sent or cancelled.");
          return;
        }
        if (!open.current) return;
        setUncertainSend(undefined);
        setNote("Local check dismissed. No offer was sent or cancelled.");
        return;
      }
      if (!await clearReceipt(uncertainSend)) throw new Error("Saved check changed.");
      if (!open.current) return;
      setOffer(row);
      setUncertainSend(undefined);
      setNote(row.status === "offered" || row.status === "accepted"
        ? "Portal confirmed this sent offer. Nothing was sent again."
        : `This sent offer was ${row.status}. Nothing was sent again.`);
    } catch {
      if (open.current) setNote("Could not confirm this exact sent offer. Nothing was sent again.");
    }
  });
  const withdraw = () => void run(async () => {
    if (!matches(offer) || !writable || !(offer.offeredBy === meId || manage) || offer.offeredTo === meId || !claimDecision()) return;
    setNote("");
    try {
      const row = await controls.withdraw(taskId, offer.id);
      if (!open.current) return;
      if (!matches(row) || row.id !== offer.id || row.status !== "withdrawn") throw new Error("Withdrawal not confirmed.");
      setOffer(row);
    } catch {
      if (open.current) {
        setCheckNeeded(true);
        setNote("Could not confirm withdrawal. Check the exact offer before trying again.");
      }
    }
  });
  const decide = (action: "accept" | "decline") => void run(async () => {
    if (!addressed(offer) || offer.status !== "offered" || !previewScope.current.writable) return;
    if ((action === "accept" && (!preview || preview !== currentPreview.current)) || !claimDecision()) return;
    setNote("");
    setPreview(null);
    try {
      const row = action === "accept" && preview
        ? await controls.accept(taskId, offer.id, preview.reviewedRevision)
        : await controls.decline(taskId, offer.id);
      if (!open.current) return;
      if (!addressed(row) || row.id !== offer.id || row.status === "offered") throw new Error("Offer changed.");
      setOffer(row);
    } catch {
      if (open.current) {
        setCheckNeeded(true);
        setNote("Could not confirm the decision. Check the offer before trying again.");
      }
    }
  });
  const check = () => void run(async () => {
    try {
      const current = await readExact();
      if (!open.current || !current) return;
      // An accepted offer cannot become an undecided or declined offer again.
      if (offer?.status === "accepted" && (offer.offeredBy === meId || offer.offeredTo === meId) &&
          (current.status === "offered" || current.status === "declined"))
        throw new Error("A newer acceptance was already confirmed.");
      decisionGeneration.current++;
      setOffer(current);
      setCheckNeeded(false);
      setNote(current.status === "offered" && addressed(current) ? "No decision recorded. Reopen the offer before accepting." : "");
    } catch {
      if (open.current) setNote("Could not check this offer. It may have changed or you may no longer have access.");
    }
  });

  const savedPreview = preview && <section aria-label="Saved task preview">
    <p><strong>{preview.task.title}</strong></p>
    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{preview.task.notes || "No saved notes."}</p>
    {preview.completionReference?.availability === "current"
      ? <p>Linked review: {preview.completionReference.item.title} (#{preview.completionReference.item.number})</p>
      : preview.completionReference && <p>Linked review is unavailable.</p>}
  </section>;

  const receiptProblem = receiptError && <>
    <p role="alert">{receiptError}</p>
    <Button size="sm" onClick={() => retryReceipt.current?.()}>Retry saved offer check</Button>
  </>;
  if (uncertainSend || !enabled) {
    if (!uncertainSend && !note && !receiptError) return null;
    return <section class="decision-panel" aria-label="Saved review offer check">
      {receiptProblem}
      {note && <p class="muted" role="status">{note}</p>}
      {uncertainSend && <>
        <p>Check the review offer saved on this device without sending it again.</p>
        <Button size="sm" disabled={busy} onClick={() => checkSend()}>Check sent offer</Button>
        {missingCheck && receiptStore &&
          <Button size="sm" disabled={busy} onClick={() => checkSend(true)}>Dismiss local check</Button>}
      </>}
    </section>;
  }
  if (availability !== "idle") return <section class="decision-panel" aria-label="Review coverage">
    {availability === "retrying"
      ? <p role="status">Checking review coverage…</p>
      : <p role="alert">Could not check review coverage. Nothing was changed.</p>}
    <button type="button" class="btn sm" aria-disabled={availability === "retrying" || undefined}
      onClick={event => retryAvailability.current?.(event.currentTarget)}>Retry review coverage</button>
  </section>;
  if (invalidatedSentOffer) return <section class="decision-panel" aria-label="Review coverage">
    <p role="status">This review offer is no longer valid. Reopen the current task before offering coverage again.</p>
  </section>;
  if (!matches(offer) || offer.offeredTo !== meId) {
    if (!available || (!canOffer && !matches(offer))) return null;
    const activeOffer = matches(offer) && (offer.status === "offered" || offer.status === "accepted") ? offer : null;
    const named = people.find(p => p.id === activeOffer?.offeredTo);
    const awaiting = (activeOffer?.status === "offered");
    const declined = matches(offer) && offer.status === "declined" && (offer.offeredBy === meId || manage)
      ? people.find(p => p.id === offer.offeredTo)?.name ?? "The teammate" : null;
    return <section class="decision-panel" aria-label="Send review coverage">
      {note && <p class="muted" role="status">{note}</p>}
      {receiptProblem}
      {receiptStore === null && canOffer && <p>Mini cannot save review offer checks for this task here.</p>}
      {declined && <p role="status">{declined} declined this review offer.</p>}
      {completedSentOffer && <p role="status">This review has been completed.</p>}
      {offer?.status === "expired" && offer.offeredBy === meId && <p role="status">This review offer expired.</p>}
      {offer?.status === "withdrawn" && (offer.offeredBy === meId || (canOffer && candidates.length > 0)) &&
        <p role="status">The review offer was withdrawn.</p>}
      {activeOffer ? <>
        <p role="status">{awaiting ? `Waiting for ${named?.name ?? "the teammate"} to accept this review.`
          : `${named?.name ?? "The teammate"} accepted coverage for this review.`}</p>
        {(awaiting || checkNeeded || activeOffer.offeredBy === meId) &&
          <Button size="sm" disabled={busy} onClick={check}>Check review offer</Button>}
        {!checkNeeded && (activeOffer.offeredBy === meId || manage) &&
          <Button size="sm" disabled={busy || !writable} onClick={withdraw}>Withdraw offer</Button>}
      </> : canOffer && candidates.length > 0 && <>
          <label>Cover this review
            <select class="inp" value={recipientId} disabled={busy || !canSend} onChange={e => {
              if (!open.current || pending.current) return;
              currentRecipientId.current = e.currentTarget.value;
              setRecipientId(currentRecipientId.current); setPreview(null); setNote("");
            }}>
              <option value="">Choose a teammate</option>
              {candidates.map(p => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}
            </select>
          </label>
          {recipient && (preview ? <>
            {savedPreview}
            <p>Send this saved task for review to <strong>{recipient.name}</strong> ({recipient.email}). They must accept before they can cover it.</p>
            <Button size="sm" kind="primary" disabled={busy || !canSend} onClick={send}>Send review offer</Button>
          </> : <Button size="sm" disabled={busy || !canSend} onClick={prepareSend}>Preview review offer</Button>)}
        </>}
    </section>;
  }

  const sender = people.find(p => p.id === offer.offeredBy)?.name ?? "A teammate";
  return <section class="decision-panel" aria-label="Review coverage">
    <p role="status">{offer.status === "offered" ? `${sender} asked you to cover this review.`
      : offer.status === "accepted" ? "You accepted this review. The task is still in Review."
      : offer.status === "declined" ? "You declined this review."
      : offer.status === "completed" ? "This review has been completed."
      : offer.status === "withdrawn" ? "This review offer was withdrawn."
      : offer.status === "expired" ? "This review offer expired."
      : "This offer is no longer active."}</p>
    {offer.status === "accepted" && <Button size="sm" disabled={busy} onClick={check}>Check review offer</Button>}
    {preview && !checkNeeded && offer.status === "offered" && <>
      {savedPreview}
      <p>Accepting assigns you this review. It does not mark the task done.</p>
    </>}
    {offer.status === "offered" && (checkNeeded
      ? <Button size="sm" disabled={busy} onClick={check}>Check review offer</Button>
      : <>
          {preview ? <Button size="sm" kind="primary" disabled={busy || !writable} onClick={() => decide("accept")}>Accept review</Button>
            : <button type="button" class="btn sm" ref={openOfferControl} disabled={busy || !writable} onClick={reviewOffer}>Open review offer</button>}
          <Button size="sm" disabled={busy || !writable} onClick={() => decide("decline")}>Decline review</Button>
        </>)}
    {note && <p class="muted" role="status">{note}</p>}
  </section>;
}
