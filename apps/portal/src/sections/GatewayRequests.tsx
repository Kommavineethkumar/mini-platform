// Prompt 28: the gateway's decision log and run reconciliation, inside the Gateway page.
// A member sees only their own calls; an org owner/admin also sees who spent the budget. The portal decides
// what each role gets; this view renders exactly that and never shows prompts, replies or keys (none are stored).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, Section } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Failed, Note, run, useResource } from "../kitx";
import { FitTable } from "../fitTable";
import { useSession } from "../session";
import { GatewayEstimateReview } from "./GatewayEstimateReview";
import { useGatewayHoldRelease, validHoldCase } from "../useGatewayHoldRelease";
import { fmtTime } from "../util";
import { enteredCost, enteredTokens, exactUsd, formatTokens, formatUsd, reasonText, requestStateView, verdictView } from "../gateway";
import type { GatewayReconcile, GatewayRequest, GatewayRequestLog } from "../types";

export function GatewayRequests({ org }: { org: string }) {
  const { account, me } = useSession();
  const person = me?.user?.id ?? "";
  return <ScopedGatewayRequests key={JSON.stringify([account, person, org])} account={account} person={person} org={org} />;
}

function ScopedGatewayRequests({ account, person, org }: { account: string; person: string; org: string }) {
  const res = useResource<GatewayRequestLog | null>(() => api.gatewayRequests(org, {}, account), [account, org]);
  return (
    <Async res={res} rows={3}>
      {(log) => (log === null ? null : <RequestLog account={account} person={person} org={org} log={log} onRefresh={() => res.reload()} />)}
    </Async>
  );
}

function RequestLog({ account, person, org, log, onRefresh }: { account: string; person: string; org: string; log: GatewayRequestLog; onRefresh: () => void }) {
  const [reviewId, setReviewId] = useState<string>();
  const review = log.canSeeEveryone ? log.requests.find(r => r.id === reviewId && ((r.state === "waiting" && r.reason === "usage_unconfirmed") || r.reason === "usage_hold_released" || r.reason === "usage_attested_charge" || r.reason === "usage_estimated" || r.reason === "usage_attested_correction")) : undefined;
  const blocked = log.requests.find((r) => r.state === "declined" && r.nextStep);
  return (
    <>
      {log.canSeeEveryone && (
        <Section title="Who used the budget" sub={log.month}>
          {log.byMember.length === 0 ? (
            <EmptyState icon="users" title="Nobody has used the organisation’s AI models this month" sub="Each person’s share of the budget shows here once their agent asks a model." />
          ) : (
            <FitTable at={520} label="Budget used by person" rows={log.byMember.map((m, i) => ({ key: m.user?.id ?? `m${i}`, ...m }))} columns={[
              { key: "u", title: "Member", render: (m) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{m.user?.name ?? m.user?.email ?? "Former member"}</b> },
              { key: "s", title: "Spent", width: 110, narrow: "keep", align: "right", render: (m) => <span class="num">{formatUsd(m.spentMicros)}</span> },
              { key: "t", title: "Tokens in / out", width: 150, align: "right", render: (m) => <span class="num muted">{formatTokens(m.inputTokens)} / {formatTokens(m.outputTokens)}</span> },
              { key: "r", title: "Requests", width: 90, align: "right", render: (m) => <span class="num muted">{m.requests}</span> },
            ]} />
          )}
        </Section>
      )}

      <Section title={log.canSeeEveryone ? "Model requests" : "Your model requests"} sub="Allowed, declined or waiting, and why"
        right={<Button size="sm" kind="ghost" onClick={onRefresh}>Refresh</Button>}>
        {blocked && !log.canSeeEveryone && (
          <Note icon="warn"><b>{reasonText(blocked.reason, blocked.scope)}.</b> {blocked.nextStep}</Note>
        )}
        {log.requests.length === 0 ? (
          <EmptyState icon="chart" title="No requests yet" sub="Each AI request an agent makes is listed here with its decision." />
        ) : (
          <RequestTable rows={log.requests} showUser={log.canSeeEveryone} onReview={log.canSeeEveryone ? setReviewId : undefined} />
        )}
        {review && ((review.reason === "usage_estimated" || review.reason === "usage_attested_correction")
          ? <GatewayEstimateReview key={JSON.stringify([review.id, review.workspaceId])} account={account} person={person} org={org} request={review} onRefresh={onRefresh} close={() => setReviewId(undefined)} />
          : <HoldReview key={JSON.stringify([review.id, review.workspaceId])} account={account} person={person} org={org} request={review} onRefresh={onRefresh} close={() => setReviewId(undefined)} />)}
        <div class="hint">{log.canSeeEveryone ? "Only decisions, models and token counts are kept — never prompts, replies or provider keys." : "Only your own requests are shown. Prompts, replies and provider keys are never stored."}</div>
      </Section>

      <Reconcile org={org} account={account} />
    </>
  );
}

