// Prompt 28: the gateway's decision log and run reconciliation, inside the Gateway page.
// A member sees only their own calls; an org owner/admin also sees who spent the budget. The portal decides
// what each role gets; this view renders exactly that and never shows prompts, replies or keys (none are stored).
import { useState } from "preact/hooks";
import { Button, Pill, Section, Table } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, run, useBusy, useResource } from "../kitx";
import { fmtTime } from "../util";
import { formatTokens, formatUsd, reasonText, requestStateView, verdictView } from "../gateway";
import type { GatewayReconcile, GatewayRequest, GatewayRequestLog } from "../types";

export function GatewayRequests({ org }: { org: string }) {
  const res = useResource<GatewayRequestLog | null>(() => api.gatewayRequests(org), [org]);
  return (
    <Async res={res} rows={3}>
      {(log) => (log === null ? null : <RequestLog org={org} log={log} onRefresh={() => res.reload()} />)}
    </Async>
  );
}

function RequestLog({ org, log, onRefresh }: { org: string; log: GatewayRequestLog; onRefresh: () => void }) {
  const blocked = log.requests.find((r) => r.state === "declined" && r.nextStep);
  return (
    <>
      {log.canSeeEveryone && (
        <Section title="Who used the budget" sub={log.month}>
          {log.byMember.length === 0 ? (
            <EmptyState icon="users" title="Nobody has used the gateway this month" />
          ) : (
            <Table rows={log.byMember.map((m, i) => ({ key: m.user?.id ?? `m${i}`, ...m }))} columns={[
              { key: "u", title: "Member", render: (m) => <b style={{ fontWeight: 600 }}>{m.user?.name ?? m.user?.email ?? "Former member"}</b> },
              { key: "s", title: "Spent", width: 110, align: "right", render: (m) => <span class="num">{formatUsd(m.spentMicros)}</span> },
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
          <EmptyState icon="chart" title="No requests yet" sub="Each call an agent makes through the gateway is listed here with its decision." />
        ) : (
          <RequestTable rows={log.requests} showUser={log.canSeeEveryone} />
        )}
        <div class="hint">{log.canSeeEveryone ? "Only decisions, models and token counts are kept — never prompts, replies or provider keys." : "Only your own requests are shown. Prompts, replies and provider keys are never stored."}</div>
      </Section>

      <Reconcile org={org} />
    </>
  );
}

function RequestTable({ rows, showUser }: { rows: GatewayRequest[]; showUser: boolean }) {
  return (
    <Table rows={rows.map((r) => ({ key: r.id, r }))} columns={[
      { key: "w", title: "When", width: 130, render: ({ r }) => <span class="muted">{fmtTime(r.at)}</span> },
      ...(showUser ? [{ key: "u", title: "Member", width: 140, render: ({ r }: { r: GatewayRequest }) => <span>{r.user?.name ?? r.user?.email ?? "—"}</span> }] : []),
      { key: "s", title: "Decision", width: 150, render: ({ r }) => { const v = requestStateView(r.state); return <Pill kind={v.kind}>{v.label}</Pill>; } },
      { key: "y", title: "Why / next step", render: ({ r }) => (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span>{reasonText(r.reason, r.scope) || (r.state === "allowed" ? "Within budget" : "")}</span>
          {r.nextStep && <span class="muted" style={{ fontSize: 12.5 }}>{r.nextStep}</span>}
        </div>
      ) },
      { key: "m", title: "Model / workspace", width: 190, render: ({ r }) => <span class="muted">{r.model}{r.workspaceName ? ` · ${r.workspaceName}` : ""}</span> },
      { key: "c", title: "Cost", width: 100, align: "right", render: ({ r }) => <span class="num">{r.state === "declined" ? "—" : r.state === "waiting" ? <span class="muted" title="Held against the budgets until the reply is booked">up to {formatUsd(r.heldMicros)}</span> : `${r.estimated ? "≈ " : ""}${formatUsd(r.costMicros)}`}</span> },
    ]} />
  );
}

/** Compare what the Portal booked for an Agent run with the run's own outcome (the numbers the run reports). */
function Reconcile({ org }: { org: string }) {
  const [runId, setRunId] = useState("");
  const [tokens, setTokens] = useState({ inputTokens: "", outputTokens: "", requests: "" });
  const [result, setResult] = useState<GatewayReconcile | null>(null);
  const [busy, wrap] = useBusy();
  const num = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : undefined);
  const check = () => wrap(async () => {
    await run({ done: (r: GatewayReconcile) => verdictView(r.verdict).label }, async () => {
      const r = await api.reconcileRun(org, { runId: runId.trim(), inputTokens: num(tokens.inputTokens), outputTokens: num(tokens.outputTokens), requests: num(tokens.requests) });
      setResult(r);
      return r;
    });
  });
  return (
    <Section title="Check a run's usage" sub="Compare the Portal's record with an Agent run outcome">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <input class="inp" aria-label="Run id" placeholder="Run id" value={runId} onInput={(e) => setRunId((e.target as HTMLInputElement).value)} style={{ minWidth: 200 }} />
        {(["inputTokens", "outputTokens", "requests"] as const).map((k) => (
          <input key={k} class="inp num" inputMode="numeric" aria-label={`Run reported ${k}`} placeholder={k === "inputTokens" ? "Tokens in" : k === "outputTokens" ? "Tokens out" : "Requests"}
            value={tokens[k]} onInput={(e) => setTokens({ ...tokens, [k]: (e.target as HTMLInputElement).value })} style={{ width: 110 }} />
        ))}
        <Button size="sm" kind="primary" disabled={busy || !runId.trim()} onClick={check}>Compare</Button>
      </div>
      {result && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }} aria-live="polite">
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Pill kind={verdictView(result.verdict).kind}>{verdictView(result.verdict).label}</Pill>
            <span>{result.explain}</span>
          </div>
          <span class="muted num">Portal booked {formatTokens(result.portal.inputTokens)} in / {formatTokens(result.portal.outputTokens)} out over {result.portal.requests} request(s), {formatUsd(result.portal.costMicros)}
            {result.portal.declined ? ` · ${result.portal.declined} declined` : ""}{result.portal.failed ? ` · ${result.portal.failed} failed` : ""}{result.portal.waiting ? ` · ${result.portal.waiting} waiting` : ""}</span>
          {result.byMember?.map((m) => <span key={m.user?.id ?? ""} class="num">{m.user?.name ?? m.user?.email ?? "Former member"}: {m.requests} request(s), {formatTokens(m.inputTokens)} in / {formatTokens(m.outputTokens)} out, {formatUsd(m.costMicros)}</span>)}
          {result.differences.map((d) => <span key={d.field} class="num" style={{ color: "var(--danger-ink)" }}>{d.field}: run says {d.run}, Portal booked {d.portal}</span>)}
          {result.requests.length > 0 && <RequestTable rows={result.requests} showUser={false} />}
        </div>
      )}
    </Section>
  );
}
