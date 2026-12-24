import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, KV, Section, TextArea } from "@mini/kit";
import { addressParts, type Address, type ChatMessage, type ConversationKind } from "@mini/types";
import { mini, toPortalError } from "../host";
import { confirmDialog } from "../kitx";
import * as api from "../portal";
import { useSession } from "../session";
import { ReceivedPartnerResultPanel } from "./ReceivedPartnerResult";

export function ReceivedPartnerProposal({ message, conversationId, kind, me }: {
  message: ChatMessage; conversationId: string; kind?: ConversationKind; me: Address;
}) {
  const s = useSession();
  const sender = addressParts(message.from);
  const recipient = addressParts(me);
  if (kind !== "dm" || message.notice || message.pending || message.conversation !== conversationId ||
      recipient?.kind !== "user" || recipient.host || recipient.id !== s.me.user.id ||
      sender?.kind !== "user" || !sender.host || message.origin !== sender.host) return null;
  const workspace = mini.context?.workspace;
  return <OpenProposal key={JSON.stringify([s.account, s.org.id, s.me.user.id, workspace, conversationId, message.id, sender.host])}
    workspace={workspace} conversationId={conversationId} messageId={message.id} origin={sender.host}
    account={s.account} org={s.org.id} recipientId={s.me.user.id} />;
}

type RevisedTerms = { reviewDigest: string; objective: string; acceptanceCondition: string };
const sameCounter = (row: api.PartnerCounter, expected: RevisedTerms) =>
  row.baseReviewDigest === expected.reviewDigest && row.objective === expected.objective &&
  row.acceptanceCondition === expected.acceptanceCondition;
type CounterState = api.PartnerCounter | null | "unsupported" | "unknown";