function RequestTable({ rows, showUser, onReview }: { rows: GatewayRequest[]; showUser: boolean; onReview?: (requestId: string) => void }) {
  return (
    <FitTable at={860} label="AI model requests" rows={rows.map((r) => ({ key: r.id, r }))} columns={[
      { key: "w", title: "When", width: 130, render: ({ r }) => <span class="muted">{fmtTime(r.at)}</span> },
      ...(showUser ? [{ key: "u", title: "Member", width: 140, narrow: "bare" as const, render: ({ r }: { r: GatewayRequest }) => <span>{r.user?.name ?? r.user?.email ?? "—"}</span> }] : []),
      { key: "s", title: "Decision", width: 150, narrow: "keep", render: ({ r }) => { const v = r.reason === "usage_hold_released" ? verdictView("released") : requestStateView(r.state); return <Pill kind={v.kind}>{v.label}</Pill>; } },
      { key: "y", title: "Why / next step", narrow: "bare", blank: ({ r }) => !r.nextStep && !reasonText(r.reason, r.scope) && r.state !== "allowed", render: ({ r }) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          <span>{reasonText(r.reason, r.scope) || (r.state === "allowed" ? "Within budget" : "")}</span>
          {r.nextStep && <span class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{r.nextStep}</span>}
          {onReview && r.reason === "usage_unconfirmed" && r.state === "waiting" &&
            <Button size="sm" kind="ghost" onClick={() => onReview(r.id)}>Review usage hold</Button>}
          {onReview && r.reason === "usage_hold_released" &&
            <Button size="sm" kind="ghost" onClick={() => onReview(r.id)}>Review recorded release</Button>}
          {onReview && r.reason === "usage_attested_charge" &&
            <Button size="sm" kind="ghost" onClick={() => onReview(r.id)}>Review recorded booking</Button>}
          {onReview && r.reason === "usage_estimated" &&
            <Button size="sm" kind="ghost" onClick={() => onReview(r.id)}>Review booked estimate</Button>}
          {onReview && r.reason === "usage_attested_correction" &&
            <Button size="sm" kind="ghost" onClick={() => onReview(r.id)}>Review recorded correction</Button>}
        </div>
      ) },
      { key: "m", title: "Model / workspace", width: 190, narrow: "bare", render: ({ r }) => <span class="muted">{r.model}{r.workspaceName ? ` · ${r.workspaceName}` : ""}</span> },
      { key: "c", title: "Cost", width: 100, align: "right", blank: ({ r }) => r.state === "declined" || r.reason === "usage_hold_released", render: ({ r }) => <span class="num">{r.state === "declined" || r.reason === "usage_hold_released" ? "—" : r.state === "waiting" ? <span class="muted" title="Held against the budgets until the reply is booked">up to {formatUsd(r.heldMicros)}</span> : `${r.estimated ? "≈ " : ""}${formatUsd(r.costMicros)}`}</span> },
    ]} />
  );
}

