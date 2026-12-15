import { Button, Select } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GraphProgressObservation } from "../core/task-graph";
import type { Controller } from "./controller";
import { copyText } from "./copy";
import { RevokeAgentProgressAccess } from "./RevokeAgentProgressAccess";

export type ProgressRecipient = {userId: string; name: string; email: string; role: string};

/** The confirmed receipt is separate from the private status preview that led to it. */
export function SavedGraphProgressReceipt({ c, checkpointId, current }: { c: Controller; checkpointId: string; current: () => boolean }) {
  const [copyResult, setCopyResult] = useState("");
  const instructions = `In Mini Agent, open Plan, enter ${checkpointId}, and choose Check saved status.`;
  const active = () => current() && c.canPreviewTaskGraphProgress();
  return <section aria-label="Saved progress handoff">
    <RevokeAgentProgressAccess key={checkpointId} c={c} checkpointId={checkpointId} current={current}>
      <p role="status">Portal confirmed the exact saved progress.</p>
      <p>{instructions}</p>
      <Button size="sm" onClick={() => void copyText(instructions, active).then(ok => {
        if (active()) setCopyResult(ok ? "Checkpoint instructions copied." : "Select the checkpoint instructions to copy them.");
      })}>Copy checkpoint instructions</Button>
      {copyResult && <p role="status">{copyResult}</p>}
    </RevokeAgentProgressAccess>
  </section>;
}

