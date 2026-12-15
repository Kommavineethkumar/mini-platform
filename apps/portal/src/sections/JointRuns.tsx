import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Card, Field, Pill, Select } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, PageHead, run, useResource, type Resource } from "../kitx";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import { formatUsd } from "../gateway";
import { actionsFor, agreementRows, blankPropose, gapText, proposeBody, sponsorLine, stateLabel, validatePropose, type JointRun, type ProposeDraft } from "../jointRun";
import type { Workspace } from "../types";
import { useJointProposal } from "../useJointProposal";
import { useJointApproval, useJointSettlement } from "../useJointApproval";

const money = (m?: number | null) => (m == null ? "unknown" : formatUsd(m));
const ledgerMoney = (m?: number | null) => m == null ? "unknown" : (m / 1_000_000).toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6,
});

export function JointRuns() {
  const s = useSession();
  const org = bare(s.org.id);
  return <JointRunsView key={JSON.stringify([s.account,s.me.user.id,org])} account={s.account} person={s.me.user.id} org={org} reviewId={s.nav.params.jointRun} />;
}

function JointRunsView({ account, person, org, reviewId }: { account: string; person: string; org: string; reviewId?: string }) {
  const proposal = useJointProposal({ account, person, org });
  const res = useResource(() => api.jointRuns(account, org), [account, org]);
  const wsRes = useResource<Workspace[]>(() => api.workspaces(org, account), [account, org]);
  const [starting, setStarting] = useState(false);
  const reviewMatches = reviewId && !res.loading && !res.error ? res.data?.filter(r => r.id === reviewId) : undefined;
  const selectedRun = reviewMatches?.length === 1 ? reviewMatches[0] : undefined;
  if (api.getAccount() !== account) return null;
  return (
    <Page>
      <PageHead icon="layers" title="Runs with partners" sub="One job shared by two teams: agree first which workspace pays, then settle the costs once."
        right={<Button kind="primary" disabled={proposal.busy || !!proposal.pending} onClick={() => setStarting(true)}>Propose who pays</Button>} />
      {proposal.pending && <Card>
        <p>Saved check for work order {proposal.pending.order} · ceiling {money(proposal.pending.ceiling)}.</p>
        <Button disabled={proposal.busy} onClick={() => void proposal.check().then(ok => { if (ok) { setStarting(false); void res.reload(); } })}>Check that the proposal was saved</Button>
      </Card>}
      {proposal.error && <div role="alert">{proposal.error}{" "}
        {proposal.canRetryLoad && <Button size="sm" onClick={proposal.retryLoad}>Retry saved proposal check</Button>}
      </div>}
      {proposal.receipt && <p role="status">Proposal recorded for {proposal.receipt.workOrder.id} · ceiling {money(proposal.receipt.ceilingMicros)}.</p>}
      {starting && <Propose account={account} roster={wsRes} canSend={proposal.ready && !proposal.pending && !proposal.busy}
        busy={proposal.busy} awaitingReceipt={!!proposal.pending}
        onSubmit={async body => { if (await proposal.send(body)) { setStarting(false); void res.reload(); } }} onCancel={() => setStarting(false)} />}
      {reviewMatches && !selectedRun && <p role="status">The run selected in Approvals is not in the current list.</p>}
      <Async res={res} rows={3} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="layers" title="No joint runs" sub="Only the teams involved in a run see it." />}>
        {(list) => <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          {(selectedRun ? [selectedRun, ...list.filter(r => r !== selectedRun)] : list).map(r =>
            <div key={JSON.stringify([r.id, r.roles.sponsor, r.roles.requester])} role={r === selectedRun ? "region" : undefined}
              aria-label={r === selectedRun ? "Selected joint run review" : undefined}>
              {r === selectedRun && <p class="muted">Selected in Approvals</p>}
              <Run account={account} person={person} org={org} r={r} onChanged={() => void res.reload()} />
            </div>)}
        </div>}
      </Async>
    </Page>
  );
}

