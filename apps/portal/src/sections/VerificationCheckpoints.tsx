import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, Select } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { getAccount } from "../portal";
import { fmtTime } from "../util";

const OUTCOMES = { passed: "Passed", failed: "Failed", unconfirmed: "Not confirmed" } as const;
type Outcome = keyof typeof OUTCOMES;
type Person = { id: string; name: string };
type Revision = { number: number; binding: string };
type Checkpoint = { id: string; revision: number; outcome: Outcome; state: "awaiting_review" | "reviewed";
  reportedBy: Person; reportedAt: number; scope: "not_reported"; portalObservedRun: false;
  review: { by: Person; at: number; stoodIn: boolean } | null };
type Snapshot = { acceptedRevision: Revision | null; canPropose: boolean; canReview: boolean; checkpoints: Checkpoint[] };
type Pending = { kind: "proposal" | "review"; id: string; revision: Revision; outcome: Outcome };
type Confirmed = { action: Pending; record: Checkpoint };
type Envelope = { workOrderId?: string; binding?: string; requestId?: string; checkpoint?: Checkpoint };
const BAD_RECEIPT = "Portal did not confirm this exact verification.";
const goodId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const outcome = (value: unknown): value is Outcome => value === "passed" || value === "failed" || value === "unconfirmed";
const person = (value: Person | undefined) => goodId(value?.id) && typeof value?.name === "string";
const sameRevision = (a: Revision, b: Revision | null | undefined) => a.number === b?.number && a.binding === b.binding;
const accepted = (value: Revision | null | undefined) =>
  !!value && Number.isSafeInteger(value.number) && value.number > 0 && /^[a-f0-9]{64}$/.test(value.binding);
function valid(row: Checkpoint | undefined): row is Checkpoint {
  return !!row && goodId(row.id) && Number.isSafeInteger(row.revision) && row.revision > 0 && outcome(row.outcome)
    && person(row.reportedBy) && Number.isFinite(row.reportedAt) && row.scope === "not_reported" && row.portalObservedRun === false
    && (row.state === "awaiting_review" ? row.review === null : row.state === "reviewed" && row.review != null
      && person(row.review.by) && Number.isFinite(row.review.at) && typeof row.review.stoodIn === "boolean");
}
const path = (order: string) => `/work-orders/${encodeURIComponent(order)}/verification-checkpoints`;
const scope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);

function privateVerificationReceipt(account: string, viewer: string, order: string, hostScope: string, workspace: string) {
  const key = () => crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account, viewer, order, hostScope])))
    .then(bytes => `verification-receipt:v1:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")}`);
  return {
    async read(): Promise<Pending | undefined> {
      const raw = await mini.kv.get<Partial<Pending>>(await key(), workspace);
      if (raw == null) return undefined;
      if ((raw.kind !== "proposal" && raw.kind !== "review") || !goodId(raw.id) || !outcome(raw.outcome)
        || !raw.revision || !accepted(raw.revision)) throw new Error("The saved verification receipt could not be opened.");
      return { kind: raw.kind, id: raw.id, revision: { number: raw.revision.number, binding: raw.revision.binding }, outcome: raw.outcome };
    },
    async exchange(expected: Pending | undefined, next: Pending | undefined) {
      return await mini.kv.compareExchange?.(await key(), expected, next, workspace) === true;
    },
  };
}