export function GraphProgressSenderReview({ c, snapshot, onReceipt }: {
  c: Controller; snapshot?: GraphProgressObservation; onReceipt?: (checkpointId: string) => void;
}) {
  const [people, setPeople] = useState<ProgressRecipient[]>();
  const [to, paintTo] = useState("");
  const currentRecipient = useRef("");
  const setTo = (id: string) => { currentRecipient.current = id; paintTo(id); };
  type Review = { recipient: ProgressRecipient; snapshot: GraphProgressObservation };
  const [reviewed, paintReviewed] = useState<Review>();
  const currentReview = useRef<Review>();
  const setReviewed = (next?: Review) => { currentReview.current = next; paintReviewed(next); };
  const [busy, setBusy] = useState(false);
  const [pendingCheck, setPendingCheck] = useState<"receipt" | "ended">();
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState<boolean>();
  const [checkedEmpty, setCheckedEmpty] = useState(false);
  const [receipt, setReceipt] = useState<string>();
  const [ended, setEnded] = useState<"revoked" | "expired">();
  const sequence = useRef(0);
  const pending = useRef(false);
  const readPending = async (seq: number, retried = false) => {
    try {
      const active = await c.hasPendingAgentProgressSend();
      if (sequence.current === seq && c.canPreviewTaskGraphProgress()) {
        setUnconfirmed(active); setCheckedEmpty(retried && !active); setError("");
      }
    } catch {
      if (sequence.current === seq && c.canPreviewTaskGraphProgress()) setError("Mini could not check for an earlier send. Nothing new was sent.");
    }
  };
  const retryPending = async (shown: number) => {
    if (sequence.current !== shown || pending.current || !c.canPreviewTaskGraphProgress()) return;
    const seq = ++sequence.current;
    pending.current = true;
    setBusy(true);
    await readPending(seq, true);
    if (sequence.current === seq) { pending.current = false; setBusy(false); }
  };
  useLayoutEffect(() => {
    const reset = () => {
      const seq = ++sequence.current;
      pending.current = false;
      setPeople(undefined); setTo(""); setReviewed(undefined); setBusy(false); setError("");
      setReceipt(undefined); setEnded(undefined); setUnconfirmed(undefined); setPendingCheck(undefined); setCheckedEmpty(false);
      if (!c.canPreviewTaskGraphProgress()) return;
      void readPending(seq);
    };
    const off = c.mini.on("context", reset);
    reset();
    return () => { sequence.current++; currentReview.current = undefined; off(); };
  }, [c, snapshot]);
  if (!c.canPreviewTaskGraphProgress()) return null;
  const selected = people?.find(person => person.userId === to);
  const work = async <T,>(read: (active: () => boolean) => Promise<T>, apply: (value: T) => void, check?: typeof pendingCheck) => {
    if (pending.current) return;
    pending.current = true;
    const seq = ++sequence.current;
    setBusy(true); setError(""); setPendingCheck(check); setCheckedEmpty(false);
    try {
      const result = await read(() => sequence.current === seq);
      if (sequence.current === seq && c.canPreviewTaskGraphProgress()) apply(result);
    } catch (reason) {
      if (sequence.current === seq && c.canPreviewTaskGraphProgress()) {
        setReviewed(undefined);
        setError(reason instanceof Error ? reason.message : "Mini could not verify this review.");
        try {
          const active = await c.hasPendingAgentProgressSend();
          if (sequence.current === seq && c.canPreviewTaskGraphProgress()) setUnconfirmed(active);
        } catch { if (sequence.current === seq) setUnconfirmed(undefined); }
      }
    } finally {
      if (sequence.current === seq) { pending.current = false; setBusy(false); setPendingCheck(undefined); }
    }
  };
  const confirmReceipt = (id: string) => {
    setUnconfirmed(false);
    if (onReceipt) onReceipt(id);
    else setReceipt(id);
  };
  const send = (review: Review) => {
    if (snapshot !== review.snapshot || ended || unconfirmed !== false || pending.current || currentReview.current !== review) return;
    currentReview.current = undefined;
    void work(active => c.sendAgentProgress(review.snapshot, review.recipient, active), confirmReceipt);
  };
  const receiptSequence = sequence.current;
  const check = (action: "receipt" | "ended") => {
    if (sequence.current !== receiptSequence || unconfirmed !== true || !c.canPreviewTaskGraphProgress()) return;
    if (action === "receipt") void work(active => c.checkAgentProgressSend(active), confirmReceipt, action);
    else void work(active => c.checkAgentProgressTerminal(active), state => {
      setUnconfirmed(false); setEnded(state);
    }, action);
  };
  if (ended) return <section aria-label="Ended progress share">
    <p role="status">Portal confirmed the progress share was {ended}. Nothing was sent again.</p>
    <p>Preview current progress before starting a new share.</p>
  </section>;
  if (receipt) return <SavedGraphProgressReceipt key={receipt} c={c} checkpointId={receipt} current={() => sequence.current === receiptSequence} />;
  if (unconfirmed === true) return <section aria-label="Pending progress send">
    <p role="status">{pendingCheck === "receipt" ? "Checking the saved progress receipt…"
      : pendingCheck === "ended" ? "Checking whether the progress share ended…"
      : "This send needs checking. Mini won’t send it again."}</p>
    <Button size="sm" disabled={busy} onClick={() => check("receipt")}>Check sent progress</Button>
    <Button size="sm" disabled={busy} onClick={() => check("ended")}>Check if progress share ended</Button>
    {error && <p role="alert">{error}</p>}
  </section>;
  if (unconfirmed === undefined) return error ? <>
    <p role="alert">{error}</p>
    <Button size="sm" disabled={busy} onClick={() => void retryPending(receiptSequence)}>{busy ? "Checking send status…" : "Retry send status"}</Button>
  </> : null;
  const emptyNotice = checkedEmpty ? <p role="status">No pending progress check was found on this device. This doesn’t confirm delivery.</p> : null;
  if (!snapshot) return error ? <p role="alert">{error}</p> : emptyNotice;
  return <div>
    {emptyNotice}
    {reviewed ? <section aria-label="Reviewed progress recipient">
      <p>Review for {reviewed.recipient.name} ({reviewed.recipient.email}).</p>
      <p role="status">{busy ? "Checking the review and waiting for Portal confirmation…" : "This review is local. No progress was sent."}</p>
      <Button size="sm" disabled={busy} onClick={() => { if (!pending.current) setReviewed(undefined); }}>Change recipient</Button>
      <Button size="sm" kind="primary" disabled={busy} onClick={() => send(reviewed)}>Send progress checkpoint</Button>
    </section> : <>
      <Button size="sm" disabled={busy} onClick={() => void work(
        () => { setPeople(undefined); setTo(""); return c.progressRecipients(snapshot); },
        setPeople,
      )}>{busy && !people ? "Checking project teammates…" : people ? "Reload project teammates" : "Choose progress recipient"}</Button>
      {people && (people.length ? <>
        <Select label="Progress recipient" value={to} disabled={busy} onChange={value => { setTo(value); setError(""); }}
          options={[{value: "", label: "Choose a project teammate"},
            ...people.map(p => ({value: p.userId, label: `${p.name} · ${p.email}`}))]} />
        <Button size="sm" disabled={busy || !selected} onClick={() => {
          const recipient = people.find(person => person.userId === currentRecipient.current);
          if (recipient) void work(() => c.reviewProgressRecipient(snapshot, recipient), () => setReviewed({ snapshot, recipient }));
        }}>Review recipient</Button>
      </> : <p role="status">No project teammates are available for this review.</p>)}
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