function Propose({ account, roster, canSend, busy, awaitingReceipt, onSubmit, onCancel }: {
  account: string; roster: Resource<Workspace[]>; canSend: boolean; busy: boolean; awaitingReceipt: boolean; onSubmit: (body: ReturnType<typeof proposeBody>) => Promise<void>; onCancel: () => void;
}) {
  const [d, setD] = useState<ProposeDraft>(blankPropose());
  const [requesting, setRequesting] = useState("");
  const currentDraft = useRef(d);
  const currentRequester = useRef(requesting);
  const [show, setShow] = useState(false);
  const closed = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const cancel = () => {
    if (closed.current || busy) return;
    closed.current = true;
    onCancel();
  };
  const locked = busy || awaitingReceipt;
  const checkingRoster = useRef(false);
  const rosterError = useRef(roster.error);
  rosterError.current = roster.error;
  const rosterKnown = !roster.loading && !roster.error && roster.data !== undefined;
  const workspaces = rosterKnown ? roster.data ?? [] : [];
  const retryRoster = async () => {
    if (closed.current || api.getAccount() !== account || locked || checkingRoster.current || roster.loading ||
        !roster.error || rosterError.current !== roster.error) return;
    checkingRoster.current = true;
    try { await roster.reload(); } finally { checkingRoster.current = false; }
  };
  const orderRes = useResource(async () => ({
    requesting, sent: (await api.workOrderHistory.list(account, requesting)).sent,
  }), [account, requesting], !requesting);
  const retryingOrders = useRef(new Set<string>());
  const orderError = useRef(orderRes.error);
  orderError.current = orderRes.error;
  const retryOrders = async () => {
    if (closed.current || api.getAccount() !== account || locked || !requesting || currentRequester.current !== requesting ||
        orderRes.loading || !orderRes.error || orderError.current !== orderRes.error || retryingOrders.current.has(requesting)) return;
    retryingOrders.current.add(requesting);
    try { await orderRes.reload(); } finally { retryingOrders.current.delete(requesting); }
  };
  const orders = !orderRes.loading && !orderRes.error && orderRes.data?.requesting === requesting
    ? orderRes.data.sent.filter(order => order.status === "accepted" && order.from.id === requesting &&
      typeof order.to.id === "string" && !!order.to.id && order.to.id !== requesting) : [];
  const selected = orders.find(order => order.id === d.workOrderId);
  const options = useMemo(() => [{ value: "", label: "Choose…" }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))], [workspaces]);
  const errors = validatePropose(d);
  if (!requesting) errors.requesting = "Choose the requesting workspace.";
  if (!selected) errors.workOrderId = "Choose an accepted work order.";
  if (!workspaces.some(workspace => workspace.id === d.sponsorId)) errors.sponsorId = "Choose the sponsoring workspace.";
  const set = (k: keyof ProposeDraft) => (v: string) => {
    currentDraft.current = { ...currentDraft.current, [k]: v };
    setD(currentDraft.current);
  };
  const err = (k: string) => (show ? errors[k] : undefined);
  const submit = () => {
    if (closed.current) return;
    setShow(true);
    const draft = currentDraft.current;
    const order = orders.find(order => order.id === draft.workOrderId && order.from.id === currentRequester.current);
    if (!canSend || api.getAccount() !== account || !order || Object.keys(validatePropose(draft)).length ||
        !workspaces.some(workspace => workspace.id === draft.sponsorId)) return;
    const body = proposeBody(draft, order.from.id, order.to.id, `jr-${crypto.randomUUID()}`);
    void onSubmit(body);
  };
  return (
    <Card>
      {roster.loading && <p role="status">Checking workspaces…</p>}
      {roster.error && <p role="alert">Couldn’t load workspaces for this proposal.{" "}
        <Button size="sm" disabled={locked} onClick={() => void retryRoster()}>Retry workspaces</Button>
      </p>}
      {rosterKnown && !workspaces.length && <p>There are no workspaces to choose for this proposal.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "var(--sp-35)" }}>
        <Select label="Requesting workspace" disabled={locked || !rosterKnown || !workspaces.length} value={requesting} options={options} onChange={value => {
          currentRequester.current = value;
          setRequesting(value); set("workOrderId")("");
        }} />
        <Select label="Accepted work order" value={selected?.id ?? ""} disabled={locked || !orders.length}
          options={[{ value: "", label: orderRes.loading ? "Loading accepted work orders…" : "Choose the exact work order…" },
            ...orders.map(order => ({ value: order.id, label: `${order.objective} · ${order.to.name} (${order.id})` }))]}
          onChange={set("workOrderId")} />
        <Select label="Who pays (the sponsor)" disabled={locked || !rosterKnown || !workspaces.length} value={d.sponsorId} options={options} onChange={set("sponsorId")} />
        <Field label="Cost ceiling (USD)" disabled={locked} value={d.ceilingUsd} onInput={set("ceilingUsd")} error={err("ceiling")} />
        <Field label="Model (for the estimate)" disabled={locked} mono value={d.model} onInput={set("model")} />
        <Field label="Expected input tokens" disabled={locked} value={d.inputTokens} onInput={set("inputTokens")} error={err("inputTokens")} />
        <Field label="Expected output tokens" disabled={locked} value={d.outputTokens} onInput={set("outputTokens")} error={err("outputTokens")} />
      </div>
      {requesting && orderRes.loading && <p role="status">Checking accepted work orders…</p>}
      {requesting && orderRes.error && <div role="alert">Couldn’t verify work orders for this workspace.{" "}
        <Button size="sm" disabled={locked || orderRes.loading} onClick={() => void retryOrders()}>Retry work orders</Button>
      </div>}
      {requesting && !orderRes.loading && !orderRes.error && orderRes.data?.requesting === requesting && !orders.length &&
        <p>No accepted work orders sent by this workspace.</p>}
      {show && (err("requesting") || err("workOrderId") || err("sponsorId")) && <Note icon="warn">{err("requesting") ?? err("workOrderId") ?? err("sponsorId")}</Note>}
      <Note icon="info">Only amounts and references go in. Prompts and customer inputs stay out of the receipt.</Note>
      {locked && <p role="status">{busy ? "Sending the reviewed proposal or checking its receipt…" : "Check the saved receipt before proposing again."}</p>}
      <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
        <Button disabled={busy} onClick={cancel}>Cancel</Button>
        <Button kind="primary" disabled={!canSend || !selected} onClick={submit}>Propose</Button>
      </div>
    </Card>
  );
}