export function VerificationCheckpoints({ account, order, viewer, onClose }: {
  account: string; order: string; viewer?: string; onClose: () => void;
}) {
  const startScope = useRef(scope()).current;
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const store = viewer && hostWorkspace ? privateVerificationReceipt(account, viewer, order, startScope, hostWorkspace) : undefined;
  const active = useRef(true);
  const running = useRef(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [working, setWorking] = useState(false);
  const [invalid, invalidate] = useState(false);
  const [outcomeDraft, paintOutcome] = useState<{ revision: Revision; outcome: Outcome }>();
  const currentOutcome = useRef<typeof outcomeDraft>();
  const pick = (draft?: typeof outcomeDraft) => { currentOutcome.current = draft; paintOutcome(draft); };
  const [proposalReview, paintProposalReview] = useState<symbol | null>(null);
  const liveProposalReview = useRef<symbol | null>(null);
  const setProposalReview = (open: boolean) => {
    liveProposalReview.current = open ? Symbol() : null;
    paintProposalReview(liveProposalReview.current);
  };
  const [selectedReview, paintSelectedReview] = useState<Pending>();
  const liveSelectedReview = useRef<Pending>();
  const setSelectedReview = (review?: Pending) => {
    liveSelectedReview.current = review;
    paintSelectedReview(review);
  };
  const [pending, setPending] = useState<Pending>();
  const [cleanup, showCleanup] = useState<Confirmed>();
  const cleanupRef = useRef<Confirmed>();
  const setCleanup = (value?: Confirmed) => { cleanupRef.current = value; showCleanup(value); };
  const [retryAllowed, allowRetry] = useState(false);
  const [dismissAllowed, allowDismiss] = useState(false);

  const current = () => active.current && getAccount() === account && scope() === startScope;
  const req = <T,>(method: string, suffix = "", body?: unknown) => {
    if (!current()) throw new Error("The current Portal workspace changed.");
    return mini.portal.request<T>(account, method, path(order) + suffix, body);
  };
  async function readSnapshot(): Promise<Snapshot> {
    const got = await req<Snapshot>("GET");
    if (!got || (got.acceptedRevision !== null && !accepted(got.acceptedRevision)) || !Array.isArray(got.checkpoints)
      || !got.checkpoints.every(valid)
      || typeof got.canPropose !== "boolean" || typeof got.canReview !== "boolean") throw new Error(BAD_RECEIPT);
    return { ...got, checkpoints: got.checkpoints.filter(row => row.revision === got.acceptedRevision?.number) };
  }
  const showReadSnapshot = (next: Snapshot) => {
    const draft = currentOutcome.current;
    pick(draft && sameRevision(draft.revision, next.acceptedRevision) ? draft : undefined);
    setSnapshot(next);
  };
  async function read() {
    if (!current() || running.current) return;
    running.current = true; setWorking(true); setError("");
    setSelectedReview();
    try {
      if (store) {
        try {
          const saved = await store.read();
          if (!current()) return;
          setPending(saved);
          allowRetry(false); allowDismiss(false);
          setStorageWarning("");
        } catch {
          if (!current()) return;
          setStorageWarning("Mini could not read the local verification receipt. You can view reports, but cannot send a new one until storage is available.");
        }
      }
      const got = await readSnapshot();
      if (current()) { showReadSnapshot(got); setProposalReview(false); setSelectedReview(undefined); }
    } catch (e) {
      if (current()) {
        const failure = toPortalError(e);
        setSnapshot(undefined);
        setError(failure.status === 404 ? "Verifications are unavailable for this work order or Portal version." : failure.message);
      }
    } finally { running.current = false; if (current()) setWorking(false); }
  }
  useEffect(() => {
    active.current = true;
    const off = mini.on?.("context", () => {
      if (!current()) { active.current = false; setSelectedReview(); setSnapshot(undefined); invalidate(true); }
    });
    void read();
    return () => { active.current = false; off?.(); };
  }, []);

  const finish = (action: Pending, record: Checkpoint, next?: Pending) => {
    setSnapshot(old => old && sameRevision(action.revision, old.acceptedRevision) ? ({
      ...old, checkpoints: [...old.checkpoints.filter(p => p.id !== record.id), record],
    }) : old);
    setPending(next); allowRetry(false); allowDismiss(false); pick(undefined); setProposalReview(false); setSelectedReview(undefined);
    setNotice(action.kind === "review" && record.review?.by.id !== viewer ? "Another reviewer already reviewed this report. Your review was not recorded."
      : action.kind === "review" || record.state === "reviewed" ? "Verification review recorded separately."
      : "Verification report saved; awaiting its own review.");
  };

  async function clearConfirmed(receipt: Confirmed) {
    const { action, record } = receipt;
    let next: Pending | undefined;
    try {
      if (store && !await store.exchange(action, undefined)) {
        next = await store.read();
        if (next && next.kind === action.kind && next.id === action.id && next.outcome === action.outcome &&
            sameRevision(next.revision, action.revision)) throw new Error("Receipt still saved");
      }
    } catch {
      if (current()) {
        setCleanup(receipt);
        setError("Portal confirmed the verification. Mini couldn’t clear this device’s check.");
      }
      return;
    }
    if (current()) { setCleanup(); finish(action, record, next); }
  }

  async function retryCleanup(receipt: Confirmed) {
    if (!current() || running.current || cleanupRef.current !== receipt) return;
    running.current = true; setWorking(true); setError("");
    try { await clearConfirmed(receipt); }
    finally { running.current = false; if (current()) setWorking(false); }
  }

  async function perform(action: Pending, mode: "write" | "check") {
    if (!current() || running.current || cleanupRef.current) return;
    const retry = mode === "write" && !!pending;
    const canWrite = (state?: Snapshot) => state?.acceptedRevision?.number === action.revision.number
      && state.acceptedRevision.binding === action.revision.binding
      && (action.kind === "proposal" ? state.canPropose : state.canReview);
    const mayWrite = canWrite(snapshot);
    if (mode === "write" && (!mayWrite || !!storageWarning || (retry && !retryAllowed))) return;
    running.current = true; setWorking(true); setError(""); setNotice(""); allowRetry(false); allowDismiss(false);
    const unresolved = async (message: string) => {
      // The exact receipt can be absent while another session accepts a new revision. Do not offer
      // retry or dismiss based on the list that was current when this panel first opened.
      try {
        const fresh = await readSnapshot();
        if (!current()) return;
        showReadSnapshot(fresh);
        const newer = (fresh.acceptedRevision?.number ?? 0) > action.revision.number;
        setError(newer ? `${message} A newer version is accepted. You can dismiss this check on this device.` : message);
        allowRetry(canWrite(fresh));
        allowDismiss(newer);
      } catch {
        if (current()) setError(`${message} Could not refresh the accepted version. Check again before repeating this request.`);
      }
    };
    const proposal = action.kind === "proposal";
    const revision = action.revision;
    try {
      if (mode === "write") {
        let saved = false;
        try { saved = !!store && await store.exchange(retry ? action : undefined, action); } catch { /* Do not send without an exact saved receipt. */ }
        if (!current()) return;
        if (!saved) {
          const existing = await store?.read().catch(() => undefined);
          if (!current()) return;
          if (existing) setPending(existing);
          setError(existing ? "An exact verification receipt is already saved. Check it before sending another."
            : "Mini could not save the verification receipt; nothing was sent. Update Mini if this persists.");
          return;
        }
        setPending(action);
      }
      const got = mode === "check"
        ? await req<Envelope>("GET", proposal ? `/requests/${encodeURIComponent(action.id)}` : `/${encodeURIComponent(action.id)}`)
        : await req<Envelope>("POST", proposal ? "" : `/${encodeURIComponent(action.id)}/approve`,
          proposal ? { binding: revision.binding, requestId: action.id, outcome: action.outcome } : { binding: revision.binding });
      const record = got?.checkpoint;
      if (!valid(record) || record.revision !== revision.number || record.outcome !== action.outcome
        || (proposal ? !!viewer && record.reportedBy.id !== viewer : record.id !== action.id)
        || (mode === "check" && (got.workOrderId !== order || got.binding !== revision.binding
          || (proposal && got.requestId !== action.id)))) throw new Error(BAD_RECEIPT);
      if (!current()) return;
      if (!proposal && record.state !== "reviewed") {
        if (mode !== "check") throw new Error(BAD_RECEIPT);
        await unresolved("No review is recorded for this exact report. Nothing was sent again.");
        return;
      }
      await clearConfirmed({ action, record });
    } catch (e) {
      if (current()) {
        const failure = toPortalError(e);
        if (mode === "check" && failure.status === 404) {
          await unresolved("Portal did not find this exact receipt. Nothing was sent again.");
        } else setError(mode === "check" ? failure.message : "Portal did not confirm the action. Check the exact receipt before sending again.");
      }
    } finally { running.current = false; if (current()) setWorking(false); }
  }

  async function dismiss(action: Pending) {
    if (!store || !current() || running.current || !dismissAllowed || storageWarning
      || (snapshot?.acceptedRevision?.number ?? 0) <= action.revision.number) return;
    running.current = true; setWorking(true); allowDismiss(false); setError("");
    try {
      if (!await store.exchange(action, undefined)) {
        if (current()) setError("The local receipt changed. Reopen this work order to check the saved action.");
        return;
      }
      if (current()) {
        setPending(undefined); pick(undefined); setProposalReview(false); setSelectedReview(undefined);
        setNotice("Stopped checking the older version on this device. Nothing was sent to Portal.");
      }
    } catch {
      if (current()) setError("Mini could not dismiss the local receipt. Nothing was sent to Portal.");
    } finally { running.current = false; if (current()) setWorking(false); }
  }

  const revision = snapshot?.acceptedRevision;
  const picked = outcomeDraft && sameRevision(outcomeDraft.revision, revision) ? outcomeDraft.outcome : "";
  return <section aria-label="Verification checkpoints">
    <h4>Verification checkpoints</h4>
    <Button size="sm" disabled={working} onClick={() => { if (!running.current) { active.current = false; onClose(); } }}>Back to the timeline</Button>
    {invalid || !current() ? <p role="alert">The Portal workspace changed. Reopen the work order.</p> : <>
      {working && <p role="status">{cleanup ? "Clearing this device’s check…" : "Checking with Portal…"}</p>}
      {error && <p role="alert">{error}</p>}
      {storageWarning && <p role="alert">{storageWarning}</p>}
      {notice && <p role="status">{notice}</p>}
      {cleanup && <Button size="sm" disabled={working} onClick={() => void retryCleanup(cleanup)}>Retry local cleanup</Button>}
      {pending && !cleanup && <>
        <p>Mini could not tell whether your last answer for version {pending.revision.number} was sent. Checking does not send it again.</p>
        <Button size="sm" disabled={working} onClick={() => void perform(pending, "check")}>Check whether it was sent</Button>
        {retryAllowed && !storageWarning && <Button size="sm" disabled={working} onClick={() => void perform(pending, "write")}>Send the same request again</Button>}
        {dismissAllowed && !storageWarning && <>
          <p>This will not change anything saved in Portal.</p>
          <Button size="sm" disabled={working} onClick={() => void dismiss(pending)}>Stop checking version {pending.revision.number}</Button>
        </>}
      </>}
      {!snapshot && error && !pending && <Button size="sm" disabled={working} onClick={() => void read()}>Retry verification list</Button>}
      {snapshot && !revision && <p>No accepted version can receive a verification report.</p>}
      {snapshot && revision && <>
        <p>Accepted version {revision.number}. These later reports do not change the original approval. Portal did not observe the run or which checks were repeated.</p>
        {snapshot.checkpoints.length === 0 && <p>No verification reports are visible yet.</p>}
        <ul class="portal-list" aria-label="Verification reports">
          {snapshot.checkpoints.map(row => <li key={row.id}>
            <strong>{OUTCOMES[row.outcome]}</strong>{" "}
            <Pill kind="neutral">{row.state === "reviewed" ? "Reviewed separately" : "Awaiting review"}</Pill>
            <p class="muted">Team report by {row.reportedBy.name} · {fmtTime(row.reportedAt)}</p>
            {row.review && <p>Reviewed by {row.review.by.name}. This does not approve the delivery again.</p>}
            {viewer && row.reportedBy.id !== viewer && row.state === "awaiting_review" && snapshot.canReview && !pending && !storageWarning &&
              (selectedReview?.id === row.id ? <>
                <p>Record your review of this {OUTCOMES[row.outcome].toLowerCase()} outcome for version {revision.number}? Both teams will be able to see it.</p>
                <Button size="sm" disabled={working} onClick={() => { if (liveSelectedReview.current === selectedReview) setSelectedReview(); }}>Cancel review</Button>
                <Button size="sm" kind="primary" disabled={working} onClick={() => {
                  if (liveSelectedReview.current === selectedReview) void perform(selectedReview, "write");
                }}>Record review</Button>
              </> : <Button size="sm" disabled={working || !!proposalReview} onClick={() => {
                if (current() && !running.current) setSelectedReview({ kind: "review", id: row.id, revision, outcome: row.outcome });
              }}>Review reported verification</Button>)}
          </li>)}
        </ul>
        {viewer && snapshot.canPropose && !storageWarning && !pending && !selectedReview && <>
          <Select label="Reported verification outcome" value={picked} disabled={working || !!proposalReview}
            options={[{ value: "", label: "Choose an outcome" }, ...Object.entries(OUTCOMES).map(([value, label]) => ({ value, label }))]}
            onChange={value => {
              if (current() && !running.current && !liveProposalReview.current) {
                pick(outcome(value) ? { revision, outcome: value } : undefined);
              }
            }} />
          {proposalReview && picked ? <>
            <p>Report {OUTCOMES[picked].toLowerCase()} for version {revision.number}? This shares only the outcome with its reviewer.</p>
            <Button size="sm" disabled={working} onClick={() => setProposalReview(false)}>Cancel report</Button>
            <Button size="sm" kind="primary" disabled={working} onClick={() => {
              if (liveProposalReview.current !== proposalReview || running.current || !current()) return;
              void perform({ kind: "proposal", id: crypto.randomUUID(), revision, outcome: picked }, "write");
            }}>Send for review</Button>
          </> : <Button size="sm" disabled={working || !picked} onClick={() => {
            if (current() && !running.current && !liveProposalReview.current &&
                currentOutcome.current && sameRevision(currentOutcome.current.revision, revision)) {
              setProposalReview(true);
            }
          }}>Review verification report</Button>}
        </>}
      </>}
      {snapshot && !pending && <Button size="sm" disabled={working} onClick={() => void read()}>Refresh verifications</Button>}
    </>}
  </section>;
}
