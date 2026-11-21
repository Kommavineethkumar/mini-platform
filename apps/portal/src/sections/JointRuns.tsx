import { useMemo, useState } from "preact/hooks";
import { Button, Card, Field, Pill, Select } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, PageHead, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { formatUsd } from "../gateway";
import { actionsFor, blankPropose, gapText, proposeBody, sponsorLine, stateLabel, validatePropose, type JointRun, type ProposeDraft } from "../jointRun";
import type { Workspace } from "../types";

const money = (m?: number | null) => (m == null ? "unknown" : formatUsd(m));

export function JointRuns() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.jointRuns(org), [org]);
  const wsRes = useResource<Workspace[]>(() => api.workspaces(org), [org]);
  const [starting, setStarting] = useState(false);
  return (
    <Page>
      <PageHead icon="layers" title="Joint runs" sub="One job shared by two teams: agree in advance which workspace pays, then reconcile the same work order once."
        right={<Button kind="primary" onClick={() => setStarting(true)}>Propose who pays</Button>} />
      {starting && <Propose workspaces={wsRes.data ?? []} onDone={() => { setStarting(false); void res.reload(); }} onCancel={() => setStarting(false)} />}
      <Async res={res} rows={3} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="layers" title="No joint runs" sub="Only the teams involved in a run see it." />}>
        {(list) => <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>{list.map((r) => <Run key={r.id} r={r} onChanged={() => void res.reload()} />)}</div>}
      </Async>
    </Page>
  );
}

function Propose({ workspaces, onDone, onCancel }: { workspaces: Workspace[]; onDone: () => void; onCancel: () => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [d, setD] = useState<ProposeDraft>(blankPropose());
  const [requesting, setRequesting] = useState("");
  const [producing, setProducing] = useState("");
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const options = useMemo(() => [{ value: "", label: "Choose…" }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))], [workspaces]);
  const errors = validatePropose(d);
  if (!requesting) errors.requesting = "Choose the requesting workspace.";
  if (!producing) errors.producing = "Choose the producing workspace.";
  if (requesting && requesting === producing) errors.producing = "The two teams must differ.";
  const set = (k: keyof ProposeDraft) => (v: string) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string) => (show ? errors[k] : undefined);
  const submit = () => {
    setShow(true);
    if (Object.keys(errors).length) return;
    void wrap(() => run({ done: "Proposed. The sponsor decides next." }, () => api.proposeJointRun(org, proposeBody(d, requesting, producing, `jr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)), onDone));
  };
  return (
    <Card>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
        <Select label="Requesting workspace" value={requesting} options={options} onChange={setRequesting} />
        <Select label="Producing workspace" value={producing} options={options} onChange={setProducing} />
        <Select label="Sponsor (the one that pays)" value={d.sponsorId} options={options} onChange={set("sponsorId")} />
        <Field label="Work order id" value={d.workOrderId} onInput={set("workOrderId")} error={err("workOrderId")} />
        <Field label="Cost ceiling (USD)" value={d.ceilingUsd} onInput={set("ceilingUsd")} error={err("ceiling")} />
        <Field label="Model (for the estimate)" mono value={d.model} onInput={set("model")} />
        <Field label="Expected input tokens" value={d.inputTokens} onInput={set("inputTokens")} error={err("inputTokens")} />
        <Field label="Expected output tokens" value={d.outputTokens} onInput={set("outputTokens")} error={err("outputTokens")} />
      </div>
      {show && (err("requesting") || err("producing") || err("sponsorId")) && <Note icon="warn">{err("requesting") ?? err("producing") ?? err("sponsorId")}</Note>}
      <Note icon="info">Only amounts and references go in. Prompts and customer inputs stay out of the receipt.</Note>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" disabled={busy} onClick={submit}>Propose</Button>
      </div>
    </Card>
  );
}

function Run({ r, onChanged }: { r: JointRun; onChanged: () => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [busy, wrap] = useBusy();
  const [note, setNote] = useState("");
  const can = actionsFor(r);
  const act = (action: "approve" | "cancel" | "reconcile", done: string) => void wrap(() => run({ done }, () => api.decideJointRun(org, r.id, action), onChanged));
  const st = r.statement;
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ flex: 1 }}>{r.workOrder.id}</strong>
        <Pill kind={r.state === "approved" || r.state === "reconciled" ? "ok" : r.state === "proposed" ? "warn" : "neutral"} dot>{stateLabel(r.state)}</Pill>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        {r.requestingWorkspace.name ?? "A team"} requests · {r.producingWorkspace.name ?? "A team"} produces
        {r.sponsorWorkspace ? ` · ${r.sponsorWorkspace.name ?? "Sponsor"} pays` : r.funded ? " · funded" : " · not funded"}
      </div>
      {r.ceilingMicros != null && r.estimate && (
        <div style={{ fontSize: "var(--fs-sm)" }}>
          Ceiling {money(r.ceilingMicros)} · estimate {money(r.estimate.micros)}
          {r.estimate.gap ? ` (${gapText(r.estimate.gap)})` : r.estimate.basis.rates ? ` from ${r.estimate.basis.model} at ${money(r.estimate.basis.rates.inputMicrosPerMtok)} in / ${money(r.estimate.basis.rates.outputMicrosPerMtok)} out per million tokens (${r.estimate.basis.priceSource})` : ""}
          {r.estimate.exceedsCeiling ? " · above the ceiling" : ""}
        </div>
      )}
      {r.roles.sponsor && r.state === "proposed" && <Note icon="info">{sponsorLine(r)}</Note>}
      {st && (
        <div style={{ fontSize: "var(--fs-sm)" }}>
          Reserved {money(st.reservedMicros)} · charged {money(st.chargedMicros)} · held {money(st.heldMicros)} · released {money(st.releasedMicros)}
          {st.unfundedMicros > 0 ? ` · ${money(st.unfundedMicros)} over the reservation, not billed` : ""}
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
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        {can.decline && <Field label="" placeholder="Reason (optional)" value={note} onInput={setNote} />}
        {can.decline && <Button disabled={busy} onClick={() => void wrap(() => run({ done: "Declined. Nobody else pays instead." }, () => api.declineJointRun(org, r.id, note), onChanged))}>Decline</Button>}
        {can.approve && <Button kind="primary" disabled={busy || r.capacity?.fits === false} onClick={() => act("approve", "Approved. The ceiling is reserved.")}>Approve and reserve</Button>}
        {can.reconcile && <Button disabled={busy} onClick={() => act("reconcile", "Reconciled.")}>Reconcile</Button>}
        {can.cancel && <Button disabled={busy} onClick={() => act("cancel", "Cancelled.")}>Cancel</Button>}
      </div>
    </Card>
  );
}