function Run({ account, person, org, r, onChanged }: { account: string; person: string; org: string; r: JointRun; onChanged: () => void }) {
  const approval = useJointApproval(account, person, org, r.id, r.roles.sponsor);
  const settlement = useJointSettlement(account, person, org, r.id, r.roles.requester || r.roles.sponsor);
  const [decision, setDecision] = useState<"approval" | "closing">();
  const deciding = useRef<typeof decision>();
  const [note, setNote] = useState("");
  const can = actionsFor(r);
  const decide = async (kind: NonNullable<typeof decision>, work: () => Promise<unknown>) => {
    if (deciding.current) return;
    deciding.current = kind; setDecision(kind);
    try { await work(); }
    finally { deciding.current = undefined; setDecision(undefined); }
  };
  const approvalDecision = (check = false) => void decide("approval", async () => {
    const ok = check ? await approval.check() : await approval.submit(r);
    if (ok) onChanged();
  });
  const decline = () => void decide("closing", () =>
    run({ done: "Declined. Nobody else pays instead." }, () => api.declineJointRun(account, org, r.id, note), onChanged));
  const cancel = () => void decide("closing", () =>
    run({ done: "Cancelled." }, () => api.decideJointRun(account, org, r.id, "cancel"), onChanged));
  const st = r.statement;
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <strong style={{ flex: 1 }}>{r.workOrder.id}</strong>
        <Pill kind={r.state === "approved" || r.state === "reconciled" ? "ok" : r.state === "proposed" ? "warn" : "neutral"} dot>{stateLabel(r.state)}</Pill>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {r.requestingWorkspace.name ?? "A team"} requests · {r.producingWorkspace.name ?? "A team"} produces
        {r.sponsorWorkspace ? ` · ${r.sponsorWorkspace.name ?? "Sponsor"} pays` : r.funded ? " · funded" : " · not funded"}
      </div>
      <Agreement r={r} />
      {r.ceilingMicros != null && r.estimate && (
        <div style={{ fontSize: "var(--fs-sm)" }}>
          Ceiling {money(r.ceilingMicros)} · estimate {money(r.estimate.micros)}
          {r.estimate.gap ? ` (${gapText(r.estimate.gap)})` : r.estimate.basis.rates ? ` from ${r.estimate.basis.model} at ${money(r.estimate.basis.rates.inputMicrosPerMtok)} in / ${money(r.estimate.basis.rates.outputMicrosPerMtok)} out per million tokens (${r.estimate.basis.priceSource})` : ""}
          {r.estimate.exceedsCeiling ? " · above the ceiling" : ""}
        </div>
      )}
      {r.roles.sponsor && r.state === "proposed" && <Note icon="info">{sponsorLine(r)}</Note>}
      {r.roles.sponsor && approval.pending && <div>
        <p>Saved approval check for {approval.pending.order} · ceiling {money(approval.pending.ceiling)}.</p>
        <Button disabled={!!decision || approval.busy} onClick={() => approvalDecision(true)}>Check that the approval was saved</Button>
      </div>}
      {r.roles.sponsor && approval.error && <div role="alert">{approval.error}{" "}
        {approval.canRetryLoad && <Button size="sm" onClick={approval.retryLoad}>Retry saved approval check</Button>}
      </div>}
      {r.roles.sponsor && approval.receipt && <p role="status">Approval recorded for {approval.receipt.reviewed.order} · original reservation {money(approval.receipt.reviewed.ceiling)}.</p>}
      {settlement.pending && <div>
        <p>Saved settlement check for {settlement.pending.order}.</p>
        <Button disabled={settlement.busy} onClick={() => void settlement.check().then(ok => { if (ok) onChanged(); })}>Check that the costs were settled</Button>
      </div>}
      {settlement.error && <div role="alert">{settlement.error}{" "}
        {settlement.canRetryLoad && <Button size="sm" onClick={settlement.retryLoad}>Retry saved settlement check</Button>}
      </div>}
      {settlement.receipt && <p role="status">
        {settlement.receipt.result.settlementReceipt?.by === person ? "Settlement recorded" : "Another owner recorded settlement"}
        {" for "}{settlement.receipt.reviewed.order} · charged {ledgerMoney(settlement.receipt.result.statement?.chargedMicros)} · released {ledgerMoney(settlement.receipt.result.statement?.releasedMicros)}.
      </p>}
      {can.reconcile && !r.settlementReview && !settlement.pending && <Note icon="info">
        {st?.gaps ? "Report the missing usage or cost before reconciling." : "This Portal does not provide a reviewed settlement. Update Portal before reconciling here."}
      </Note>}
      {st && (
        <div style={{ fontSize: "var(--fs-sm)" }}>
          Reserved {ledgerMoney(st.reservedMicros)} · charged {ledgerMoney(st.chargedMicros)} · held {ledgerMoney(st.heldMicros)} · released {ledgerMoney(st.releasedMicros)}
          {st.unfundedMicros > 0 ? ` · ${ledgerMoney(st.unfundedMicros)} over the reservation, not billed` : ""}
          {st.gaps > 0 ? ` · ${st.gaps} attempt${st.gaps === 1 ? "" : "s"} without a known cost` : ""}
        </div>
      )}
      {!r.roles.sponsor && !r.roles.requester && <Note icon="lock">You can see the work and whether it is funded. Billing detail is for the requesting and sponsoring teams.</Note>}
      {r.attempts.length > 0 && (
        <ul class="portal-list" aria-label="Attempts">
          {r.attempts.map((a) => (
            <li key={a.attemptId} class="portal-row">
              <span style={{ flex: 1 }}>{a.attemptId}{a.retryOf ? ` (retry of ${a.retryOf})` : ""} · {a.outcome}</span>
              <span class="muted">{a.costMicros !== undefined ? (a.gap ? gapText(a.gap) : money(a.costMicros)) : a.usageReported ? "usage reported" : "no usage reported"}</span>
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
        {can.decline && <Field label="" placeholder="Reason (optional)" value={note} onInput={setNote} />}
        {can.decline && <Button disabled={!!decision} onClick={decline}>Decline</Button>}
        {can.approve && <Button kind="primary" disabled={!!decision || approval.busy || !approval.ready || !!approval.pending || r.capacity?.fits === false} onClick={() => approvalDecision()}>Approve and reserve</Button>}
        {can.reconcile && r.settlementReview && <Button
          disabled={decision === "closing" || !settlement.ready || settlement.busy || !!settlement.pending || settlement.refused === r.settlementReview}
          onClick={() => void settlement.submit(r).then(ok => { if (ok) onChanged(); })} title="Reconcile: compare the reserved cost with what was spent">Settle costs</Button>}
        {can.cancel && <Button disabled={!!decision} onClick={cancel}>Cancel</Button>}
      </div>
    </Card>
  );
}

/** "Both approve" (PTL-43): each team's side of the run, with who agreed and when where the viewer may see it. */
export function Agreement({ r }: { r: JointRun }) {
  const s = useSession();
  return (
    <ul class="portal-list" aria-label="Who agreed">
      {agreementRows(r, s.nameOf).map((a) => (
        <li key={a.part} class="portal-row">
          <span style={{ flex: 1, minWidth: 0 }}>
            <span class="ell">{a.team} · {a.part === "requests" ? "asks for the work" : "pays"}</span>
            {a.by && <span class="muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{a.by}{a.at ? ` · ${fmtTime(a.at)}` : ""}</span>}
          </span>
          <Pill kind={a.tone}>{a.status}</Pill>
        </li>
      ))}
    </ul>
  );
}