function OpenProposal({ account, org, recipientId, workspace, conversationId, messageId, origin }: {
  account: string; org: string; recipientId: string; workspace?: string; conversationId: string; messageId: string; origin: string;
}) {
  const [proposal, showProposal] = useState<api.ReceivedPartnerProposalReview["proposal"]>();
  const proposalGeneration = useRef(0);
  const reviewedGeneration = proposalGeneration.current;
  const setProposal = (next?: typeof proposal) => { proposalGeneration.current++; showProposal(next); };
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const checkControl = useRef<HTMLSpanElement>(null);
  const [pendingDigest, setPendingDigest] = useState<string>();
  const [counter, setCounter] = useState<CounterState>("unknown");
  const [editing, setEditing] = useState<RevisedTerms>();
  const [counterPreview, showCounterPreview] = useState<RevisedTerms>();
  const exactCounterPreview = useRef<RevisedTerms>();
  const setCounterPreview = (next: RevisedTerms | undefined) => {
    exactCounterPreview.current = next;
    showCounterPreview(next);
  };
  const [pendingCounter, setPendingCounter] = useState<RevisedTerms>();
  const closed = proposal?.withdrawnAt !== undefined || (typeof counter === "object" && counter?.state === "withdrawn");
  const live = useRef(false);
  const inflight = useRef(false);
  const current = () => live.current && mini.context?.workspace === workspace;
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const validCounter = (reply: Awaited<ReturnType<typeof api.receivedPartnerCounterStatus>>) => {
    const row = reply?.counter;
    if (reply?.messageId !== messageId || (row !== null && (row?.revision !== 2 || !["pending","accepted","declined","withdrawn"].includes(row.state) ||
        row.accepted !== (row.state === "accepted") || row.workStarted !== false || typeof row.objective !== "string" ||
        typeof row.acceptanceCondition !== "string" || !/^[a-f0-9]{64}$/.test(row.baseReviewDigest) ||
        !/^[a-f0-9]{64}$/.test(row.counterDigest)))) throw new Error("Portal did not confirm the exact counteroffer.");
    return row;
  };
  const counterStatus = async (): Promise<CounterState> => {
    try {
      return validCounter(await api.receivedPartnerCounterStatus(account, org, conversationId, messageId));
    } catch (error) {
      const e = toPortalError(error);
      if (api.isMissingRoute(e) && (e.detail as { code?: string } | undefined)?.code !== "partner_proposal_unavailable") return "unsupported";
      return "unknown";
    }
  };
  const clearAttempts = () => {
    setPendingDigest(undefined); setPendingCounter(undefined); setEditing(undefined); setCounterPreview(undefined);
  };
  const withdrawalRefusal = (error: ReturnType<typeof toPortalError>) => {
    if (error.status !== 409 || (error.detail as { code?: string } | undefined)?.code !== "partner_proposal_withdrawn") return false;
    clearAttempts(); setProposal(undefined);
    setNotice("The sender withdrew this proposal. Check it again to see the recorded terms.");
    return true;
  };
  const reconcileCounter = (result: CounterState) => {
    setCounter(result);
    if (!pendingCounter) return;
    if (result && typeof result === "object") {
      setNotice(sameCounter(result, pendingCounter)
        ? (result.state === "pending" ? "Counteroffer recorded. No terms have been accepted." : "The sender already decided on this version.")
        : "A different counteroffer is already recorded. Review it before continuing.");
      setPendingCounter(undefined); setEditing(undefined); setCounterPreview(undefined);
    } else if (result === null) {
      setNotice("The sender’s Portal has no recorded counteroffer. Review the revised terms before confirming again.");
      setPendingCounter(undefined); setCounterPreview(undefined);
    }
  };

  const review = async () => {
    if (!current() || inflight.current) return;
    inflight.current = true;
    setBusy(true); setProposal(undefined); setNotice("");
    // Rechecking retires the unsent preview, not the existing recovery for a submitted counteroffer.
    setCounterPreview(undefined);
    try {
      const result = await api.reviewReceivedPartnerProposal(account, org, conversationId, messageId);
      if (!current()) return;
      const p = result?.proposal;
      const recipient = addressParts(p?.recipient);
      if (result?.messageId !== messageId || p?.origin !== origin || p.readOnly !== true || typeof p.accepted !== "boolean" ||
          recipient?.kind !== "user" || recipient.id !== recipientId ||
          typeof p.objective !== "string" || typeof p.acceptanceCondition !== "string" ||
          (p.withdrawnAt !== undefined && (!Number.isSafeInteger(p.withdrawnAt) || p.withdrawnAt <= 0 || p.accepted))) {
        setNotice("Portal did not verify a proposal for this exact message.");
        return;
      }
      const savedCounter = p.accepted ? null : await counterStatus();
      if (!current()) return;
      if (p.withdrawnAt !== undefined || (typeof savedCounter === "object" && savedCounter?.state === "withdrawn")) {
        clearAttempts();
        setCounter(typeof savedCounter === "object" && savedCounter?.state === "withdrawn" ? savedCounter : null);
        setProposal(p);
        return;
      }
      if (pendingDigest) {
        if (p.accepted && p.reviewDigest === pendingDigest) {
          setNotice("Acceptance recorded. Mini did not start any work.");
        } else if (p.accepted) {
          setNotice("This proposal has an agreement, but it does not match the terms you were checking.");
          return;
        } else {
          setNotice("The sender’s Portal has not recorded an acceptance. Review the current terms before confirming again.");
        }
        setPendingDigest(undefined);
      }
      reconcileCounter(savedCounter);
      if (!pendingCounter && editing && editing.reviewDigest !== p.reviewDigest) {
        setEditing(undefined);
        setNotice("The original terms changed. Review them before drafting another counteroffer.");
      }
      setProposal(p);
    } catch (error) {
      if (!current()) return;
      const e = toPortalError(error);
      if (e.status === 404 || e.status === 405 || e.code === "not_found") {
        setNotice("No verified partner proposal is available for this message.");
      } else if (e.status === 403 || e.code === "forbidden") {
        setNotice("This proposal is no longer available to review.");
      } else {
        setNotice("Portal could not verify the proposal right now. Try again later.");
      }
    } finally {
      inflight.current = false;
      if (live.current) setBusy(false);
    }
  };
  const accept = async () => {
    if (!proposal || proposal.accepted || closed || pendingDigest || pendingCounter ||
        (counter !== null && counter !== "unsupported") || !current() || inflight.current) return;
    const reviewed = proposal;
    inflight.current = true; setBusy(true); setNotice("");
    try {
      const ok = await confirmDialog({
        title: "Accept these partner terms?",
        body: "This records your acceptance of the displayed terms with the sender’s Portal. It does not start work or grant access.",
        confirmLabel: "Confirm acceptance",
        danger: false,
      });
      if (!ok || !current()) return;
      setPendingDigest(reviewed.reviewDigest);
      try {
        const r = await api.acceptReceivedPartnerProposal(account, org, conversationId, messageId, reviewed.reviewDigest);
        if (!current()) return;
        const a = r?.agreement;
        if (r?.messageId !== messageId || a?.message !== reviewed.message || a.recipient !== reviewed.recipient ||
            a.reviewDigest !== reviewed.reviewDigest || a.accepted !== true || a.workStarted !== false ||
            !Number.isFinite(a.acceptedAt) || a.acceptedAt <= 0) {
          setNotice("Portal did not confirm the exact acceptance. Check the recorded decision.");
          return;
        }
        setPendingDigest(undefined); setProposal({ ...reviewed, accepted: true });
        setNotice("Acceptance recorded. Mini did not start any work.");
      } catch (error) {
        if (!current()) return;
        const e = toPortalError(error);
        if (withdrawalRefusal(e)) return;
        if ([403, 404, 405, 409].includes(e.status)) {
          setPendingDigest(undefined);
          setProposal(undefined);
          setNotice(e.status === 409 ? "The terms need a fresh review before you accept." : "This Portal did not allow acceptance. Check the proposal again.");
        } else {
          setNotice("Portal did not confirm acceptance. Check the recorded decision; nothing is retried automatically.");
        }
      }
    } finally {
      inflight.current = false;
      if (live.current) setBusy(false);
    }
  };

  const proposeCounter = async () => {
    if (!proposal || reviewedGeneration !== proposalGeneration.current || proposal.accepted || closed ||
        !counterPreview || counterPreview !== exactCounterPreview.current || counterPreview.reviewDigest !== proposal.reviewDigest ||
        counter !== null || pendingCounter || pendingDigest || !current() || inflight.current) return;
    const expected = counterPreview;
    inflight.current = true; setBusy(true); setNotice(""); setPendingCounter(expected); setCounterPreview(undefined);
    try {
      const row = validCounter(await api.counterReceivedPartnerProposal(account, org, conversationId, messageId, expected));
      if (!current()) return;
      if (!row || !sameCounter(row, expected)) {
        setNotice("Portal did not confirm the exact counteroffer. Check what was recorded.");
        return;
      }
      setCounter(row); setPendingCounter(undefined); setEditing(undefined); setCounterPreview(undefined);
      setNotice(row.state === "pending" ? "Counteroffer recorded. No terms have been accepted." : "The sender already decided on this version.");
    } catch (error) {
      if (!current()) return;
      const e = toPortalError(error);
      if (withdrawalRefusal(e)) return;
      if (e.status === 400) {
        setPendingCounter(undefined); setCounterPreview(undefined);
        setNotice("Check your counteroffer for links, mentions, or invalid text.");
      } else {
        setNotice("Portal did not confirm the counteroffer. Check what was recorded; nothing is retried automatically.");
      }
    } finally {
      inflight.current = false;
      if (live.current) setBusy(false);
    }
  };
  const editCounter = (field: "objective" | "acceptanceCondition", value: string) => {
    setEditing(current => current && { ...current, [field]: value });
    setCounterPreview(undefined);
  };

  const agreement: api.PartnerResultAgreement | undefined = proposal?.accepted
    ? { revision: 1, digest: proposal.reviewDigest }
    : counter && typeof counter === "object" && counter.state === "accepted"
      ? { revision: 2, digest: counter.counterDigest }
      : undefined;
  return <div class="pt-record">
    <span ref={checkControl}>
      <Button size="sm" icon="eye" disabled={busy} onClick={() => void review()}>{busy ? "Checking proposal…" : pendingDigest ? "Check recorded decision" : pendingCounter ? "Check recorded counteroffer" : "Check for partner proposal"}</Button>
    </span>
    {notice && <p role="status">{notice}</p>}
    {proposal && <Section title="Verified partner proposal" sub={closed ? "The sender withdrew this proposal. It cannot be accepted or revised." : proposal.accepted ? "Read-only. The recipient accepted these terms. Mini did not start any work." : counter && typeof counter === "object" ? "Original terms · version 1. These terms were not accepted." : "Read-only. This work has not been accepted or started."}>
      <KV rows={[
        ["From Portal", proposal.origin],
        ["Objective", <span style={{whiteSpace:"pre-wrap"}}>{proposal.objective}</span>],
        ["Acceptance condition", <span style={{whiteSpace:"pre-wrap"}}>{proposal.acceptanceCondition}</span>],
      ]} />
      {!closed && !proposal.accepted && !pendingDigest && !pendingCounter && !editing && (counter === null || counter === "unsupported") &&
        <Button kind="primary" size="sm" disabled={busy} onClick={() => void accept()}>Review acceptance</Button>}{" "}
      {!closed && !proposal.accepted && !pendingDigest && !pendingCounter && counter === null && !editing &&
        <Button size="sm" disabled={busy} onClick={() => setEditing({
          reviewDigest: proposal.reviewDigest, objective: proposal.objective, acceptanceCondition: proposal.acceptanceCondition,
        })}>Draft counteroffer</Button>}{" "}
      {!closed && !proposal.accepted && counter === "unsupported" && <p class="muted">Counteroffers are not available on this Portal.</p>}
      {!closed && !proposal.accepted && counter === "unknown" && <p class="muted">The counteroffer status could not be checked. Check the proposal again before deciding.</p>}
      {!closed && !proposal.accepted && editing?.reviewDigest === proposal.reviewDigest && !pendingCounter && counter === null && <Section key={reviewedGeneration} title="Revise the terms">
        <TextArea label="Revised objective" value={editing.objective} rows={2} maxLength={2048} disabled={busy} onInput={v => editCounter("objective", v)} />
        <TextArea label="Revised acceptance condition" value={editing.acceptanceCondition} rows={2} maxLength={2048} disabled={busy} onInput={v => editCounter("acceptanceCondition", v)} />
        <Button size="sm" disabled={busy || !editing.objective.trim() || !editing.acceptanceCondition.trim() ||
          (editing.objective.trim() === proposal.objective && editing.acceptanceCondition.trim() === proposal.acceptanceCondition)}
          onClick={() => {
            if (!current() || inflight.current || reviewedGeneration !== proposalGeneration.current) return;
            setCounterPreview({ reviewDigest: editing.reviewDigest, objective: editing.objective.trim(), acceptanceCondition: editing.acceptanceCondition.trim() });
          }}>Preview counteroffer</Button>{" "}
        <Button size="sm" disabled={busy} onClick={() => {setEditing(undefined); setCounterPreview(undefined);}}>Cancel counteroffer</Button>
        {counterPreview && <Section title="Exact revised terms" sub="The sender must decide on these terms. This does not accept or start work.">
          <KV rows={[["Revised objective", counterPreview.objective],["Revised acceptance condition", counterPreview.acceptanceCondition]]} />
          <Button kind="primary" size="sm" disabled={busy} onClick={() => void proposeCounter()}>Confirm counteroffer</Button>
        </Section>}
      </Section>}
      {counter && typeof counter === "object" && <Section title={`Counteroffer ${counter.state} · version 2`} sub={
        counter.state === "accepted" ? "The sender accepted the revised terms. Mini did not start any work."
          : counter.state === "declined" ? "The sender declined the revised terms. The original proposal is still closed."
          : counter.state === "withdrawn" ? "The sender withdrew the revised terms. Mini did not start any work."
          : "The original proposal is no longer open for acceptance. The sender has not accepted these revised terms."
      }>
        <KV rows={[["Revised objective", counter.objective],["Revised acceptance condition", counter.acceptanceCondition]]} />
      </Section>}
      {!closed && agreement && <ReceivedPartnerResultPanel key={JSON.stringify([agreement.revision, agreement.digest])}
        account={account} org={org} recipientId={recipientId} workspace={workspace} conversationId={conversationId} messageId={messageId} agreement={agreement} />}
      <Button size="sm" disabled={busy} onClick={event => {
        const button = event.currentTarget;
        const opener = checkControl.current?.querySelector("button");
        if (event.detail === 0 && current() && button instanceof HTMLButtonElement && button.ownerDocument.hasFocus() &&
            button.ownerDocument.activeElement === button && opener?.isConnected && !opener.disabled) opener.focus();
        setProposal(undefined);
        if (!pendingCounter) { setEditing(undefined); setCounterPreview(undefined); }
      }}>Close proposal review</Button>
    </Section>}
  </div>;
}
