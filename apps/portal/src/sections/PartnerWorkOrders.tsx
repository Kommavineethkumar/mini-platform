import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, KV, Section, TextArea } from "@mini/kit";
import { toPortalError } from "../host";
import { confirmDialog, Note } from "../kitx";
import * as api from "../portal";
import { useSession } from "../session";
import { fmtTime } from "../util";
import { PartnerResultAttachment } from "./PartnerResultAttachment";

const EMPTY: api.PartnerWorkTerms = { recipient: "", objective: "", acceptanceCondition: "" };
type CounterAttempt = { requestId: string; digest: string; choice: api.PartnerCounterChoice };
type Pending = { requestId: string; reviewDigest: string; proposal: api.PartnerWorkTerms };

export function PartnerWorkOrders() {
  const s = useSession();
  if (!s.isAdmin && !s.isOperator) return null;
  return <PrivateDrafts key={JSON.stringify([s.account, s.me.user.id, s.org.id])} account={s.account} org={s.org.id} author={s.me.user.id} />;
}

function PrivateDrafts({ account, org, author }: { account: string; org: string; author: string }) {
  const [page, setPage] = useState<api.PartnerWorkDraftPage>();
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [terms, paintTerms] = useState(EMPTY);
  const currentTerms = useRef(terms);
  const setTerms = (next: api.PartnerWorkTerms) => { currentTerms.current = next; paintTerms(next); };
  const [reviewed, setReviewed] = useState<api.PartnerWorkReview>();
  const [pending, setPending] = useState<Pending>();
  const [canRetry, setCanRetry] = useState(false);
  const [opened, setOpened] = useState<api.PartnerWorkDraft>();
  const [history, setHistory] = useState<api.PartnerProposalPage>();
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [historyProblem, setHistoryProblem] = useState<{ message: string; before?: string }>();
  const [sendPreview, showSendPreview] = useState<api.PartnerProposalPreview>();
  const exactSendPreview = useRef<api.PartnerProposalPreview>();
  const setSendPreview = (next: api.PartnerProposalPreview | undefined) => {
    exactSendPreview.current = next;
    showSendPreview(next);
  };
  const [pendingSend, setPendingSend] = useState<string>();
  const [delivery, setDelivery] = useState<api.PartnerProposalReceipt>();
  const [counterReview, setCounterReview] = useState<api.PartnerCounterView>();
  const [counterAttempt, setCounterAttempt] = useState<CounterAttempt>();
  const [resultRequest, setResultRequest] = useState<{ id: string; readOnly: boolean }>();
  const [withdrawalReview, setWithdrawalReview] = useState<api.PartnerWithdrawalPreview>();
  const [withdrawalAttempt, setWithdrawalAttempt] = useState<api.PartnerWithdrawalPreview>();
  const alive = useRef(false);
  const [discardScope] = useState(() => new AbortController());
  const locked = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; discardScope.abort(); }; }, [discardScope]);

  async function refresh(before?: string) {
    setLoading(true);
    try {
      const next = await api.partnerWorkDrafts(account, org, before);
      if (!Array.isArray(next?.drafts)) throw new Error("Portal did not return the private draft list.");
      if (alive.current) setPage(next);
      return true;
    } catch (e) {
      if (!alive.current) return;
      if (!before && api.isMissingRoute(e)) setUnavailable(true);
      else setProblem(toPortalError(e).message);
    } finally { if (alive.current) setLoading(false); }
  }
  async function refreshHistory(before?: string, explicitCheck = false) {
    if (!page) setResultRequest(undefined);
    try {
      const next = explicitCheck ? await api.checkPartnerProposalHistory(account, org, before)
        : await api.partnerProposalHistory(account, org, before);
      if (!Array.isArray(next?.proposals)) throw new Error("Portal did not return proposal history.");
      if (alive.current) { setHistory(next); setHistoryProblem(undefined); setHistoryUnavailable(false); }
    } catch (e) {
      if (!alive.current) return;
      if (!before && !history && api.isMissingRoute(e)) setHistoryUnavailable(true);
      else setHistoryProblem({ message: toPortalError(e).message, before });
    }
  }
  useEffect(() => { void refresh().then(ok => { if (ok && alive.current) void refreshHistory(); }); }, []);
  async function act(fn: () => Promise<unknown>) {
    if (locked.current || !alive.current) return;
    locked.current = true;
    setBusy(true); setNotice(""); setProblem("");
    try { await fn(); }
    catch (e) { if (alive.current) setProblem(toPortalError(e).message); }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  }
  function change(k: keyof api.PartnerWorkTerms, text: string) {
    if (locked.current || pending) return;
    setTerms({ ...currentTerms.current, [k]: text }); setReviewed(undefined); setNotice(""); setProblem("");
  }
  function finish(v: api.PartnerWorkDraft, expected: Pending) {
    if (v.state !== "privateDraft" || v.requestId !== expected.requestId || v.reviewDigest !== expected.reviewDigest) {
      throw new Error("Portal did not confirm the exact draft. Nothing was retried.");
    }
    setOpened(v); setPending(undefined); setCanRetry(false); setReviewed(undefined); setTerms(EMPTY);
    setSendPreview(undefined);
    setNotice("Saved privately. Nothing has been sent.");
  }
  async function checkSave(expected: Pending) {
    setCanRetry(false);
    try {
      const v = await api.openPartnerWork(account, org, expected.requestId);
      if (!alive.current) return;
      finish(v, expected); await refresh();
    } catch (error) {
      if (!alive.current) return;
      const e = toPortalError(error);
      const detail = e.detail as { code?: string } | undefined;
      if (e.status !== 404 || detail?.code !== "partner_draft_missing") throw e;
      setCanRetry(true);
      setNotice("Portal has no saved draft for this attempt. You can retry saving the same reviewed terms.");
    }
  }
  async function saveExact(expected: Pending) {
    setPending(expected); setCanRetry(false);
    try {
      const saved = await api.savePartnerWork(account, org, expected);
      if (!alive.current) return;
      finish(saved, expected); await refresh();
    } catch (error) {
      if (!alive.current) return;
      const e = toPortalError(error);
      if (e.status >= 400 && e.status < 500 && e.status !== 408) {
        setPending(undefined); setReviewed(undefined); throw e;
      }
      setProblem("Portal did not confirm the save. Check the exact draft before trying again.");
    }
  }

  async function reconcileProposal(id: string, receipt: api.PartnerProposalReceipt) {
    if (receipt.requestId !== id || receipt.state !== "proposed") throw new Error("Portal did not confirm this exact proposal.");
    setDelivery(receipt);
    if (opened?.requestId === id) setOpened(undefined);
    setPendingSend(current => current === id ? undefined : current);
    setSendPreview(undefined);
    await Promise.all([refresh(), refreshHistory()]);
  }
  async function confirmSend(p: api.PartnerProposalPreview) {
    if (exactSendPreview.current !== p) return;
    setPendingSend(p.requestId);
    setSendPreview(undefined);
    try {
      const receipt = await api.sendPartnerProposal(account, org, p.requestId, p.sendDigest);
      if (!alive.current) return;
      await reconcileProposal(p.requestId, receipt);
    } catch (error) {
      if (!alive.current) return;
      const e = toPortalError(error);
      if (e.status >= 400 && e.status < 500 && e.status !== 408) {
        setPendingSend(undefined);
        throw e;
      }
      setProblem("Portal did not confirm sending. Check this proposal's delivery before taking another action.");
    }
  }
  async function checkDelivery(id: string) {
    const receipt = await api.partnerProposalStatus(account, org, id);
    if (!alive.current) return;
    await reconcileProposal(id, receipt);
  }

  async function reviewCounter(id: string) {
    setCounterReview(undefined); setWithdrawalReview(undefined);
    try {
      const v = exactCounter(await api.withFreshPortalReads(() => api.partnerCounterReview(account, org, id)), id);
      if (alive.current) setCounterReview(v);
    } catch (e) {
      if (!alive.current) return;
      if (api.isMissingRoute(e)) setNotice("Counteroffer review is unavailable for this proposal.");
      else throw e;
    }
  }
  function recordCounterAgreement(id: string) {
    setHistory(current => current && { ...current, proposals: current.proposals.map(p =>
      p.requestId === id && !p.accepted && !validWithdrawal(p.withdrawal) ? { ...p, accepted: true } : p) });
  }
  async function checkCounterDecision(expected: CounterAttempt) {
    const v = exactCounter(await api.withFreshPortalReads(() => api.partnerCounterReview(account, org, expected.requestId)), expected.requestId);
    if (!alive.current) return;
    if (v.withdrawal?.digest === expected.digest) {
      setCounterReview(v); setCounterAttempt(undefined);
      setNotice("This revision was withdrawn. Your decision was not recorded.");
      return;
    }
    if (v.decision?.counterDigest !== expected.digest) {
      throw new Error("Portal has not confirmed a decision on these exact revised terms. Nothing was repeated.");
    }
    setCounterReview(v);
    setCounterAttempt(undefined);
    if (v.decision.choice !== expected.choice) {
      setNotice("Portal recorded a different decision on this counteroffer. Your choice was not confirmed.");
    } else if (v.decision.choice === "accept") {
      recordCounterAgreement(v.requestId);
    }
  }
  async function confirmCounter(v: api.PartnerCounterView, choice: api.PartnerCounterChoice) {
    if (v.counter?.state !== "pending" || v.decision || counterAttempt || withdrawalAttempt) return;
    const label = choice === "accept" ? "Accept" : "Decline";
    const expected = { requestId: v.requestId, digest: v.counter.counterDigest, choice };
    const confirmed = await confirmDialog({
      title: `${label} these revised terms?`,
      body: choice === "accept"
        ? "This accepts only revision 2. It does not start work or grant access."
        : "This declines revision 2 without reopening the original proposal.",
      confirmLabel: `Confirm ${label.toLowerCase()} counteroffer`,
      danger: choice === "decline",
    });
    if (!confirmed || !alive.current) return;
    setCounterAttempt(expected);
    try {
      const next = exactCounter(await api.decidePartnerCounter(account, org, expected.requestId, expected.digest, choice), expected.requestId);
      if (!alive.current) return;
      if (next.decision?.counterDigest !== expected.digest || next.decision.choice !== choice) {
        throw new Error("Portal did not confirm this exact counteroffer decision.");
      }
      setCounterReview(next); setCounterAttempt(undefined);
      if (choice === "accept") recordCounterAgreement(next.requestId);
    } catch (error) {
      if (!alive.current) return;
      const e = toPortalError(error);
      if (e.status >= 400 && e.status < 500 && e.status !== 408) {
        setCounterAttempt(undefined); setCounterReview(undefined);
        throw e;
      }
      setProblem("Portal did not confirm this decision. Check the exact counteroffer instead of submitting again.");
    }
  }

  async function reviewWithdrawal(id: string, recipient: string) {
    setWithdrawalReview(undefined); setCounterReview(undefined);
    try {
      const v = await api.previewPartnerWithdrawal(account, org, id);
      if (alive.current) setWithdrawalReview(exactWithdrawal(v, id, recipient));
    } catch (error) {
      if (!alive.current) return;
      if (api.isMissingRoute(error)) setNotice("Withdrawal review is unavailable for this proposal.");
      else throw error;
    }
  }
  function recordWithdrawal(expected: api.PartnerWithdrawalPreview, actual: api.PartnerWithdrawal | null) {
    if (!validWithdrawal(actual) || actual.revision !== expected.revision || actual.digest !== expected.digest) {
      throw new Error("Portal has not confirmed withdrawal of this exact revision. Nothing was repeated.");
    }
    setWithdrawalReview({ ...expected, canWithdraw: false, withdrawal: actual });
    setWithdrawalAttempt(undefined);
    setDelivery(v => v?.requestId === expected.requestId ? { ...v, withdrawal: actual } : v);
    setHistory(v => v && { ...v, proposals: v.proposals.map(p => p.requestId === expected.requestId ? { ...p, withdrawal: actual } : p) });
  }
  async function checkWithdrawal(expected: api.PartnerWithdrawalPreview) {
    const next = await api.withFreshPortalReads(() => api.previewPartnerWithdrawal(account, org, expected.requestId));
    if (!alive.current) return;
    const v = exactWithdrawal(next, expected.requestId, expected.recipient);
    if (v.revision !== expected.revision || v.digest !== expected.digest || (v.withdrawal === null && !v.canWithdraw)) {
      setWithdrawalAttempt(undefined); setWithdrawalReview(v);
      setNotice("The proposal changed or closed. Withdrawal of the previously reviewed revision was not confirmed.");
      return;
    }
    recordWithdrawal(expected, v.withdrawal);
  }
  async function confirmWithdrawal(v: api.PartnerWithdrawalPreview) {
    if (!v.canWithdraw || v.withdrawal || withdrawalAttempt || counterAttempt) return;
    const ok = await confirmDialog({
      title: `Withdraw revision ${v.revision}?`,
      body: "This closes the proposal. The original message will not be recalled and may still arrive. No work will start.",
      confirmLabel: "Confirm withdrawal",
      danger: true,
    });
    if (!ok || !alive.current) return;
    setWithdrawalAttempt(v);
    try {
      const reply = await api.withdrawPartnerProposal(account, org, v.requestId, { revision: v.revision, digest: v.digest });
      if (!alive.current) return;
      if (reply?.requestId !== v.requestId) throw new Error("Portal returned a different proposal.");
      recordWithdrawal(v, reply.withdrawal);
    } catch (error) {
      if (!alive.current) return;
      const e = toPortalError(error);
      if (e.status >= 400 && e.status < 500 && e.status !== 408) {
        setWithdrawalAttempt(undefined); setWithdrawalReview(undefined);
        await refreshHistory();
        throw e;
      }
      setProblem("Portal did not confirm withdrawal. Check the exact revision instead of submitting again.");
    }
  }

  return (
    <Section title="Partner work-order drafts" sub="Review terms with your own Portal before sharing anything. Drafts are visible only to their author.">
      {unavailable ? <Note icon="info">This Portal version does not support partner work-order drafts yet.</Note> : <>
        {notice && <p role="status">{notice}</p>}
        {problem && <p role="alert">{problem}</p>}
        {loading && <p role="status">Loading private drafts…</p>}
        {page && <>
          <Field label="Partner address" value={terms.recipient} hint="For example: user:name@partner.example" disabled={busy || !!pending} onInput={v => change("recipient", v)} />
          <TextArea label="Objective" value={terms.objective} rows={2} maxLength={2048} disabled={busy || !!pending} onInput={v => change("objective", v)} />
          <TextArea label="Acceptance condition" value={terms.acceptanceCondition} rows={2} maxLength={2048} disabled={busy || !!pending} onInput={v => change("acceptanceCondition", v)} />
          <Button disabled={busy || !!pending || Object.values(terms).some(t => !t.trim())} onClick={() => void act(async () => {
            const draft = currentTerms.current;
            if (pending || Object.values(draft).some(t => !t.trim())) return;
            setReviewed(undefined);
            const v = await api.previewPartnerWork(account, org, draft);
            if (alive.current) setReviewed(v);
          })}>Preview proposal</Button>
          {reviewed && <section aria-label="Reviewed proposal">
            <Terms review={reviewed} />
            <Button kind="primary" disabled={busy || !!pending || reviewed.blockers.length > 0} onClick={() => void act(async () => {
              const proposal = { ...reviewed.candidate, recipient: reviewed.candidate.recipient.address };
              await saveExact({ requestId: crypto.randomUUID(), reviewDigest: reviewed.reviewDigest, proposal });
            })}>Save privately</Button>
          </section>}
          {pending && <div>
            <Button disabled={busy} onClick={() => void act(() => checkSave(pending))}>Check saved draft</Button>{" "}
            {canRetry && <Button kind="primary" disabled={busy} onClick={() => void act(() => saveExact(pending))}>Retry private save</Button>}
          </div>}
          <h3>Your private drafts</h3>
          {page.drafts.length === 0 && !loading && <p class="muted">No private drafts on this page.</p>}
          <ul class="portal-list" aria-label="Saved partner drafts">
            {page.drafts.map(d => <li class="portal-row" key={d.requestId}>
              <span>{d.recipient} · {fmtTime(d.savedAt)}</span>{" "}
              <Button disabled={busy || !!pending || !!pendingSend} label={`Open draft for ${d.recipient}`} onClick={() => void act(async () => {
                setOpened(undefined);
                setSendPreview(undefined);
                const v = await api.withFreshPortalReads(() => api.openPartnerWork(account, org, d.requestId));
                if (!alive.current) return;
                if (v?.requestId !== d.requestId || v.state !== "privateDraft" || v.candidate?.recipient?.address !== d.recipient) {
                  throw new Error("Portal did not return the selected partner draft.");
                }
                setOpened(v);
              })}>Open draft</Button>
            </li>)}
          </ul>
          <Button disabled={busy || loading} onClick={() => void act(() => refresh())}>Latest drafts</Button>{" "}
          {page.next && <Button disabled={busy || loading} onClick={() => void act(() => refresh(page.next ?? undefined))}>Older drafts</Button>}
          {opened && <Section title="Saved private draft" sub={pendingSend === opened.requestId ? "Sending has not been confirmed." : "Nothing has been sent from this draft."}>
            <Terms review={opened} />
            {history && <Button disabled={busy || !!pending || !!pendingSend} onClick={() => void act(async () => {
              setSendPreview(undefined);
              const preview = await api.previewPartnerProposal(account, org, opened.requestId);
              if (!alive.current) return;
              if (preview.state !== "sendPreviewOnly" || preview.requestId !== opened.requestId || preview.recipient !== opened.candidate.recipient.address) {
                throw new Error("Portal did not return the exact recipient and proposal for this draft.");
              }
              setSendPreview(preview);
            })}>Preview message to partner</Button>}{" "}
            {sendPreview && sendPreview.requestId === opened.requestId && <Section title="Exactly what the partner will receive">
              <KV rows={[["Recipient",sendPreview.recipient], ["Subject",sendPreview.subject],
                ["Message",<span style={{whiteSpace:"pre-wrap"}}>{sendPreview.body}</span>]]} />
              <Note icon="warn">A delivered message cannot be recalled. It is a proposal, not accepted work.</Note>
              {sendPreview.blockers.map(b => <Note key={b.code} icon="warn">{b.message}</Note>)}
              <Button disabled={busy} onClick={() => { if (!locked.current && exactSendPreview.current === sendPreview) setSendPreview(undefined); }}>Cancel message preview</Button>{" "}
              <Button kind="primary" disabled={busy || !!pending || !!pendingSend || sendPreview.blockers.length > 0} onClick={() => void act(() => confirmSend(sendPreview))}>Confirm and send proposal</Button>
            </Section>}
            <Button kind="danger" disabled={busy || !!pending || !!pendingSend} onClick={() => void act(async () => {
              const ok = await confirmDialog({ title: "Discard this private draft?", body: "The saved terms will be removed. Nothing will be sent to the partner.", confirmLabel: "Discard draft", signal: discardScope.signal });
              if (!ok || !alive.current) return;
              const receipt = await api.discardPartnerWork(account, org, opened.requestId);
              if (!alive.current) return;
              if (receipt.state !== "discarded" || receipt.requestId !== opened.requestId) throw new Error("Portal did not confirm this discard.");
              setOpened(undefined); setSendPreview(undefined); setNotice("Draft discarded. Nothing has been sent."); await refresh();
            })}>Review discard</Button>
          </Section>}
        </>}
        {!page && !loading && <Button disabled={busy} onClick={() => void act(async () => { if (await refresh() && alive.current) await refreshHistory(); })}>Retry private drafts</Button>}
        {pendingSend && <Button disabled={busy || !!counterAttempt || !!withdrawalAttempt} onClick={() => void act(() => checkDelivery(pendingSend))}>Check proposal delivery</Button>}
        {delivery && <p role="status">Proposal: {deliveryLabel(delivery.delivery)}. {validWithdrawal(delivery.withdrawal) ? "Withdrawn." : delivery.accepted ? "Accepted." : "Not accepted."}</p>}
      </>}
      {historyUnavailable && <Note icon="info">This Portal version does not support partner proposal history.</Note>}
      {historyProblem && <p role="alert">{historyProblem.message}</p>}
      {!historyUnavailable && (historyProblem || !history && !page && !loading) &&
        <Button disabled={busy} onClick={() => void act(() => refreshHistory(historyProblem?.before, true))}>
          {historyProblem ? "Retry proposal history" : "Check proposal history"}
        </Button>}
      {history && (page || !historyProblem) && <Section title="Your proposal history" sub={page
        ? "Delivery does not mean the partner accepted the work."
        : "Showing recorded agreements on this page while private drafts are unavailable."}>
        {history.proposals.length === 0 && !historyProblem && !busy && <p class="muted">No proposals on this page.</p>}
        {!page && history.proposals.length > 0 && !history.proposals.some(p => p.accepted === true && !validWithdrawal(p.withdrawal)) &&
          <p class="muted">No recorded agreements on this page.</p>}
        <ul class="portal-list" aria-label="Partner proposal history">
          {history.proposals.filter(p => page || p.accepted === true && !validWithdrawal(p.withdrawal)).map(p => <li class="portal-row" style={{ flexWrap: "wrap" }} key={p.requestId} data-proposal-request={p.requestId}>
            <span>{p.recipient} · {fmtTime(p.proposedAt)} · {deliveryLabel(p.delivery)}{validWithdrawal(p.withdrawal) || withdrawalReview?.requestId === p.requestId && withdrawalReview.withdrawal ? " · Withdrawn" : p.accepted || counterReview?.requestId === p.requestId && counterReview.counter?.state === "accepted" ? " · Agreement recorded" : " · Not accepted"}</span>{" "}
            {page && <Button disabled={busy || !!counterAttempt || !!withdrawalAttempt} onClick={() => void act(() => checkDelivery(p.requestId))}>Check delivery</Button>}{" "}
            {page && p.delivery === "delivered" && <Button label={`Review counteroffer for ${p.recipient}, ${fmtTime(p.proposedAt)}`}
              disabled={busy || !!counterAttempt || !!withdrawalAttempt} onClick={() => void act(() => reviewCounter(p.requestId))}>Review counteroffer</Button>}
            {(p.accepted || counterReview?.requestId === p.requestId && counterReview.counter?.state === "accepted") &&
              !validWithdrawal(p.withdrawal) && resultRequest?.id !== p.requestId && <Button
                label={`Review result attachment for ${p.recipient}, ${fmtTime(p.proposedAt)}`}
                disabled={busy} onClick={() => setResultRequest({ id: p.requestId, readOnly: !page })}>Review result attachment</Button>}
            {resultRequest?.id === p.requestId && <div style={{ flex: "0 0 100%", minWidth: 0 }}>
              <PartnerResultAttachment key={JSON.stringify([p.requestId, p.recipient])} account={account} org={org}
                author={author} requestId={p.requestId} recipient={p.recipient} readOnly={resultRequest.readOnly} close={() => setResultRequest(undefined)} />
            </div>}
            {page && (!p.accepted || validWithdrawal(p.withdrawal)) && <Button label={`Review withdrawal for ${p.recipient}, ${fmtTime(p.proposedAt)}`}
              disabled={busy || !!counterAttempt || !!withdrawalAttempt} onClick={() => void act(() => reviewWithdrawal(p.requestId, p.recipient))}>Review withdrawal</Button>}
            {withdrawalReview?.requestId === p.requestId && <div style={{ flex: "0 0 100%", minWidth: 0 }}><Section title={`Withdrawal review · Revision ${withdrawalReview.revision}`}>
              <p>Recipient: {withdrawalReview.recipient}</p>
              <CounterTerms terms={withdrawalReview} />
              {withdrawalReview.withdrawal
                ? <p role="status">Proposal withdrawn. The original message was not recalled.</p>
                : !withdrawalReview.canWithdraw && <p role="status">A decision already closed this proposal. It cannot be withdrawn.</p>}
              {withdrawalReview.canWithdraw && !withdrawalAttempt && <Button kind="danger" disabled={busy}
                onClick={() => void act(() => confirmWithdrawal(withdrawalReview))}>Withdraw reviewed revision</Button>}
            </Section></div>}
            {counterReview?.requestId === p.requestId && <div style={{ flex: "0 0 100%", minWidth: 0 }}><Section title="Partner counteroffer">
              {counterReview.counter ? <>
                <h4>Original terms · Revision 1</h4>
                <CounterTerms terms={counterReview.original} />
                <h4>Revised terms · Revision 2</h4>
                <CounterTerms terms={counterReview.counter} />
                {counterReview.counter.state === "accepted" && <p role="status">Revised terms accepted. No work started.</p>}
                {counterReview.counter.state === "declined" && <p role="status">Counteroffer declined. The original proposal remains closed.</p>}
                {counterReview.counter.state === "pending" && !counterAttempt && <>
                  <Button kind="primary" disabled={busy} onClick={() => void act(() => confirmCounter(counterReview, "accept"))}>Accept revised terms</Button>{" "}
                  <Button disabled={busy} onClick={() => void act(() => confirmCounter(counterReview, "decline"))}>Decline counteroffer</Button>
                </>}
              </> : <p role="status">No counteroffer has been recorded for this proposal.</p>}
              {counterReview.withdrawal && <p role="status">Proposal withdrawn. No terms can be accepted now.</p>}
            </Section></div>}
          </li>)}
        </ul>
        {counterAttempt && <Button disabled={busy} onClick={() => void act(() => checkCounterDecision(counterAttempt))}>Check counteroffer decision</Button>}
        {withdrawalAttempt && <Button disabled={busy} onClick={() => void act(() => checkWithdrawal(withdrawalAttempt))}>Check that the withdrawal was saved</Button>}
        {!historyProblem && <Button disabled={busy || !!counterAttempt || !!withdrawalAttempt}
          onClick={() => void act(() => refreshHistory(undefined, true))}>Latest proposals</Button>}{" "}
        {!historyProblem && history.next && <Button disabled={busy || !!counterAttempt || !!withdrawalAttempt}
          onClick={() => void act(() => refreshHistory(history.next ?? undefined, !page))}>Older proposals</Button>}
      </Section>}
    </Section>
  );
}

