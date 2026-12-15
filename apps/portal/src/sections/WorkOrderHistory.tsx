import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Pill } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { getAccount, withFreshPortalReads, compareRecommendations, checkRecommendationEvidence, previewRecommendationSummary, publishRecommendationSummary, readPublishedRecommendationSummary, saveRecommendationDecision, fixtureDispatchControls, workOrderHistory, type RecommendationChoice,
  readAcceptedFollowUpPreview, isExactFollowUpTaskId, type AcceptedFollowUpPreview, type AcceptedFollowUpIdentity, type ProviderSummaryPreview, type RecommendationComparison, type RecommendationDecision, type RecommendationRef, type ShiftMilestoneIdentity, type ShiftMilestonePreview, readShiftMilestonePreview, type WorkOrderSummary, type WorkOrderTimelineEvent, type WorkOrderFixtureDispatch, type WorkOrderDeliveryRevision, type DeliveryDecision } from "../portal";
import { fmtTime } from "../util";
import { AssignmentIncoming } from "./AssignmentIncoming";
import { AssignmentOffer } from "./AssignmentOffer";
import { AssignmentNomineeReview } from "./AssignmentNomineeReview";
import { VerificationCheckpoints } from "./VerificationCheckpoints";
import { DeliverySubmission } from "./DeliverySubmission";
import { FixtureDispatchControls } from "./FixtureDispatchControls";
import { FixtureDispatchAdmission } from "./FixtureDispatchAdmission";

const STEPS = new Map([
  ["assignment_transferred", "Work order reassigned"], ["order_requested", "Work requested"], ["clarification_requested", "Clarification requested"],
  ["clarification_answered", "Clarification answered"], ["order_accepted", "Work accepted"],
  ["order_declined", "Work declined"], ["order_withdrawn", "Request withdrawn"],
  ["order_delivered", "Order marked delivered"], ["evidence_granted", "Evidence access granted"],
  ["first_evidence_read", "First evidence read"], ["evidence_revoked", "Evidence access revoked"],
  ["contract_proposed", "Delivery terms proposed"], ["contract_agreed", "Delivery terms agreed"],
  ["run_outcome", "Agent run outcome"], ["delivery_submitted", "Delivery submitted"],
  ["delivery_reviewed", "Delivery reviewed"],
  ["fixture_result_shared", "Fixture result shared"],
  ["recommendation_summary_published", "Recommendation summary published"],
  ["verification_reported", "Later verification reported"], ["verification_reviewed", "Later verification reviewed"],
  ["release_proposed", "Release proposed"], ["release_terms_changed", "Release terms changed"],
  ["release_producer_approved", "Providing team approved"], ["release_consumer_approved", "Requesting team approved"],
  ["release_stopped", "Release stopped"], ["release_published", "Release published"],
]);

const STATES = new Map([
  ["succeeded", "Succeeded"], ["failed", "Failed"], ["accepted", "Accepted"],
  ["rejected", "Rejected"], ["revision_requested", "Revision requested"],
  ["clarifying", "Clarifying"], ["declined", "Declined"], ["submitted", "Submitted"],
  ["withdrawn", "Withdrawn"], ["delivered", "Delivered"],
  ["approval_current", "Matches current terms"], ["approval_stale", "Earlier terms; fresh approval needed"],
  ["approval_lapsed", "Approver no longer leads this team"], ["approval_used", "Used for publication"],
  ["approval_historical", "Historical approval"], ["approval_expired", "Release expired"],
]);

function useScopedRead<T>(account: string, record: string, read: () => Promise<T>, missing: string, refreshFresh = false) {
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const [attempt, setAttempt] = useState(0);
  const activeAttempt = useRef(0);
  const [result, setResult] = useState<{ data?: T; error?: string; missingRoute?: boolean }>();
  const current = () => getAccount() === account && mini.context?.workspace === hostWorkspace;
  const isCurrent = () => attempt === activeAttempt.current && current();
  useEffect(() => {
    if (!isCurrent()) return;
    let live = true;
    setResult(undefined);
    void (refreshFresh && attempt > 0 ? withFreshPortalReads(read) : read()).then(data => { if (live && isCurrent()) setResult({ data }); }, e => {
      if (!live || !isCurrent()) return;
      const failure = toPortalError(e);
      setResult({ error: failure.status === 404 || failure.code === "not_found" ? missing : failure.message,
        // Older Portal also returns 405 for the GET: its generic work-order step route only accepted POST.
        missingRoute: failure.status === 405 ||
          (failure.status === 404 && failure.code === "not_found" && failure.message === "No such endpoint.") });
    });
    return () => { live = false; };
  }, [account, record, attempt]);
  return { result: current() ? (isCurrent() ? result : undefined) : { error: "The Portal workspace changed. Reopen Work orders." }, isCurrent,
    reload: () => {
      if (!isCurrent()) return;
      activeAttempt.current++;
      setResult(undefined);
      setAttempt(activeAttempt.current);
    } };
}

type WorkOrderReviewScope = { org: string; workspace: string; actor: string; origin?: string };
type ShiftMarkerOpening = WorkOrderReviewScope & { isCurrent: () => boolean };
type FollowUpOpening = WorkOrderReviewScope & { isCurrent: () => boolean; opening?: number };

export function WorkOrderHistory({ account, workspace, workspaceName, person, onClose, followUp, shiftMarker }: {
  account: string; workspace: string; workspaceName: string; person?: string; onClose: () => void; followUp?: WorkOrderReviewScope; shiftMarker?: ShiftMarkerOpening;
}) {
  const [selected, select] = useState<WorkOrderSummary>();
  const [comparing, setComparing] = useState(false);
  const visit = useRef(0);
  const close = () => { visit.current++; onClose(); };
  const listBody = useRef<HTMLDivElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const detailBack = useRef<HTMLSpanElement>(null);
  const compareLauncher = useRef<HTMLSpanElement>(null);
  const launcher = useRef<"comparison" | { direction: "Sent" | "Received"; id: string }>();
  const list = useScopedRead(account, workspace, () => workOrderHistory.list(account, workspace),
    "Work orders are unavailable for this workspace.", true);
  const openTimeline = (direction: "Sent" | "Received", order: WorkOrderSummary) => {
    if (!list.isCurrent()) return;
    launcher.current = { direction, id: order.id };
    visit.current++;
    select(order);
  };
  // Only view changes move focus; refreshes and late responses do not.
  useLayoutEffect(() => {
    if (selected || comparing && list.result?.data) {
      detailBack.current?.querySelector("button")?.focus();
      return;
    }
    const previous = launcher.current;
    launcher.current = undefined;
    if (!previous) return;
    if (previous === "comparison") {
      (compareLauncher.current?.querySelector("button") ?? listHeading.current)?.focus();
      return;
    }
    const rows = listBody.current?.querySelectorAll<HTMLElement>(
      `section[aria-label="${previous.direction} work orders"] [data-work-order-id]`);
    const row = rows && Array.from(rows).find(node => node.dataset.workOrderId === previous.id);
    (row?.querySelector("button") ?? listHeading.current)?.focus();
  }, [selected, comparing]);
  const opening = visit.current;
  return <Dialog title="Work orders" sub={`${workspaceName} · Shared history between teams`} width={700} onClose={close}
    footer={<Button onClick={close}>Close</Button>}>
    {comparing && list.result?.data ? <>
      <span ref={detailBack}><Button size="sm" onClick={() => setComparing(false)}>Back to work orders</Button></span>
      <CompareOrders key={JSON.stringify([account, workspace])} account={account} orders={list.result.data.sent} />
    </> : selected ? <>
      <span ref={detailBack}><Button size="sm" onClick={() => { visit.current++; select(undefined); }}>Back to work orders</Button></span>
      <Timeline key={selected.id} account={account} viewer={person} order={selected} receiving={selected.to.id === workspace}
        followUp={selected.status === "delivered" && selected.from.id === workspace &&
          followUp?.workspace === workspace && !!person && followUp.actor === person ? followUp : undefined}
        shiftMarker={selected.to.id === workspace && shiftMarker?.workspace === workspace && !!person && shiftMarker.actor === person &&
          (selected.status === "accepted" || selected.status === "delivered")
          ? { ...shiftMarker, isCurrent: () => visit.current === opening && list.isCurrent() && shiftMarker.isCurrent() } : undefined} />
    </> : <div ref={listBody}>
      <h3 tabIndex={-1} ref={listHeading}>Work order list</h3>
      {!list.result && <p role="status">Loading work orders…</p>}
      {list.result?.error && <><p role="alert">{list.result.error}</p><Button onClick={list.reload}>Retry work orders</Button></>}
      {list.result?.data && <>
        {new Set(list.result.data.sent.map(order => order.to.id)).size > 1 &&
          <span ref={compareLauncher}><Button size="sm" onClick={() => {
            if (!list.isCurrent()) return;
            launcher.current = "comparison";
            setComparing(true);
          }}>Compare recommendations</Button></span>}
        <Orders direction="Sent" rows={list.result.data.sent} onSelect={order => openTimeline("Sent", order)} />
        <Orders direction="Received" rows={list.result.data.received} onSelect={order => openTimeline("Received", order)} />
        <Button size="sm" onClick={list.reload}>Refresh work orders</Button>
      </>}
    </div>}
  </Dialog>;
}

