import { Button, ErrorNote, Field, Section } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PlaybookRevision } from "../core/playbooks";
import type { PlaybookActions, SharedPlaybookSelection } from "./controllerPlaybooks";
import { fixtureCheckId, FixtureCheckChangedError, type FixtureRehearsal, type FixtureRunReceipt } from "./playbookFixtureRehearsal";

type FixtureReview = { input: string; result: Awaited<ReturnType<FixtureRehearsal["preview"]>> };
const validInput = (input: string) => /^[a-z][a-z0-9-]{0,31}$/.test(input);

export function SharedActionRehearsal({ actions, shared, revision }: {
  actions: Pick<PlaybookActions, "fixtureRehearsal">; shared: SharedPlaybookSelection; revision: PlaybookRevision;
}) {
  const api = useMemo(() => actions.fixtureRehearsal(shared, revision), [actions, shared, revision]);
  if (!api) return <p>This Mini can display the action pin but cannot rehearse this contract.</p>;
  const pin = revision.sharedAction;
  const key = JSON.stringify([shared.target.key, shared.target.account, shared.target.projectId, shared.target.author,
    shared.entry.publisherId, revision.id, revision.revision, revision.hash, pin?.ownerTeamId, pin?.actionId, pin?.revision, pin?.contractHash]);
  return <Rehearsal key={key} api={api} actionRevision={pin?.revision} />;
}

function Rehearsal({ api, actionRevision }: { api: FixtureRehearsal; actionRevision: number | undefined }) {
  const [input, setInput] = useState("");
  const draft = useRef({ input: "" });
  const [review, showReview] = useState<FixtureReview>();
  const readyReview = useRef<FixtureReview>();
  const setReview = (value?: FixtureReview) => {
    readyReview.current = value;
    showReview(value);
  };
  const [result, setResult] = useState<FixtureRunReceipt>();
  const [pendingId, setPendingId] = useState<string>();
  const [ready, showReady] = useState(false);
  const statusKnown = useRef(false);
  const setReady = (known: boolean) => {
    statusKnown.current = known;
    showReady(known);
  };
  const [statusAttempt, retryStatus] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resultCheck, setResultCheck] = useState<"checking" | "missing">();
  const missing = resultCheck === "missing";
  const [discard, showDiscard] = useState<symbol>();
  const discardReview = useRef<symbol>();
  const setDiscard = (review?: symbol) => {
    discardReview.current = review;
    showDiscard(review);
  };
  const [error, setError] = useState<string>();
  const active = useRef(false);
  const running = useRef(false);
  const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

  useEffect(() => {
    active.current = true;
    let live = true;
    setReady(false);
    setError(undefined);
    api.pending().then(saved => {
      if (live) { setPendingId(saved && fixtureCheckId(saved.requestId)); setReady(true); }
    }, e => { if (live) setError(errorText(e)); });
    return () => { live = false; active.current = false; };
  }, [api, statusAttempt]);

  const perform = async (task: () => Promise<void>) => {
    if (running.current || !active.current || !statusKnown.current) return;
    running.current = true; setBusy(true); setError(undefined);
    try { await task(); }
    catch (e) {
      if (active.current) {
        if (e instanceof FixtureCheckChangedError) {
          setPendingId(undefined); setResultCheck(undefined); setDiscard(); setReady(false);
        }
        setError(errorText(e));
      }
    }
    finally { running.current = false; if (active.current) setBusy(false); }
  };

  return <Section title="Rehearse the pinned action" sub="Reads one synthetic record. It does not run a model or start the playbook.">
    <ErrorNote error={error} />
    {!ready && (error
      ? <Button size="sm" onClick={() => { setError(undefined); retryStatus((n) => n + 1); }}>Retry rehearsal status</Button>
      : <p role="status">Checking for a previous rehearsal…</p>)}
    {result && <p role="status">Action revision {result.revision} · {api.contract.output}: {result.value} · rehearsal {result.runId}</p>}
    {ready && (pendingId ? <>
      <p>Check the previous rehearsal before submitting another. Checking does not run the action again.</p>
      <Button size="sm" disabled={busy} onClick={() => void perform(async () => {
        setDiscard();
        setResultCheck("checking");
        try {
          const saved = await api.check(pendingId);
          if (!active.current) return;
          if (saved) { setPendingId(undefined); setResultCheck(undefined); setResult(saved); }
          else setResultCheck("missing");
        } catch (e) {
          if (active.current) setResultCheck(undefined);
          throw e;
        }
      })}>Check rehearsal result</Button>
      {resultCheck === "checking" ? <p role="status">Checking the rehearsal result…</p>
        : missing && <p role="status">No result is recorded yet. The original confirmation could still arrive.</p>}
      {missing && !discard && <Button size="sm" disabled={busy} onClick={() => setDiscard(Symbol())}>Dismiss local check</Button>}
      {discard && <>
        <p>This only removes the check from this device. It does not cancel the original confirmation.</p>
        <Button size="sm" disabled={busy} onClick={() => { if (discardReview.current === discard) setDiscard(); }}>Keep checking</Button>
        <Button size="sm" disabled={busy} onClick={() => void perform(async () => {
          if (discardReview.current !== discard) return;
          setDiscard();
          const saved = await api.dismiss(pendingId);
          if (active.current) {
            setPendingId(undefined); setResultCheck(undefined);
            if (saved) setResult(saved);
          }
        })}>Confirm local dismissal</Button>
      </>}
    </> : <>
      <Field label="Synthetic record ID" placeholder="example-service" disabled={busy} value={input} onInput={value => {
        draft.current = { input: value };
        setInput(value); setReview(undefined); setResult(undefined);
      }} />
      <Button size="sm" disabled={busy || !validInput(input)} onClick={() => void perform(async () => {
        const requested = draft.current;
        if (!validInput(requested.input)) return;
        setReview(undefined); setResult(undefined);
        try {
          const result = await api.preview(requested.input);
          if (active.current && draft.current === requested) setReview({ input: requested.input, result });
        } catch (e) { if (draft.current === requested) throw e; }
      })}>Review fixture read</Button>
      {review && <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} aria-label="Review exact fixture read">
        <p>Revision {actionRevision} will read <strong>{review.input}</strong> ({api.contract.input}).</p>
        <p>Approve only {api.contract.scope} for this rehearsal. This does not grant access to any other tool or run.</p>
        <Button size="sm" kind="primary" disabled={busy} onClick={() => void perform(async () => {
          if (readyReview.current !== review) return;
          setReview(undefined);
          try {
            const outcome = await api.run(review.result);
            if (active.current) setResult(outcome);
          } catch (e) {
            if (active.current) {
              try {
                const saved = await api.pending();
                if (active.current) setPendingId(saved && fixtureCheckId(saved.requestId));
              } catch {
                if (active.current) setReady(false);
                throw new Error("Mini could not confirm the rehearsal or read its saved check. Retry the status check before preparing another.");
              }
            }
            throw e;
          }
        })}>Approve and rehearse</Button>
      </fieldset>}
    </>)}
  </Section>;
}