function validWithdrawal(row: api.PartnerWithdrawal | null | undefined): row is api.PartnerWithdrawal {
  return !!row && (row.revision === 1 || row.revision === 2) && typeof row.digest === "string" &&
    /^[a-f0-9]{64}$/.test(row.digest) && Number.isSafeInteger(row.withdrawnAt) && row.withdrawnAt > 0 && row.workStarted === false;
}

function exactWithdrawal(v: api.PartnerWithdrawalPreview, id: string, recipient: string) {
  if (v?.requestId !== id || v.recipient !== recipient || (v.revision !== 1 && v.revision !== 2) ||
      typeof v.digest !== "string" || !/^[a-f0-9]{64}$/.test(v.digest) ||
      typeof v.objective !== "string" || typeof v.acceptanceCondition !== "string" || typeof v.canWithdraw !== "boolean" ||
      (v.withdrawal !== null && (!validWithdrawal(v.withdrawal) || v.canWithdraw || v.withdrawal.digest !== v.digest || v.withdrawal.revision !== v.revision))) {
    throw new Error("Portal did not verify withdrawal for this exact proposal.");
  }
  return v;
}

function exactCounter(v: api.PartnerCounterView, id: string) {
  const c = v?.counter;
  const d = v?.decision;
  const w = v?.withdrawal;
  const hasTerms = (row: { objective: string; acceptanceCondition: string }) =>
    typeof row.objective === "string" && typeof row.acceptanceCondition === "string";
  const validState = c === null ? d === null && (!w || w.revision === 1)
    : !!c && c.revision === 2 && hasTerms(c) && /^[a-f0-9]{64}$/.test(c.counterDigest) && c.workStarted === false &&
      (w ? w.revision === 2 && w.digest === c.counterDigest && c.state === "withdrawn" && c.accepted === false && d === null
        : d === null ? c.state === "pending" && c.accepted === false
        : !!d && d.counterDigest === c.counterDigest && d.workStarted === false &&
          (d.choice === "accept" && c.state === "accepted" && c.accepted === true ||
            d.choice === "decline" && c.state === "declined" && c.accepted === false));
  if (v?.requestId !== id || v.original?.revision !== 1 || !hasTerms(v.original) || (w != null && !validWithdrawal(w)) || !validState) {
    throw new Error("Portal did not return the exact counteroffer and decision for this proposal.");
  }
  return v;
}

function CounterTerms({ terms }: { terms: Pick<api.PartnerWorkTerms, "objective" | "acceptanceCondition"> }) {
  return <KV rows={[
    ["Objective", <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{terms.objective}</span>],
    ["Acceptance condition", <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{terms.acceptanceCondition}</span>],
  ]} />;
}

function Terms({ review }: { review: api.PartnerWorkReview }) {
  const p = review.candidate;
  return <>
    <KV rows={[["Recipient", p.recipient.address], ["Objective", p.objective], ["Acceptance condition", p.acceptanceCondition]]} />
    {review.blockers.map(b => <Note key={b.code} icon="warn">{b.message}</Note>)}
  </>;
}

function deliveryLabel(delivery: api.PartnerProposalReceipt["delivery"]) {
  switch (delivery) {
    case "pending": return "Queued for delivery";
    case "retrying": return "Portal is retrying delivery";
    case "delivered": return "Delivered to partner Portal";
    case "refused": return "Refused by partner Portal";
    case "failed": return "Delivery failed";
    default: return "Delivery unconfirmed";
  }
}