function CompareOrders({ account, orders }: { account: string; orders: WorkOrderSummary[] }) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [lrev, setLrev] = useState<number>();
  const [rrev, setRrev] = useState<number>();
  const [submitted, submit] = useState<{ left: RecommendationRef; right: RecommendationRef }>();
  const changeCount = useRef(0);
  const reviewedChange = changeCount.current;
  const invalidate = () => { changeCount.current++; submit(undefined); };
  const a = orders.find(order => order.id === left);
  const b = orders.find(order => order.id === right);
  const choice = (side: "First" | "Second", other: WorkOrderSummary | undefined, value: string, change: (id: string) => void) =>
    <label style={{ display: "block", margin: "var(--sp-2) 0" }}>{side} work order{" "}
      <select aria-label={`${side} work order`} value={value} onChange={event => change(event.currentTarget.value)}>
        <option value="">Select work order</option>
        {orders.filter(order => order.to.id !== other?.to.id).map(order =>
          <option key={order.id} value={order.id}>{order.to.name} · {order.objective} ({order.id})</option>)}
      </select>
    </label>;
  return <section aria-label="Compare recommendations">
    <h3>Compare recommendations</h3>
    <p>Choose reports from two different teams. Portal checks that you are the named reviewer for both.</p>
    {choice("First", b, left, id => { setLeft(id); setLrev(undefined); invalidate(); })}
    {a && <RevisionPicker key={`l-${a.id}`} account={account} order={a} label="First revision" value={lrev}
      change={value => { setLrev(value); invalidate(); }} />}
    {choice("Second", a, right, id => { setRight(id); setRrev(undefined); invalidate(); })}
    {b && <RevisionPicker key={`r-${b.id}`} account={account} order={b} label="Second revision" value={rrev}
      change={value => { setRrev(value); invalidate(); }} />}
    <Button size="sm" disabled={!a || !b || !lrev || !rrev} onClick={() => {
      if (reviewedChange === changeCount.current && a && b && lrev && rrev) submit({ left: { order: a, revision: lrev }, right: { order: b, revision: rrev } });
    }}>Compare selected revisions</Button>
    {submitted && <ComparisonView account={account} {...submitted} />}
  </section>;
}

function revisionNumber(event: WorkOrderTimelineEvent): number | undefined {
  const revision = event.revision;
  return typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0 ? revision : undefined;
}

function deliveryRevision(event: WorkOrderTimelineEvent): number | undefined {
  if (event.source === "deliverable" && ["run_outcome", "delivery_submitted", "delivery_reviewed"].includes(event.step)
    || event.source === "verificationCheckpoint" && ["verification_reported", "verification_reviewed"].includes(event.step)
    || event.source === "recommendationSummary" && event.step === "recommendation_summary_published") {
    return revisionNumber(event);
  }
}

function submittedRevisions(events: readonly WorkOrderTimelineEvent[]): number[] {
  return [...new Set(events.flatMap(event => {
    const revision = event.step === "delivery_submitted" ? deliveryRevision(event) : undefined;
    return revision === undefined ? [] : [revision];
  }))].sort((a, b) => b - a);
}

function milestoneVersion(event: WorkOrderTimelineEvent): string | undefined {
  const revision = revisionNumber(event);
  if (revision === undefined) return;
  if (deliveryRevision(event) !== undefined) return `Delivery revision ${revision}`;
  if (event.source === "deliverable" && ["contract_proposed", "contract_agreed"].includes(event.step)) return `Delivery terms version ${revision}`;
  if (event.source === "boundaryRelease" && event.step === "release_published") return `Release version ${revision}`;
}

function RevisionPicker({ account, order, label, value, change }: {
  account: string; order: WorkOrderSummary; label: string; value: number | undefined; change: (value?: number) => void;
}) {
  const { result, reload } = useScopedRead(account, order.id, () => workOrderHistory.open(account, order.id), "Report revisions are unavailable.");
  if (!result) return <p role="status">Loading {label.toLowerCase()} options…</p>;
  if (result.error) return <p role="alert">{result.error} <Button size="sm" onClick={reload}>Retry {label.toLowerCase()}</Button></p>;
  const revisions = submittedRevisions(result.data?.events ?? []);
  if (!revisions.length) return <p>No submitted revisions appear in the retained timeline.</p>;
  return <label style={{ display: "block", margin: "var(--sp-2) 0" }}>{label}{" "}
    <select aria-label={label} value={value ?? ""} onChange={event => change(Number(event.currentTarget.value) || undefined)}>
      <option value="">Select revision</option>
      {revisions.map(revision => <option key={revision} value={revision}>Revision {revision}</option>)}
    </select>
  </label>;
}

function ComparisonView({ account, left, right }: { account: string; left: RecommendationRef; right: RecommendationRef }) {
  const key = JSON.stringify([left.order.id, left.revision, right.order.id, right.revision]);
  const { result, reload } = useScopedRead(account, key, () => compareRecommendations(account, left, right),
    "Comparison unavailable. You may no longer review both reports, or this Portal may not support comparisons.", true);
  if (!result) return <p role="status">Loading comparison…</p>;
  if (result.error) return <p role="alert">{result.error} <Button size="sm" onClick={reload}>Retry comparison</Button></p>;
  const comparison = result.data;
  if (!comparison) return null;
  const labels = { same_text: "Same wording", different_text: "Different wording", left_only: "First report only", right_only: "Second report only" };
  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: "12px" };
  return <section aria-label="Selected report revisions">
    <p>Matching wording does not verify a claim.</p>
    {comparison.binding ? <ComparisonEvidence key={JSON.stringify([account, key, comparison.binding])}
      account={account} left={left} right={right} binding={comparison.binding} />
      : <p>Evidence was not rechecked.</p>}
    <div style={grid}>{[comparison.left, comparison.right].map((source, i) => <div key={source.workOrderId}>
      <strong>{i === 0 ? "First" : "Second"}: {source.provider.name}</strong>
      <p>{source.title} · Revision {source.revision}{source.isCurrent ? "" : " · Historical revision"}</p>
    </div>)}</div>
    {comparison.sections.map(section => <section key={section.heading}>
      <h4>{section.heading} <Pill kind="neutral">{labels[section.relation]}</Pill></h4>
      <div style={grid}>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><strong>{comparison.left.provider.name}: </strong>{section.left ?? "Not in this report."}</p>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><strong>{comparison.right.provider.name}: </strong>{section.right ?? "Not in this report."}</p>
      </div>
    </section>)}
    <ComparisonDecision key={comparison.binding ?? "read-only"} initial={comparison} account={account} left={left} right={right} />
  </section>;
}

type ComparisonEvidenceProps = { account: string; left: RecommendationRef; right: RecommendationRef; binding: string; beforePublication?: boolean };

function ComparisonEvidence(props: ComparisonEvidenceProps) {
  const [opened, setOpened] = useState(false);
  return <section aria-label={props.beforePublication ? "Publication evidence availability" : "Evidence availability"}>
    {!opened && <><p>Evidence was not rechecked.</p><Button size="sm" onClick={() => setOpened(true)}>{props.beforePublication ? "Check evidence before publishing" : "Check evidence availability"}</Button></>}
    {opened && <CheckedComparisonEvidence {...props} />}
  </section>;
}