function HoldReview({ account, person, org, request, close, onRefresh }: {
  account: string; person: string; org: string; request: GatewayRequest; close: () => void; onRefresh: () => void;
}) {
  const terminal = request.reason === "usage_hold_released" ? "release" : request.reason === "usage_attested_charge" ? "booking" : undefined;
  const controlled = useGatewayHoldRelease(account, person, org, request.id);
  const [attestation, setAttestation] = useState<{ key: string; kind: "release" | "booking"; caseId: string; confirmed: boolean; cost: string; input: string; output: string }>();
  const res = useResource(async () => {
    const review = await api.gatewayUsageHoldReview(account, org, request.id);
    if (review.workspaceId !== request.workspaceId || review.heldMicros !== request.heldMicros) {
      throw new Error("The held request changed. Refresh the request list before reviewing again.");
    }
    return review;
  }, [account, org, request.id, request.workspaceId, request.heldMicros], !!terminal || (!!controlled.pending && !controlled.missing));
  const kind = controlled.pending ? controlled.pending.kind ?? "release" : terminal;
  const refreshAfter = (result: typeof controlled.receipt) => { if (result) onRefresh(); };
  return <Section title={terminal === "release" ? "Usage release receipt" : terminal === "booking" ? "Usage booking receipt" : "Unconfirmed usage review"}
    right={<Button size="sm" kind="ghost" onClick={close}>Close usage review</Button>}>
    <Failed error={controlled.error} />
    {controlled.closed && <p role="status">Review closed for <code>{controlled.closed.requestId}</code>. The hold remains. Close this panel and reopen the hold to review it again.</p>}
    {controlled.receipt && ("recordedBy" in controlled.receipt
      ? <p role="status">Recorded booking for <code>{controlled.receipt.requestId}</code> · {exactUsd(controlled.receipt.costMicros)} in {controlled.receipt.month} (UTC), {controlled.receipt.inputTokens} input / {controlled.receipt.outputTokens} output tokens. No payment was sent.</p>
      : <p role="status">Recorded release for <code>{controlled.receipt.requestId}</code> · {formatUsd(controlled.receipt.releasedMicros)} restored to the budget. No usage was booked.</p>)}
    {!controlled.receipt && kind && <>
      <p>{controlled.pending ? `A ${kind} check is saved for this request. Checking does not resend it.` : "Open the recorded receipt without changing it."}</p>
      <Button disabled={controlled.busy || !controlled.canCheck} onClick={() => void controlled.check(terminal).then(refreshAfter)}>Check that the {kind} was saved</Button>
      {controlled.pending?.binding?.closing
        ? <>
          <Button disabled={controlled.busy || !controlled.canCheck} onClick={() => void controlled.closeReview("check")}>Check review closure</Button>
          {!terminal && controlled.closureMissing && <Button disabled={controlled.busy || !controlled.ready}
            onClick={() => void controlled.closeReview("retry")}>Send the same closure again</Button>}
        </>
        : !terminal && controlled.missing && controlled.pending?.binding && res.data?.supportsReviewClosure &&
          res.data.updatedAt === controlled.pending.binding.revision && !res.loading && !res.error && <>
          <p>No receipt was found. The old submission may still arrive. Closing this review blocks it without releasing the hold.</p>
          <Button disabled={controlled.busy || !controlled.ready} onClick={() => void controlled.closeReview("close")}>Close this review and keep the hold</Button>
        </>}
    </>}
    {!terminal && !controlled.pending && !controlled.receipt && !controlled.closed && <Async res={res} rows={2}>{review => {
      const key = JSON.stringify([review.updatedAt,review.heldMicros,review.providerReference,review.supportsNoChargeRelease,review.supportsPositiveUsageBooking]);
      const draft = attestation?.key === key ? attestation : { key, kind:review.supportsNoChargeRelease ? "release" as const : "booking" as const,
        caseId:"", confirmed:false, cost:"", input:"", output:"" };
      const { providerReference, updatedAt:reviewedUpdatedAt, heldMicros } = review;
      const caseId = draft.caseId.trim();
      const cost = enteredCost(draft.cost), input = enteredTokens(draft.input), output = enteredTokens(draft.output);
      const booking = draft.kind === "booking";
      const enabled = booking ? review.supportsPositiveUsageBooking : review.supportsNoChargeRelease;
      const ready = controlled.ready && !controlled.busy && draft.confirmed && validHoldCase(caseId) &&
        (!booking || (cost !== undefined && input !== undefined && output !== undefined));
      const enter = (field: "caseId" | "cost" | "input" | "output") => (event: Event) =>
        setAttestation({ ...draft, [field]:(event.currentTarget as HTMLInputElement).value, confirmed:false });
      return <>
      <p>Mini request <code>{review.requestId}</code> · Held {exactUsd(heldMicros)}</p>
      {providerReference ? <p>Provider reference <code>{providerReference}</code>. This identifies the request, not its final usage.</p> :
        <p>No provider reference was recorded for this hold.</p>}
      {enabled && providerReference && reviewedUpdatedAt !== undefined && <div key={key}>
        {review.supportsNoChargeRelease && review.supportsPositiveUsageBooking &&
          <label>Evidence outcome <select aria-label="Evidence outcome" value={draft.kind} onChange={event =>
            setAttestation({ ...draft, kind:event.currentTarget.value === "booking" ? "booking" : "release", confirmed:false })}>
            <option value="release">No charge</option><option value="booking">Confirmed cost and usage</option>
          </select></label>}
        <label>Provider case reference <input class="inp" aria-label="Provider case reference" placeholder="case_…" value={draft.caseId}
          autoComplete="off" onInput={enter("caseId")} /></label>
        {booking && <>
          <label>Confirmed cost (USD) <input class="inp" inputMode="decimal" value={draft.cost} onInput={enter("cost")} /></label>
          <label>Confirmed input tokens <input class="inp" inputMode="numeric" value={draft.input} onInput={enter("input")} /></label>
          <label>Confirmed output tokens <input class="inp" inputMode="numeric" value={draft.output} onInput={enter("output")} /></label>
          <p>Enter 0 only if the evidence reports zero. Recording updates Mini’s ledger; it does not pay the provider.</p>
          {cost !== undefined && <p>Held {exactUsd(heldMicros)} · Confirmed cost {exactUsd(cost)}.{cost > heldMicros ? " This exceeds the original hold." : ""}</p>}
        </>}
        <label><input type="checkbox" aria-label={booking ? "Provider evidence confirms cost and usage" : "Provider evidence confirms no charge"}
          checked={draft.confirmed} onChange={event => setAttestation({ ...draft, confirmed:event.currentTarget.checked })} />
          {booking ? "I reviewed separate provider evidence confirming this exact cost and both token counts." : "I reviewed separate provider evidence that confirms no charge."}</label>
        <Button kind="primary" disabled={!ready} onClick={() => {
          if (!ready) return;
          const shared = { reviewedUpdatedAt, heldMicros, providerReference, evidenceReference:caseId };
          if (!booking) void controlled.release({ ...shared, confirmedNoCharge:true }).then(refreshAfter);
          else if (cost !== undefined && input !== undefined && output !== undefined)
            void controlled.book({ ...shared, confirmedUsageAndCost:true, costMicros:cost, inputTokens:input, outputTokens:output }).then(refreshAfter);
        }}>{booking ? "Record confirmed charge" : "Release this hold"}</Button>
        {!controlled.ready && <p class="muted">Open this in a connected Mini workspace to protect the receipt.</p>}
      </div>}
    </>; }}</Async>}
  </Section>;
}