function CheckedComparisonEvidence({ account, left, right, binding, beforePublication }: ComparisonEvidenceProps) {
  const { result, reload } = useScopedRead(account, binding, () => checkRecommendationEvidence(account, left, right, binding),
    "Evidence status is unavailable for these two reports.");
  const label = {
    none_declared: "No scoped evidence grants were cited.",
    grant_scoped: "Cited grants are still limited to their named runs.",
    unavailable: "At least one cited grant is unavailable.",
  };
  return <>
    {!result && <p role="status">Checking cited grant availability…</p>}
    {result?.error && <p role="alert">{result.missingRoute ? "This Portal does not support this evidence check." : result.error}</p>}
    {result?.data && <div role="status">
      <p>{beforePublication ? "Selected provider’s report" : "First report"}: {label[result.data.left.status]}</p>
      <p>{beforePublication ? "Other report" : "Second report"}: {label[result.data.right.status]}</p>
      <p class="muted">This checks grant availability, not the claims or underlying excerpts.</p>
    </div>}
    {result && <Button size="sm" onClick={reload}>{beforePublication ? "Check publication evidence again" : "Check evidence again"}</Button>}
  </>;
}

function ComparisonDecision({ initial, account, left, right }: {
  initial: RecommendationComparison; account: string; left: RecommendationRef; right: RecommendationRef;
}) {
  const [report, setReport] = useState(initial);
  const [choice, setChoice] = useState<RecommendationChoice | "">("");
  const [reason, setReason] = useState("");
  const draft = useRef<{ choice: RecommendationChoice | ""; reason: string }>({ choice: "", reason: "" });
  const composingReason = useRef(false);
  const editReason = (text: string) => { draft.current.reason = text; setReason(text); };
  const [pending, setPending] = useState(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const alive = useRef(true);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const active = () => alive.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = report.left.isCurrent && report.right.isCurrent;
  const { binding, comparisonDecision: saved } = report;
  const save = async () => {
    const { choice, reason } = draft.current;
    if (!active() || busy.current || composingReason.current || needsCheck || !binding || !current || saved || !choice || !reason.trim()) return;
    busy.current = true;
    setPending(true); setMessage("");
    try {
      const decision = await saveRecommendationDecision(account, left, right, binding, choice, reason.trim());
      if (active()) setReport({ ...report, comparisonDecision: decision });
    } catch (e) {
      if (active()) {
        setMessage(`${toPortalError(e).message} Check Portal before sending again.`);
        setNeedsCheck(true);
      }
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  };
  const check = async () => {
    if (!active() || busy.current) return;
    busy.current = true;
    setPending(true); setMessage("");
    try {
      const fresh = await compareRecommendations(account, left, right, { fresh: true });
      if (fresh.binding !== binding) throw new Error("Portal could not confirm the same report pair.");
      if (active()) {
        setReport(fresh); setNeedsCheck(false);
        if (!fresh.comparisonDecision) setMessage("No decision was saved for these revisions.");
      }
    } catch (e) {
      if (active()) setMessage(toPortalError(e).message);
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  };
  if (!active()) return null;
  if (saved) {
    const outcome = saved.outcome;
    const label = outcome.kind === "preferred"
      ? `Preferred: ${outcome.workOrderId === left.order.id ? report.left.provider.name : report.right.provider.name}`
      : outcome.kind === "combine" ? "Combine recommendations" : "Defer for more evidence";
    return <section aria-label="Saved comparison decision">
      <h4>Decision saved</h4>
      <p><strong>{label}</strong> · {fmtTime(saved.at)}</p>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{saved.reason}</p>
      <p class="muted">This decision does not accept or share either delivery.</p>
      {current && <ProviderSummaryChooser key={saved.id} account={account} left={left} right={right} decision={saved} />}
    </section>;
  }
  if (!binding) return <p>This Portal supports comparison but cannot save a decision here.</p>;
  return <section aria-label="Record comparison decision">
    <h4>Record a decision</h4>
    <p>Saving records your choice against these revisions. It does not accept or share either delivery.</p>
    {!current && <p role="status">Choose current revisions to save a new decision.</p>}
    {(current || reason) && <>
      <label>Decision{" "}
        <select aria-label="Recommendation decision" value={choice} disabled={!current || pending || needsCheck}
          onChange={event => { draft.current.choice = event.currentTarget.value as RecommendationChoice | ""; setChoice(draft.current.choice); }}>
          <option value="">Select a decision</option>
          <option value="left">Prefer {report.left.provider.name}</option>
          <option value="right">Prefer {report.right.provider.name}</option>
          <option value="combine">Combine recommendations</option>
          <option value="defer">Defer for more evidence</option>
        </select>
      </label>
      <label style={{ display: "block", marginBlock: "var(--sp-2)" }}>Decision rationale
        <textarea aria-label="Decision rationale" rows={3} maxLength={500} value={reason}
          readOnly={!current || pending || needsCheck} style={{ display: "block", width: "100%" }}
          onCompositionStart={() => { composingReason.current = true; }}
          onCompositionEnd={event => { editReason(event.currentTarget.value); composingReason.current = false; }}
          onInput={event => editReason(event.currentTarget.value)} />
      </label>
    </>}
    {message && <p role="status">{message}</p>}
    {needsCheck ? <Button size="sm" disabled={pending} onClick={() => void check()}>Check for a saved decision</Button>
      : current && <Button size="sm" disabled={!choice || !reason.trim() || pending} onClick={() => void save()}>Save decision</Button>}
  </section>;
}

function ProviderSummaryChooser({ account, left, right, decision }: {
  account: string; left: RecommendationRef; right: RecommendationRef; decision: RecommendationDecision;
}) {
  const [chosen, choose] = useState("");
  const [opened, open] = useState("");
  const target = chosen === left.order.id ? left : chosen === right.order.id ? right : undefined;
  return <>
    <label style={{ display: "block", marginBlock: "var(--sp-2)" }}>Provider to preview{" "}
      <select aria-label="Provider to preview" value={chosen} onChange={e => { choose(e.currentTarget.value); open(""); }}>
        <option value="">Select provider</option>
        {[left, right].map(ref => <option key={ref.order.id} value={ref.order.id}>
          {ref.order.to.name} · Revision {ref.revision}
        </option>)}
      </select>
    </label>
    <Button size="sm" disabled={!target || chosen === opened} onClick={() => open(chosen)}>Preview summary</Button>
    {target && opened === chosen && <ProviderSummary key={opened} account={account} target={target}
      other={target === left ? right : left} decision={decision} />}
  </>;
}

const SUMMARY_OUTCOME_TEXT = {
  preferred: "Your report was preferred.",
  not_preferred: "Your report was not preferred.",
  combine: "The reviewer chose to combine recommendations.",
  defer: "The reviewer deferred the decision for more evidence.",
};

function ProviderSummary({ account, target, other, decision }: {
  account: string; target: RecommendationRef; other: RecommendationRef; decision: RecommendationDecision;
}) {
  const { result, reload } = useScopedRead(account, JSON.stringify([decision.binding, target.order.id, target.revision, other.order.id, other.revision]),
    () => previewRecommendationSummary(account, target, other, decision),
    "Preview unavailable. This Portal may not support summaries, or you may no longer review both reports.");
  const [checked, setChecked] = useState<ProviderSummaryPreview>();
  const [stage, setStage] = useState<"view" | "confirm" | "saving" | "needs_check" | "checking">("view");
  const [review, showReview] = useState<symbol>();
  const exactReview = useRef<symbol>();
  const setReview = (next: symbol | undefined) => {
    exactReview.current = next;
    showReview(next);
  };
  const [message, setMessage] = useState("");
  const alive = useRef(true);
  const busy = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const active = () => alive.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const preview = active() ? checked ?? result?.data : undefined;
  const publish = async () => {
    if (!active() || busy.current || !review || exactReview.current !== review || preview?.kind !== "ready") return;
    busy.current = true;
    setReview(undefined); setStage("saving"); setMessage("");
    try {
      const publishedAt = await publishRecommendationSummary(account, target, other, preview);
      if (active()) { setChecked({ kind: "published", outcome: preview.outcome, publishedAt }); setStage("view"); }
    } catch (e) {
      if (active()) { setMessage(`${toPortalError(e).message} Check Portal before trying again.`); setStage("needs_check"); }
    } finally { busy.current = false; }
  };
  const check = async () => {
    if (!active() || busy.current) return;
    busy.current = true;
    setStage("checking"); setMessage("");
    try {
      const latest = await previewRecommendationSummary(account, target, other, decision);
      if (active()) {
        setChecked(latest); setStage("view");
        if (latest.kind === "ready") setMessage("Portal has no publication for this preview. Nothing was resent.");
      }
    } catch (e) {
      if (active()) { setMessage(toPortalError(e).message); setStage("needs_check"); }
    } finally { busy.current = false; }
  };
  return <section aria-label="Provider summary preview">
    <h4>{target.order.to.name} · Revision {target.revision}</h4>
    {!result && <p role="status">Loading provider summary…</p>}
    {result?.error && <p role="alert">{result.error} <Button size="sm" onClick={reload}>Retry preview</Button></p>}
    {preview?.kind === "published" ? <p role="status">Published to {target.order.to.name} · {fmtTime(preview.publishedAt)}</p>
      : preview?.kind === "different_review" ? <p role="status">A different comparison already has a published summary for this revision.</p>
      : preview && stage !== "needs_check" && stage !== "checking" && stage !== "saving" && <p class="muted">Not shared</p>}
    {preview && preview.kind !== "different_review" && <p>{SUMMARY_OUTCOME_TEXT[preview.outcome]}</p>}
    {preview?.kind === "ready" && stage === "view" &&
      <Button size="sm" onClick={() => { if (!busy.current) { setReview(Symbol()); setStage("confirm"); } }}>Review publication</Button>}
    {preview?.kind === "ready" && stage === "confirm" && <>
      <p>Publish this outcome to {target.order.to.name}? Only this provider’s work order will show it. Your rationale and evidence check stay private.</p>
      <ComparisonEvidence account={account} left={target} right={other} binding={decision.binding} beforePublication />
      <Button size="sm" onClick={() => { if (review && exactReview.current === review) { setReview(undefined); setStage("view"); } }}>Cancel publication</Button>{" "}
      <Button size="sm" kind="primary" onClick={() => void publish()}>Publish summary</Button>
    </>}
    {stage === "saving" && <p role="status">Publishing the reviewed summary…</p>}
    {message && <p role="status">{message}</p>}
    {(stage === "needs_check" || stage === "checking") &&
      <Button size="sm" disabled={stage === "checking"} onClick={() => void check()}>Check publication</Button>}
  </section>;
}

function Orders({ direction, rows, onSelect }: {
  direction: "Sent" | "Received"; rows: WorkOrderSummary[]; onSelect: (row: WorkOrderSummary) => void;
}) {
  return <section aria-label={`${direction} work orders`}>
    <h3>{direction}</h3>
    {rows.length === 0 ? <p>No {direction.toLowerCase()} work orders.</p> : <ul class="portal-list">
      {rows.map(order => <li key={order.id} data-work-order-id={order.id} style={{ padding: "var(--sp-2) 0" }}>
        <strong>{order.objective}</strong>
        <p>{direction === "Sent" ? `To ${order.to.name}` : `From ${order.from.name}`} · {STATES.get(order.status) ?? "Status not available"}</p>
        {order.acceptanceHold?.scope === "new_acceptance_only" && <p>Acceptance held for goal review.</p>}
        <Button size="sm" label={`View timeline for ${order.objective} (${order.id})`} onClick={() => onSelect(order)}>View timeline</Button>
      </li>)}
    </ul>}
  </section>;
}

const FIXTURE_DISPATCH_LABEL: Record<WorkOrderFixtureDispatch["state"], string> = {
  not_queued: "No test job has been queued for this order.",
  queued: "Queued for a test runner.",
  needs_review: "Needs a fresh review before a runner can start it.",
  held: "Held before a runner could start it.",
  held_needs_review: "Held. This test job needs a fresh review before release.",
  claimed: "A test runner has claimed this job.",
  outcome_unknown: "The runner lost its lease. The outcome is unknown; Mini did not retry.",
  finished: "The test runner reported completion.",
  failed: "The test runner reported a failure.",
  revoked: "The test job was cancelled after access was withdrawn.",
  cancelled: "The test job was cancelled.",
  unavailable: "The status of this test job is unavailable.",
};

function TestDispatch({ account, order, receiving, viewer, dispatch, onRecorded }: {
  account: string; order: WorkOrderSummary; receiving: boolean; viewer?: string;
  dispatch: WorkOrderFixtureDispatch; onRecorded: (message: string) => void;
}) {
  const { result, reload } = useScopedRead(account, JSON.stringify([order.id, dispatch.dispatchId, dispatch.state]),
    () => dispatch.dispatchId && dispatch.state === "finished"
      ? fixtureDispatchControls.sharedResult(account, order.id, dispatch.dispatchId) : Promise.resolve(null),
    "Shared test result is unavailable.");
  const shared = result?.data;
  return <section aria-label="Shared test dispatch">
    <h4>Test dispatch</h4>
    <p role="status">{FIXTURE_DISPATCH_LABEL[dispatch.state]}</p>
    {dispatch.state === "finished" && <>
      {!result && <p role="status">Checking for a shared test result…</p>}
      {result?.error && <p role="alert">{result.error} <Button size="sm" onClick={reload}>Refresh test result</Button></p>}
      {shared === null && <p>No checked test result has been shared.</p>}
      {shared && <p>Shared test result: sum {shared.sum}. Checked against the built-in test. Test completed {fmtTime(shared.observedAt)}.</p>}
    </>}
    {receiving && viewer && order.canControlFixtureDispatch === true &&
      <FixtureDispatchAdmission key={JSON.stringify([account, viewer, order.id])}
        account={account} viewer={viewer} order={order.id} receiving={order.to}
        canQueue={order.status === "accepted" && dispatch.state === "not_queued"} onRecorded={onRecorded} />}
    {receiving && viewer && order.canControlFixtureDispatch === true && dispatch.dispatchId &&
      <FixtureDispatchControls key={JSON.stringify([account, viewer, order.id, dispatch.dispatchId])}
        account={account} viewer={viewer} order={order.id} dispatchId={dispatch.dispatchId}
        state={dispatch.state} requesting={order.from} canShareResult={order.status === "accepted" && shared === null}
        onRecorded={onRecorded} />}
  </section>;
}

function Timeline({ account, order, receiving, viewer, followUp, shiftMarker }: {
  account: string; order: WorkOrderSummary; receiving: boolean; viewer?: string; followUp?: WorkOrderReviewScope; shiftMarker?: ShiftMarkerOpening;
}) {
  const [verifying, setVerifying] = useState(false);
  const [savedDeliveryOpen, openSavedDelivery] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [composing, paintComposing] = useState(false);
  const composerOpen = useRef(false);
  const setComposing = (open: boolean) => { composerOpen.current = open; paintComposing(open); };
  const [dispatchNotice, setDispatchNotice] = useState("");
  const [focus, setFocus] = useState<number>();
  const [reportRevision, chooseReportRevision] = useState<number>();
  const { result, reload, isCurrent } = useScopedRead(account, order.id, () => workOrderHistory.open(account, order.id),
    "Timeline unavailable. This Portal may not support it, or you may no longer have access.", true);
  const timeline = result?.data;
  const revisions = timeline ? submittedRevisions(timeline.events) : [];
  // Keep the choice while checking, but retire it if a completed read no longer lists the exact revision.
  useLayoutEffect(() => {
    if (timeline && reportRevision !== undefined && !revisions.includes(reportRevision)) chooseReportRevision(undefined);
  }, [timeline, reportRevision]);
  const focusedRevision = focus !== undefined && revisions.length > 1 && revisions.includes(focus) ? focus : undefined;
  const milestones = timeline?.events.filter(event => {
    const revision = deliveryRevision(event);
    return focusedRevision === undefined || revision === undefined || revision === focusedRevision;
  }) ?? [];
  const listing = timeline?.serviceListing;
  const currentListing = listing?.currentListing;
  const assignment = receiving ? listing?.assignmentReview : undefined;
  const incoming = receiving && viewer && timeline?.incomingAssignmentOffer?.nomineeId === viewer ? timeline.incomingAssignmentOffer : undefined;
  const outgoing = receiving && viewer && timeline?.outgoingAssignmentOffer?.proposedBy === viewer ? timeline.outgoingAssignmentOffer : undefined;
  const recoveryWorkspace = receiving && timeline?.canRecoverAssignmentOffer && !assignment?.canCheckNominee ? mini.context?.workspace : undefined;
  return <section aria-label="Work order timeline">
    <h3>{order.objective}</h3>
    {order.acceptanceHold?.scope === "new_acceptance_only" && <p>Acceptance held for goal review. Running work is not affected.</p>}
    <p class="muted">Work order <code>{order.id}</code></p>
    {dispatchNotice && <p role="status">{dispatchNotice}</p>}
    {!result && <p role="status">Loading timeline…</p>}
    {result?.error && (result.missingRoute ? <>
      <p role="status">This Portal version does not show the shared timeline or later verification. You can still open the last saved delivery.</p>
      <Button size="sm" disabled={savedDeliveryOpen} onClick={() => openSavedDelivery(true)}>Open saved delivery</Button>
      {savedDeliveryOpen && <SavedDelivery key={JSON.stringify([account, order.id])} account={account} orderId={order.id} />}
    </> : <><p role="alert">{result.error}</p><Button onClick={reload}>Retry timeline</Button></>)}
    {incoming && <AssignmentIncoming key={JSON.stringify([account,incoming.id,incoming.nomineeId])} account={account}
      offer={incoming} allowDismiss={timeline?.canDismissAssignmentOffers === true} />}
    {outgoing && <AssignmentIncoming key={JSON.stringify([account,outgoing.id,outgoing.proposedBy])} account={account} offer={outgoing}
      outgoing allowDismiss={timeline?.canDismissAssignmentOffers === true} onSettled={reload} />}
    {recoveryWorkspace && viewer && <AssignmentOffer key={JSON.stringify([account, order.id, viewer])}
      account={account} lead={viewer} order={order.id} workspace={recoveryWorkspace} />}
    {listing && <section aria-label="Service listing and assignment">
      <h4>Service listing and assignment</h4>
      <p>This work order was opened from service listing revision {listing.pinnedRevision}.</p>
      {currentListing && currentListing.revision > listing.pinnedRevision && <>
        <p>The current service listing is revision {currentListing.revision}{currentListing.stewardChanged ? " and has a different steward" : ""}.</p>
        <p>The listing update did not reassign this work order.
          {currentListing.stewardChanged && order.status === "accepted" && " If the work needs a new owner, ask the receiving team to review its assignment."}</p>
      </>}
      {assignment && <section aria-label="Existing assignment review">
        <h5>Review existing assignment</h5>
        <p>Service stewardship moved to listing revision {assignment.stewardRevision}. The accepted order kept its existing assignment.</p>
        <p>{assignment.assigneeAccess === "can_write_tasks" ? "The assigned person still has task access in this workspace."
          : assignment.assigneeAccess === "needs_review" ? "The assigned person no longer has task access in this workspace."
          : "Portal has no recorded assignee for this order."}</p>
        <p>This does not move the order or carry over approvals or grants. Review any active job separately.</p>
        {assignment.canCheckNominee === true && <AssignmentNomineeReview key={JSON.stringify([account, order.id, viewer])} account={account} order={order.id} lead={viewer} />}
      </section>}
      <Button size="sm" disabled={composing} onClick={() => { if (!composerOpen.current) reload(); }}>Refresh listing status</Button>
      {composing && <p class="muted">Finish or close the report draft before refreshing the listing.</p>}
    </section>}
    {timeline && verifying && <VerificationCheckpoints account={account} order={order.id} viewer={viewer}
      onClose={() => { setVerifying(false); reload(); }} />}
    {timeline && !verifying && composing && <DeliverySubmission key={JSON.stringify([account,order.id,viewer])}
      account={account} person={viewer} order={order.id} workspace={order.to.id}
      onClose={() => { setComposing(false); reload(); }} />}
    {timeline && !verifying && !composing && <>
      {receiving && <Button size="sm" onClick={() => setComposing(true)}>
        {order.status === "accepted" ? "Prepare delivery report" : "Check delivery submission"}
      </Button>}
      {(order.status === "delivered" || timeline.events.some(event => event.step === "delivery_reviewed" && event.state === "accepted")) &&
        <Button size="sm" onClick={() => setVerifying(true)}>Open verification checkpoints</Button>}
      {timeline.fixtureDispatch && <TestDispatch account={account} order={order} receiving={receiving}
        viewer={viewer} dispatch={timeline.fixtureDispatch} onRecorded={message => { setDispatchNotice(message); reload(); }} />}
      <p>This history shows shared milestones. It does not include private Agent plans or tool activity.</p>
      {shiftMarker && <ShiftMilestoneReview key={JSON.stringify([account, shiftMarker.actor, shiftMarker.org, shiftMarker.origin,
          shiftMarker.workspace, order.id, order.from.id])} account={account}
        exact={{ orgId: shiftMarker.org, producingWorkspaceId: shiftMarker.workspace, requestingWorkspaceId: order.from.id, workOrderId: order.id }}
        isCurrent={() => !composerOpen.current && isCurrent() && shiftMarker.isCurrent()} />}
      <DeliveryRevisionChooser account={account} orderId={order.id} revisions={revisions} chosen={reportRevision}
        followUp={followUp && { ...followUp, isCurrent }} choose={revision => { if (isCurrent()) chooseReportRevision(revision); }} />
      {receiving && <ReceivedSummaryChooser account={account} orderId={order.id} revisions={revisions} />}
      {timeline.coverage.approvalReleases === "none_recorded" && <p class="muted">No release approvals were recorded for this order.</p>}
      {timeline.coverage.approvalReleases === "not_included" && <p class="muted">This Portal does not include release approvals in the timeline.</p>}
      {timeline.coverage.evidenceGrants === "none_recorded" && <p class="muted">No evidence grants were recorded for this order.</p>}
      <Button size="sm" onClick={() => setEvidenceOpen(v => !v)}>{evidenceOpen ? "Hide evidence retention" : "View evidence retention"}</Button>
      {evidenceOpen && <WorkOrderEvidenceLifecycle key={JSON.stringify([account, order.id])} account={account} orderId={order.id} />}

      {timeline.earlierEventsOmitted > 0 && <p role="note">{timeline.earlierEventsOmitted} earlier milestones are not shown.</p>}
      {revisions.length > 1 && <>
        <label>Focus shared timeline on delivery revision{" "}
          <select aria-label="Focus shared timeline on delivery revision" value={focusedRevision ?? ""} onChange={event => {
            const chosen = Number(event.currentTarget.value);
            setFocus(revisions.includes(chosen) ? chosen : undefined);
          }}>
            <option value="">All delivery revisions</option>
            {revisions.map(revision => <option key={revision} value={revision}>Delivery revision {revision}</option>)}
          </select>
        </label>
        {focusedRevision !== undefined && <p class="muted">Order-wide milestones are still shown. Other delivery revisions are hidden.</p>}
      </>}
      {milestones.length ? <ol aria-label="Shared milestones" style={{ paddingInlineStart: "var(--sp-5)" }}>
        {milestones.map(event => <Milestone key={event.id} event={event} />)}
      </ol> : <p>No shared milestones were recorded.</p>}
      <Button size="sm" onClick={reload}>Refresh timeline</Button>
    </>}
  </section>;
}

function DeliveryRevisionChooser({ account, orderId, revisions, chosen, choose, followUp }: { account: string; orderId: string;
  revisions: number[]; chosen?: number; choose: (revision: number | undefined) => void; followUp?: FollowUpOpening;
}) {
  const [opened, open] = useState<number>();
  const visit = useRef(0);
  const opening = visit.current;
  if (!revisions.length) return null;
  const active = chosen !== undefined && revisions.includes(chosen);
  return <section aria-label="Shared delivery reports">
    <h4>Shared delivery reports</h4>
    <label>Report revision{" "}
      <select value={active ? String(chosen) : ""} onChange={e => {
        visit.current++; choose(Number(e.currentTarget.value) || undefined); open(undefined);
      }}>
        <option value="">Choose an exact revision</option>
        {revisions.map(r => <option key={r} value={r}>Revision {r}</option>)}
      </select>
    </label>{" "}
    <Button size="sm" disabled={!active || chosen === opened} onClick={() => { visit.current++; open(chosen); }}>Open exact report</Button>
    {active && opened === chosen && opened !== undefined && <ExactDeliveryRevision
      key={JSON.stringify([account,orderId,opened])} account={account} orderId={orderId} number={opened}
      followUp={followUp && { ...followUp, opening, isCurrent: () => visit.current === opening && followUp.isCurrent() }} />}
  </section>;
}
const DELIVERY_VERDICTS = {accepted:"Accepted", rejected:"Rejected", revision_requested:"Revision requested"} as const;
function SavedDelivery({ account, orderId }: { account: string; orderId: string }) {
  const { result, reload } = useScopedRead(account, orderId, () => workOrderHistory.savedDelivery(account, orderId),
    "The saved delivery is unavailable. Check the work order and your access.");
  const report = result?.data;
  return <section aria-label="Saved delivery">
    {!result && <p role="status">Opening saved delivery…</p>}
    {result?.error && <><p role="alert">{result.error}</p><Button size="sm" onClick={reload}>Retry saved delivery</Button></>}
    {report === null && <p>No delivery report has been saved for this work order.</p>}
    {report && <>
      <h4>{report.title} · revision {report.number}</h4>
      <p>Saved delivery, read only. {report.verdict ? DELIVERY_VERDICTS[report.verdict] : "No review decision recorded."}</p>
      {report.sections.map((section, i) => <section key={i}>
        <h5>{section.heading}</h5><p style={{ whiteSpace: "pre-wrap" }}>{section.body || "No text supplied."}</p>
      </section>)}
    </>}
  </section>;
}
function ExactDeliveryRevision({ account, orderId, number, followUp }: {
  account: string; orderId: string; number: number; followUp?: FollowUpOpening;
}) {
  const {result, reload, isCurrent} = useScopedRead(account, JSON.stringify([orderId, number]), () => withFreshPortalReads(() => workOrderHistory.deliveryRevision(account, orderId, number)),
    "This delivery revision is unavailable. Check the selected work order and your access.");
  const data = result?.data;
  const r = data?.revision;
  const [confirmation, setConfirmation] = useState<"unconfirmed" | "recorded">();
  const blocked = confirmation !== undefined;
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(false);
  const check = () => { setChecking(true); reload(); };
  // Retrying the report must also recover an unsettled decision on that exact revision.
  const refresh = confirmation === "unconfirmed" ? check : reload;
  useEffect(() => {
    if (!checking || !result) return;
    setChecking(false);
    if (!data) return;
    setNotice(data.revision.verdict
      ? "Portal shows the recorded decision for this exact revision."
      : "Portal has not recorded a decision for this exact revision. Nothing was sent again.");
  }, [checking, result, data]);
  const acceptedAt = r?.verdict?.decision === "accepted" ? r.verdict.at : undefined;
  const source = followUp && r && data && r.number === data.currentRevision && !data.canReview &&
    r.checks.passed && !r.checks.superseded && acceptedAt !== undefined && Number.isSafeInteger(acceptedAt) &&
    acceptedAt > 0 && acceptedAt >= r.submittedAt && acceptedAt <= 8_640_000_000_000_000 ? {
      orgId: followUp.org, requesterWorkspaceId: followUp.workspace, workOrderId: orderId,
      revision: r.number, binding: r.binding, acceptedAt,
    } : undefined;
  return <section aria-label="Opened delivery report">
    {!result && <p role="status">Opening delivery revision…</p>}
    {result?.error && <><p role="alert">{result.error}</p><Button size="sm" onClick={refresh}>Retry report</Button></>}
    {data === null && <p>This Portal version does not open individual delivery revisions.</p>}
    {r && data && <>
      <h4>{r.artifact.title} · revision {r.number}</h4>
      <p>{r.number === data.currentRevision ? "Latest submitted report" : `Historical report. Latest submitted revision: ${data.currentRevision}.`}</p>
      <p class="muted">Submitted by {r.submittedBy.name} · {fmtTime(r.submittedAt)} · Contract revision {r.contractVersion}</p>
      <dl>
        <dt>Agent result</dt><dd>{r.run ? `${r.run.reported === "succeeded" ? "Success" : "Failure"} reported by the providing team; not verified by Portal.` : "No Agent result reported."}</dd>
        <dt>Contract checks</dt><dd>{r.checks.passed ? "Checks passed" : "Checks failed"}{r.checks.superseded && " when submitted; superseded for current review."}</dd>
        <dt>Reviewer decision</dt><dd>{r.verdict ? `${DELIVERY_VERDICTS[r.verdict.decision]} by ${r.verdict.by.name} · ${fmtTime(r.verdict.at)}` : "No decision on this revision."}</dd>
      </dl>
      {data.fixtureEvidence && <p role="note" aria-label="Checked test evidence on this revision">
        Checked local test result: sum {data.fixtureEvidence.sum} · {fmtTime(data.fixtureEvidence.observedAt)}.
      </p>}
      {!!r.verdict?.reasons.length && <ul aria-label="Reviewer reasons">{r.verdict.reasons.map((reason,i) => <li key={i}>{reason}</li>)}</ul>}
      {!!r.checks.results.length && <ul aria-label="Contract check details">{r.checks.results.map((check,i) => <li key={i}>
        {check.name}: {check.passed ? "Passed" : "Failed"}{check.detail && ` · ${check.detail}`}
      </li>)}</ul>}
      {r.artifact.sections.map((section,i) => <section key={i}>
        <h5>{section.heading}</h5><p style={{whiteSpace:"pre-wrap"}}>{section.body || "No text supplied."}</p>
      </section>)}
      {!!r.artifact.evidence.length && <ul aria-label="Report citations">{r.artifact.evidence.map((item,i) => <li key={i}>
        <strong>{item.source}</strong>{item.quote && <blockquote>{item.quote}</blockquote>}{item.url && <p><code>{item.url}</code></p>}
      </li>)}</ul>}
      {!!r.artifact.evidenceGrantIds?.length && <section aria-label="Declared evidence references">
        <h5>Declared evidence references</h5>
        <ul>{r.artifact.evidenceGrantIds.map(id => {
          const state = data.declaredEvidence?.find(entry => entry.id === id);
          return <li key={id}><code>{id}</code>{state
            ? <div>{SOURCE_LABELS[state.sourceState]} · {state.excerptRead === "unavailable"
              ? "Excerpt unavailable through this grant" : "Excerpt limited to its named run"}
              {state.recordedReads !== null && ` · ${state.recordedReads} recorded ${state.recordedReads === 1 ? "read" : "reads"}`}</div>
            : <div>Source status not available from this Portal.</div>}</li>;
        })}</ul>
        <p class="muted">Source access can change without changing the submitted report or its decision. References do not open original excerpts.</p>
      </section>}
      {!!r.artifact.checklist.length && <ul aria-label="Delivered checklist">{r.artifact.checklist.map((item,i) =>
        <li key={i}>{item.done ? "Checked" : "Not checked"}: {item.item}</li>)}</ul>}
      <p class="muted">Report digest: <code title={r.hash}>{r.hash.slice(0,16)}</code></p>
      {notice && <p role={blocked && !r.verdict ? "alert" : "status"}>{notice}</p>}
      {blocked && !r.verdict && <Button size="sm" onClick={check}>Check this exact decision</Button>}
      {data.canReview === true && r.number === data.currentRevision && !r.verdict && !r.checks.superseded && !blocked &&
        <ExactDeliveryDecision key={r.binding} account={account} opened={data} onBlocked={message => {
          setConfirmation("unconfirmed"); setNotice(message);
        }} onSaved={() => { setConfirmation("recorded"); setNotice("Decision recorded. Loading this exact revision."); reload(); }} />}
      {source && followUp && <ExactFollowUpPreview
        key={JSON.stringify([account, followUp.actor, followUp.origin, followUp.opening, source])}
        account={account} source={source} isCurrent={() => isCurrent() && followUp.isCurrent()} />}
      <Button size="sm" onClick={refresh}>Refresh this revision</Button>
    </>}
  </section>;
}

type FollowUpResult = { kind: "checking" | "unknown" | "denied" | "unavailable" } |
  { kind: "confirmed"; preview: AcceptedFollowUpPreview };

const previewHostScope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);

type ShiftMilestoneResult = { kind: "checking" | "denied" | "unavailable" | "unknown" } |
  { kind: "confirmed"; preview: ShiftMilestonePreview };

function ShiftMilestoneReview({ account, exact, isCurrent }: {
  account: string; exact: ShiftMilestoneIdentity; isCurrent: () => boolean;
}) {
  const [result, setResult] = useState<ShiftMilestoneResult>();
  const [retired, setRetired] = useState(false);
  const pending = useRef<AbortController>();
  const live = useRef(false);
  const hostScope = useRef(previewHostScope()).current;
  const sameScope = () => previewHostScope() === hostScope && getAccount() === account;
  const clear = () => {
    pending.current?.abort();
    pending.current = undefined;
  };
  useLayoutEffect(() => {
    live.current = true;
    const stop = mini.on?.("context", () => {
      if (sameScope()) return;
      live.current = false;
      clear();
      setResult(undefined);
      setRetired(true);
    });
    return () => { live.current = false; clear(); stop?.(); };
  }, []);
  const current = () => live.current && sameScope() && isCurrent();
  const check = async () => {
    if (!current() || pending.current) return;
    const call = new AbortController();
    pending.current = call;
    const here = () => current() && pending.current === call;
    setResult({ kind: "checking" });
    try {
      const preview = await readShiftMilestonePreview(account, exact, call.signal);
      if (here()) setResult({ kind: "confirmed", preview });
    } catch (error) {
      if (!here()) return;
      const e = toPortalError(error);
      const denied = [401, 403].includes(e.status) || ["unauthenticated", "forbidden"].includes(e.code);
      const unavailable = [404, 405].includes(e.status) || e.code === "not_found";
      setResult({ kind: denied ? "denied" : unavailable ? "unavailable" : "unknown" });
    } finally {
      if (pending.current === call) pending.current = undefined;
    }
  };
  if (retired || !sameScope() || !isCurrent()) return null;
  const preview = result?.kind === "confirmed" ? result.preview : undefined;
  return <section aria-label="Shift milestone preview">
    <Button size="sm" aria-disabled={result?.kind === "checking" || undefined} onClick={() => void check()}>
      {result?.kind === "checking" ? "Checking shift milestones…" : "Review shift milestones"}
    </Button>
    {result?.kind === "checking" && <p role="status">Checking the current delivery…</p>}
    {preview && <>
      <h4>Shared delivery revision {preview.revision} when checked</h4>
      <dl>
        <dt>Delivery submitted</dt><dd>{fmtTime(preview.submittedAt)}</dd>
        <dt>Delivery reviewed</dt><dd>{preview.verdict
          ? `${DELIVERY_VERDICTS[preview.verdict.decision]} · ${fmtTime(preview.verdict.at)}`
          : "No verdict was recorded for this revision when checked."}</dd>
      </dl>
      <p role="status">A future marker would be visible to the two teams on this work order while they have access. Nothing has been shared by this preview.</p>
    </>}
    {result && !preview && result.kind !== "checking" && <p role="status">
      {result.kind === "denied" ? "Portal did not allow this preview." : result.kind === "unavailable"
        ? "The shift milestone preview is unavailable in this Portal view." : "Portal could not confirm the shift milestones. Try again."}
      {" Nothing has been shared by this preview."}
    </p>}
  </section>;
}

function ExactFollowUpPreview({ account, source, isCurrent }: {
  account: string; source: AcceptedFollowUpIdentity; isCurrent: () => boolean;
}) {
  const [taskId, showTaskId] = useState("");
  const draft = useRef("");
  const pending = useRef<AbortController>();
  const live = useRef(false);
  const [retired, setRetired] = useState(false);
  const [result, setResult] = useState<FollowUpResult>();
  const [composing, setComposing] = useState(false);
  const inComposition = useRef(false);
  const hostScope = useRef(previewHostScope()).current;
  const clear = () => {
    pending.current?.abort();
    pending.current = undefined;
  };
  useLayoutEffect(() => {
    live.current = true;
    const stop = mini.on?.("context", () => {
      if (previewHostScope() === hostScope && getAccount() === account) return;
      live.current = false;
      clear();
      draft.current = "";
      showTaskId("");
      setResult(undefined);
      setRetired(true);
    });
    return () => { live.current = false; clear(); stop?.(); };
  }, []);
  const current = () => live.current && getAccount() === account && previewHostScope() === hostScope && isCurrent();
  const edit = (value: string) => {
    if (!current() || value === draft.current) return;
    clear();
    draft.current = value;
    showTaskId(value);
    setResult(undefined);
  };
  const check = async () => {
    const exactTask = draft.current.trim();
    if (!current() || inComposition.current || !isExactFollowUpTaskId(exactTask) || pending.current) return;
    const call = new AbortController();
    pending.current = call;
    const stillHere = () => current() && pending.current === call;
    setResult({ kind: "checking" });
    try {
      const preview = await readAcceptedFollowUpPreview(account, source, exactTask, call.signal);
      if (stillHere()) setResult({ kind: "confirmed", preview });
    } catch (error) {
      if (!stillHere()) return;
      const e = toPortalError(error);
      const denied = [401, 403].includes(e.status) || ["unauthenticated", "forbidden"].includes(e.code);
      const unavailable = [404, 405].includes(e.status) || e.code === "not_found";
      setResult({ kind: denied ? "denied" : unavailable ? "unavailable" : "unknown" });
    } finally {
      if (pending.current === call) pending.current = undefined;
    }
  };
  if (retired || getAccount() !== account || previewHostScope() !== hostScope || !isCurrent()) return null;
  const preview = result?.kind === "confirmed" ? result.preview : undefined;
  return <section aria-label="Follow-up task preview">
    <h5>Preview a follow-up task</h5>
    <p>Enter the exact Mini task ID (starts with tsk_), not its title or a link. This preview does not create a link or change the task.</p>
    <label>Task ID{" "}<input value={taskId} maxLength={128} autoComplete="off" spellcheck={false}
      onInput={e => edit(e.currentTarget.value)}
      onCompositionStart={() => {
        if (!current()) return;
        inComposition.current = true;
        setComposing(true);
        clear();
        setResult(undefined);
      }}
      onCompositionEnd={e => {
        if (!current() || !inComposition.current) return;
        inComposition.current = false;
        setComposing(false);
        edit(e.currentTarget.value);
      }} /></label>{" "}
    <Button size="sm" disabled={composing || result?.kind === "checking" || !isExactFollowUpTaskId(taskId.trim())} onClick={() => void check()}>
      {result?.kind === "checking" ? "Checking follow-up task…" : "Check follow-up task"}
    </Button>
    {preview ? <p role="status">
      <b>{preview.taskTitle}</b> · {preview.projectName}. Accepted report revision {preview.revision},{" "}
      <time dateTime={new Date(preview.acceptedAt).toISOString()}>{new Date(preview.acceptedAt).toLocaleString()}</time>. No link was created.
    </p> : result && result.kind !== "checking" && <p role="status">
      {result.kind === "denied" ? "Portal did not allow this preview." : result.kind === "unavailable"
        ? "The exact accepted report or task preview is unavailable." : "Portal could not verify this preview. Check the task ID or try again."}
      {" No link was created."}
    </p>}
  </section>;
}

function ExactDeliveryDecision({ account, opened, onBlocked, onSaved }: {
  account: string; opened: WorkOrderDeliveryRevision; onBlocked: (message:string) => void; onSaved: () => void;
}) {
  const [review, showReview] = useState<{ decision: DeliveryDecision }>();
  const exactReview = useRef<typeof review>();
  const decision = review?.decision;
  const [reason, showReason] = useState("");
  const currentReason = useRef("");
  const [composingReason, paintComposingReason] = useState(false);
  const reasonComposition = useRef(false);
  const setComposingReason = (next: boolean) => { reasonComposition.current = next; paintComposingReason(next); };
  const setReason = (next: string) => { currentReason.current = next; showReason(next); };
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const live = useRef(false);
  const workspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && account === getAccount() && workspace === mini.context?.workspace;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const choose = (next: DeliveryDecision) => {
    if (!lock.current && !exactReview.current) {
      const review = { decision: next };
      exactReview.current = review;
      showReview(review);
      setComposingReason(false);
      setReason("");
    }
  };
  const cancel = () => {
    if (lock.current || !review || exactReview.current !== review) return;
    exactReview.current = undefined;
    showReview(undefined);
    setComposingReason(false);
  };
  const validReason = (text: string) => text.length > 0 && Array.from(text).length <= 500;
  const ready = decision === "accepted" ? opened.revision.checks.passed : validReason(reason.trim());
  const confirm = async () => {
    if (!review || exactReview.current !== review || reasonComposition.current || lock.current || !current() || !opened.canReview) return;
    const { decision } = review;
    const clean = currentReason.current.trim();
    if (decision === "accepted" ? !opened.revision.checks.passed : !validReason(clean)) return;
    exactReview.current = undefined;
    lock.current = true;
    setBusy(true);
    try {
      await workOrderHistory.reviewDeliveryRevision(account, opened, decision, decision === "accepted" ? [] : [clean]);
      if (current()) onSaved();
    } catch (e) {
      if (current()) {
        const error = toPortalError(e);
        if (error.code === "conflict") onBlocked(`${error.message} No decision was recorded by this request.`);
        else onBlocked("Portal did not confirm the decision. Check this exact revision without sending it again.");
      }
    } finally { lock.current = false; if (current()) setBusy(false); }
  };
  return <section aria-label="Delivery review controls">
    {!decision ? <>
      <Button size="sm" disabled={!opened.revision.checks.passed} onClick={() => choose("accepted")}>Accept delivery</Button>{" "}
      <Button size="sm" onClick={() => choose("rejected")}>Reject delivery</Button>{" "}
      <Button size="sm" onClick={() => choose("revision_requested")}>Request delivery revision</Button>
      {!opened.revision.checks.passed && <p>A failed contract check prevents acceptance.</p>}
    </> : <fieldset class="portal-fieldset" aria-label="Confirm delivery decision">
      <p>{decision === "accepted" ? "Accept and close the work order for" : decision === "rejected"
        ? "Reject" : "Request changes to"} {opened.revision.artifact.title} · revision {opened.revision.number}?</p>
      {decision !== "accepted" && <label>Reason <textarea maxLength={500} disabled={busy} value={reason}
        onInput={e => { if (!lock.current && review === exactReview.current) setReason(e.currentTarget.value); }}
        onCompositionStart={() => { if (!lock.current && review === exactReview.current) setComposingReason(true); }}
        onCompositionEnd={e => {
          if (lock.current || review !== exactReview.current || !reasonComposition.current) return;
          setReason(e.currentTarget.value);
          setComposingReason(false);
        }} /></label>}
      <Button size="sm" kind="primary" disabled={busy || composingReason || !ready} onClick={confirm}>Confirm delivery decision</Button>{" "}
      <Button size="sm" disabled={busy} onClick={cancel}>Cancel delivery decision</Button>
    </fieldset>}
  </section>;
}

const GRANT_LABELS = {
  active:"Grant active", revoked:"Grant revoked", expired:"Grant expired", closed:"Work order closed",
  source_gone:"Source no longer shared", lapsed:"Lender access ended",
} as const;
const SOURCE_LABELS = {shared:"Source shared", revoked:"Source revoked", expired:"Source expired", unavailable:"Source unavailable"} as const;

function WorkOrderEvidenceLifecycle({ account, orderId }: { account: string; orderId: string }) {
  const {result, reload} = useScopedRead(account, orderId, () => workOrderHistory.evidenceLifecycle(account, orderId),
    "This work order’s evidence status is unavailable. Check your workspace access.");
  const rows = result?.data?.grants;
  return <section aria-label="Evidence retention">
    <h4>Evidence retention</h4>
    {!result && <p role="status">Checking evidence retention…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data === null && <p>This Portal version does not show evidence retention. Ask an admin to update Portal.</p>}
    {rows && (rows.length ? <>
      <p>Portal keeps the grant record and read count. It cannot recall past reads or track copies made elsewhere.</p>
      <ul class="portal-list gap">{rows.map(row => <li key={row.id}>
        <strong>{row.sourceTitle}</strong>
        <div>{SOURCE_LABELS[row.retention.sourceState]} · {GRANT_LABELS[row.status]}</div>
        <div>{row.retention.excerptRead === "grant_scoped" ? "Excerpt available only through the named run" : "Excerpt no longer available through this grant"}</div>
        <div class="muted">{row.recordedReads} recorded {row.recordedReads === 1 ? "read" : "reads"} · Grant expiry {fmtTime(row.expiresAt)}</div>
        {row.retainedReport && <div>
          Declared in accepted report · revision {row.retainedReport.revision}
          {" "}<code title="Accepted report ID">{row.retainedReport.deliverableId}</code>
          <div class="muted">This is the accepted report’s reference. It does not reopen the source or prove what the Agent used.</div>
        </div>}
      </li>)}</ul>
    </> : <p>No evidence grants were recorded for this order.</p>)}
    {result && result.data !== null && <Button size="sm" onClick={reload}>Refresh evidence retention</Button>}
  </section>;
}

function ReceivedSummaryChooser({ account, orderId, revisions }: { account: string; orderId: string; revisions: number[] }) {
  const [selected, select] = useState<number>();
  const [opened, open] = useState<number>();
  if (!revisions.length) return null;
  const ready = selected !== undefined && revisions.includes(selected);
  return <section aria-label="Published recommendation summary">
    <h4>Published recommendation summary</h4>
    <label>Revision{" "}
      <select aria-label="Published summary revision" value={ready ? selected : ""} onChange={e => {
        select(Number(e.currentTarget.value) || undefined);
        open(undefined);
      }}>
        <option value="">Select a revision</option>
        {revisions.map(revision => <option key={revision} value={revision}>Revision {revision}</option>)}
      </select>
    </label>{" "}
    <Button size="sm" disabled={!ready || selected === opened} onClick={() => open(selected)}>View published summary</Button>
    {ready && opened !== undefined && opened === selected && <ReceivedSummary key={opened}
      account={account} orderId={orderId} revision={opened} />}
  </section>;
}

function ReceivedSummary({ account, orderId, revision }: { account: string; orderId: string; revision: number }) {
  const { result, reload } = useScopedRead(account, JSON.stringify([orderId, revision]),
    () => readPublishedRecommendationSummary(account, orderId, revision),
    "Summary unavailable. This Portal may not support published summaries, or you may no longer have access.");
  if (!result) return <p role="status">Loading published summary…</p>;
  if (result.error) return <p role="alert">{result.error} <Button size="sm" onClick={reload}>Retry summary</Button></p>;
  const summary = result.data;
  return <>
    {summary ? <>
      <p class="muted">Revision {revision} · Published {fmtTime(summary.publishedAt)}</p>
      <p>{SUMMARY_OUTCOME_TEXT[summary.outcome]}</p>
      <p class="muted">This summary does not accept or reject the delivery.</p>
    </> : <p>No summary has been published for revision {revision}.</p>}
    <Button size="sm" onClick={reload}>Check for published summary</Button>
  </>;
}

const milestoneRecommendation = new Map([
  ["preferred", "The reviewer preferred this report."],
  ["not_preferred", "The reviewer did not prefer this report."],
  ["combine", "The reviewer chose to combine recommendations."],
  ["defer", "The reviewer deferred the decision for more evidence."],
]);

function Milestone({ event }: { event: WorkOrderTimelineEvent }) {
  const reported = event.certainty === "reported";
  const unknown = event.certainty === "unknown";
  const status = event.state ? STATES.get(event.state) : undefined;
  const version = milestoneVersion(event);
  return <li style={{ padding: "var(--sp-2) 0", borderBottom: "1px solid var(--hair)" }}>
    <strong>{STEPS.get(event.step) ?? "Shared milestone"}</strong>{" "}
    <Pill kind={unknown ? "warn" : "neutral"}>{unknown ? "Unknown" : reported ? "Team report" : "Recorded by Portal"}</Pill>
    <p class="muted">{fmtTime(event.at)}{event.actor?.name ? ` · ${event.actor.name}` : ""}{version ? ` · ${version}` : ""}</p>
    {event.source !== "workOrder" && <p class="muted" style={{ overflowWrap: "anywhere" }}>Record <code>{event.recordId}</code></p>}
    {reported && (event.step === "verification_reported"
      ? <p>{event.state === "failed" ? "The providing team reported a failed verification."
        : event.state === "passed" ? "The providing team reported a passing verification."
        : "The providing team did not confirm the verification outcome."} Portal did not observe the run. Which checks ran was not reported.</p>
      : <p>{status ?? "Outcome reported"}. Portal did not observe the run.</p>)}
    {event.step === "fixture_result_shared" && <p>This is a shared test result, not a record of an Agent run.</p>}
    {event.source === "recommendationSummary" && event.step === "recommendation_summary_published" &&
      <p>{milestoneRecommendation.get(event.state ?? "")} This does not accept or reject the delivery.</p>}
    {unknown && <p>No run outcome was reported for this revision.</p>}
    {status && !reported && !unknown && <p>{status}</p>}
    {!event.actor && event.step === "first_evidence_read" && <p>The first read was recorded, but the reader’s identity is no longer retained.</p>}
  </li>;
}