/** Compare what the Portal booked for an Agent run with the run's own outcome (the numbers the run reports). */
function Reconcile({ org, account }: { org: string; account: string }) {
  const [draft, setDraft] = useState({ runId: "", inputTokens: "", outputTokens: "", requests: "" });
  const latest = useRef(draft);
  const inFlight = useRef<AbortController>();
  const [lifetime] = useState(() => new AbortController());
  const [result, setResult] = useState<GatewayReconcile | null>(null);
  const [wrongRun, setWrongRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const retire = () => { inFlight.current?.abort(); inFlight.current = undefined; };
  useLayoutEffect(() => () => { lifetime.abort(); retire(); }, [lifetime]);
  const enter = (key: keyof typeof draft, value: string) => {
    if (latest.current[key] === value || lifetime.signal.aborted) return;
    retire();
    setBusy(false);
    setResult(null);
    setWrongRun(false);
    latest.current = { ...latest.current, [key]: value };
    setDraft(latest.current);
  };
  const count = (s: string): number | undefined | null => {
    const text = s.trim(), value = Number(text);
    if (!text) return undefined;
    return /^\d+$/.test(text) && Number.isSafeInteger(value) ? value : null;
  };
  const fields = ["inputTokens", "outputTokens", "requests"] as const;
  const invalid = fields.some(key => count(draft[key]) === null);
  const check = () => {
    const current = latest.current;
    const runId = current.runId.trim();
    const inputTokens = count(current.inputTokens), outputTokens = count(current.outputTokens), requests = count(current.requests);
    if (!runId || inputTokens === null || outputTokens === null || requests === null || inFlight.current || lifetime.signal.aborted || api.getAccount() !== account) return;
    const check = new AbortController();
    inFlight.current = check;
    setBusy(true);
    setResult(null);
    setWrongRun(false);
    return run({ signal: check.signal, done: (r: GatewayReconcile) => verdictView(r.verdict).label }, async () => {
      try {
        const r = await api.reconcileRun(org, { runId, inputTokens, outputTokens, requests });
        if (r.runId !== runId) {
          if (!check.signal.aborted && api.getAccount() === account) setWrongRun(true);
          check.abort(); // Do not announce a successful comparison for these unrelated results.
          return r;
        }
        if (!check.signal.aborted && api.getAccount() === account) setResult(r);
        return r;
      } finally { if (api.getAccount() !== account) check.abort(); }
    }).finally(() => {
      if (inFlight.current !== check) return;
      inFlight.current = undefined;
      setBusy(false);
    });
  };
  return (
    <Section title="Check a run's usage" sub="Compare the Portal's record with an Agent run outcome">
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", alignItems: "end" }}>
        <input class="inp" aria-label="Run id" placeholder="Run id" value={draft.runId} onInput={e => enter("runId", e.currentTarget.value)} style={{ minWidth: 200 }} />
        {fields.map((k) => (
          <input key={k} class="inp num" inputMode="numeric" aria-label={`Run reported ${k}`} placeholder={k === "inputTokens" ? "Tokens in" : k === "outputTokens" ? "Tokens out" : "Requests"}
            value={draft[k]} aria-invalid={count(draft[k]) === null} aria-describedby={count(draft[k]) === null ? "run-usage-e" : undefined} onInput={e => enter(k, e.currentTarget.value)} style={{ width: 110 }} />
        ))}
        <Button size="sm" kind="primary" disabled={busy || invalid || !draft.runId.trim()} onClick={check}>Compare</Button>
      </div>
      {invalid && <div id="run-usage-e" class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>Enter whole numbers of 0 or more within the supported range, or leave a count blank.</div>}
      {wrongRun && <Failed error="Portal returned a comparison for a different run. Try again." />}
      {result && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-3)" }} aria-live="polite">
          <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
            <Pill kind={verdictView(result.verdict).kind}>{verdictView(result.verdict).label}</Pill>
            <span>{result.explain}</span>
          </div>
          <span class="muted num">Portal booked {formatTokens(result.portal.inputTokens)} in / {formatTokens(result.portal.outputTokens)} out over {result.portal.requests} request(s), {formatUsd(result.portal.costMicros)}
            {result.portal.declined ? ` · ${result.portal.declined} declined` : ""}{result.portal.failed ? ` · ${result.portal.failed} failed` : ""}{result.portal.waiting ? ` · ${result.portal.waiting} waiting` : ""}{result.portal.released ? ` · ${result.portal.released} hold released` : ""}</span>
          {result.byMember?.map((m) => <span key={m.user?.id ?? ""} class="num">{m.user?.name ?? m.user?.email ?? "Former member"}: {m.requests} request(s), {formatTokens(m.inputTokens)} in / {formatTokens(m.outputTokens)} out, {formatUsd(m.costMicros)}</span>)}
          {result.differences.map((d) => <span key={d.field} class="num" style={{ color: "var(--danger-ink)" }}>{d.field}: run says {d.run}, Portal booked {d.portal}</span>)}
          {result.requests.length > 0 && <RequestTable rows={result.requests} showUser={false} />}
        </div>
      )}
    </Section>
  );
}
