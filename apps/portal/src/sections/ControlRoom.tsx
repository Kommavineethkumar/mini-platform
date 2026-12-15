import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, Table, TextArea, ago } from "@mini/kit";
import { toPortalError } from "../host";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, PageHead, confirmDialog, run, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { blockedDecisions } from "../escalationApi";
import { blockedElsewhere, blockedOrderIds, decisionsByOrder, runNeeds, runWorkspace } from "../controlRoomRuns";
import { BlockedEscalation } from "./BlockedEscalation";
import { openBoard } from "./Projects";

const OUTCOME: Record<api.ControlRun["outcome"], string> = {
  finished: "Finished", failed: "Failed", in_flight: "In flight", unknown: "Outcome unknown", waiting: "Waiting", not_started: "Not started",
};

/** Whether a pause can change what happens to this run: only runs that have not started are held back. */
const settled = (o: api.ControlRun["outcome"]) => o === "finished" || o === "failed";

const checkTime = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
});
function CheckTime({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{checkTime.format(at)}</time>;
}

function RunEvidence({ progress }: { progress: api.ControlRoomRun["progress"] }) {
  const { workerContact: contact, lastReportedPhase: phase } = progress;
  return <dl style={{ margin: 0 }}>
    <dt>Last worker contact</dt>
    <dd class="muted" style={{ margin: 0 }}>
      {contact.state === "unconfirmed" ? "Unconfirmed" : <>{contact.state === "expired" ? "Contact expired · " : ""}<CheckTime at={contact.at} /></>}
    </dd>
    <dt>Last work phase reported</dt>
    <dd class="muted" style={{ margin: 0 }}>
      {phase ? <>{phase.phase === "running" ? "Running" : "Waiting for owner"} · <CheckTime at={phase.at} /></> : "Unknown"}
    </dd>
  </dl>;
}

export function ControlRoom() {
  const s = useSession();
  const org = bare(s.org.id);
  return <ScopedControlRoom key={JSON.stringify([s.account, s.portalOrigin ?? s.portalHost, org, s.me.user.id])} org={org} />;
}

function ScopedControlRoom({ org }: { org: string }) {
  const s = useSession();
  const res = useResource(() => api.controlRoomSnapshot(org, s.account), [org, s.account]);
  const checking = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const deniedSnapshot = useRef<api.ControlRoomSnapshot>();
  const denied = res.error && (["forbidden", "unauthenticated", "not_found"].includes(res.error.code) ||
    [401, 403, 404].includes(res.error.status));
  // Starting a retry clears the transient error but cannot re-authorize the old response.
  useLayoutEffect(() => { if (denied) deniedSnapshot.current = res.data; }, [denied, res.data]);
  const snapshot = denied || deniedSnapshot.current === res.data ? undefined : res.data;
  const check = async () => {
    if (!active.current || api.getAccount() !== s.account || checking.current || res.loading) return;
    checking.current = true;
    try { await res.reload(); } finally { checking.current = false; }
  };
  const display = { ...res, data: snapshot, loadedAt: snapshot?.checkedAt ?? undefined, reload: check };
  // Blocked decisions (PTL-20) of the caller's teams. An older portal without the escalation route only loses the Blocked pills.
  const esc = useResource(() => api.orMissing(blockedDecisions(s.account, org)), [s.account, org], false, ["tasks"]);
  const [sel, setSel] = useState<string | null>(null);
  const selected = useRef<string | null>(null);
  const selectionOpening = useRef(0);
  const select = (id: string) => {
    if (selected.current !== id) selectionOpening.current++;
    selected.current = id;
    setSel(id);
  };
  const opening = selectionOpening.current;
  const orders = snapshot?.orders ?? [];
  const cur = orders.find((o) => o.id === sel) ?? null;
  const decisions = esc.data ?? [];
  const blocked = blockedOrderIds(decisions);
  const byOrder = decisionsByOrder(decisions);
  const elsewhere = snapshot ? blockedElsewhere(decisions, orders) : [];
  const openRun = (r: api.ControlRun) => {
    const ws = runWorkspace(r);
    if (ws) openBoard(s, { workspaceId: ws, task: r.taskId });
  };
  return (
    <Page>
      <PageHead title="Agent runs" sub="Shared Agent runs you may see. Pause new work for one work order, review what is running, then resume." />
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", alignItems: "center" }}>
        {snapshot && <span class="muted">Portal last checked: {snapshot.checkedAt === null ? "Unknown" : <CheckTime at={snapshot.checkedAt} />}</span>}
        {!res.error && <Button size="sm" disabled={res.loading} onClick={() => void check()}>
          {res.loading ? "Checking run status…" : "Check run status"}
        </Button>}
        {res.error && snapshot && <span role="status">Could not check run status. Showing the last check.</span>}
      </div>
      {esc.error && <div role="alert"><Note icon="warn" tone="warn">
        Could not check blocked decisions. The list of blocked work may be incomplete.{" "}
        <Button size="sm" disabled={esc.loading} onClick={() => void esc.reload()}>Retry blocked decisions</Button>
      </Note></div>}
      {elsewhere.length > 0 && (
        <Note icon="warn" tone="warn">
          {elsewhere.length === 1 ? "1 blocked job is" : `${elsewhere.length} blocked jobs are`} not on this list. Who it was escalated to and their acknowledgement are in Approvals.{" "}
          <Button size="sm" onClick={() => s.go("approvals")}>Open Approvals</Button>
        </Note>
      )}
      <Async res={display} isEmpty={(d) => d.orders.length === 0} empty={<EmptyState icon="zap" title="No active shared runs" sub="Work orders that bots are running appear here, only for work you may read." />}>
        {({ orders: rows }) => (
          <div style={{ display: "flex", gap: "var(--sp-4)", alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 360px", minWidth: 0 }}>
              <Table rows={rows} columns={[
                { key: "t", title: "Work order", render: (o) => <button type="button" class="link" aria-current={o.id === sel ? "true" : undefined} onClick={() => select(o.id)}><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.title ?? "Work order you cannot read"}</b></button> },
                { key: "team", title: "Team", width: 140, render: (o) => <span class="muted">{o.team?.name ?? "Another team"}</span> },
                { key: "st", title: "State", width: 150, render: (o) => <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "var(--sp-1)" }}>
                  {blocked.has(o.id) && <Pill kind="danger" dot>Blocked</Pill>}
                  {o.paused ? <Pill kind="warn" dot>New work paused</Pill> : <Pill kind="ok" dot>Handing out work</Pill>}
                </span> },
              ]} />
            </div>
            {/* Each pause needs its own review, even when a refresh skips the intervening resume. */}
            {cur && <Order key={JSON.stringify([cur.id, cur.revision, cur.canIntervene])} order={cur} reload={res.reload} onOpenRun={openRun}
              isSelected={() => selected.current === cur.id && api.getAccount() === s.account}
              escalation={byOrder.has(cur.id) ? <BlockedEscalation org={org} workOrderId={cur.id}
                checkScope={!res.loading && !res.error && !esc.loading && !esc.error ? {
                  opening,
                  isCurrent: () => active.current && !checking.current && api.getAccount() === s.account &&
                    selected.current === cur.id && selectionOpening.current === opening,
                } : undefined} /> : null} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

function Order({ order, reload, onOpenRun, isSelected, escalation }: {
  order: api.ControlRoomOrder; reload: () => Promise<unknown> | void; onOpenRun: (r: api.ControlRun) => void; isSelected: () => boolean; escalation: ComponentChildren;
}) {
  const [reason, setReason] = useState("");
  const [lifetime] = useState(() => new AbortController());
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const [reviewed, setReviewed] = useState(false);
  const [refusedOrder, setRefusedOrder] = useState<api.ControlOrder>();
  const displayed = useRef(order);
  displayed.current = order;
  // A failed reload retains the old row. Do not offer its intervention controls until
  // a successful read replaces it, even if that read returns the same revision.
  const needsAccessCheck = refusedOrder === order;
  const counts = order.counts ?? {};
  const intervene = async (action: () => Promise<unknown>) => {
    try {
      return await action();
    } catch (error) {
      const failure = toPortalError(error);
      const refused = ["forbidden", "unauthenticated", "not_found"].includes(failure.code) || [401, 403, 404].includes(failure.status);
      if (refused) {
        setRefusedOrder(displayed.current);
        setReviewed(false);
      }
      if (refused || failure.code === "conflict") await reload();
      throw error; // A fresh read never retries the intervention.
    }
  };
  const pause = async () => {
    const { signal } = lifetime;
    if (needsAccessCheck || signal.aborted || !isSelected()) return;
    const confirmed = await confirmDialog({ signal, title: "Pause new work?", body: "No new work in this work order is handed to a bot until it is resumed. Work already claimed, running or finished is not stopped or undone.", confirmLabel: "Pause dispatch" });
    if (!confirmed || signal.aborted || !isSelected()) return;
    await run({ done: "New work paused", signal }, () => intervene(() => api.pauseDispatch(order.id, { revision: order.revision, reason })), reload);
  };
  const resume = async () => {
    if (needsAccessCheck || !reviewed) return;
    setReviewed(false);
    await run({ done: "Dispatch resumed under current permissions" },
      () => intervene(() => api.resumeDispatch(order.id, { revision: order.revision, reviewed })), reload);
  };
  return (
    <section style={{ flex: "2 1 480px", minWidth: 0 }} aria-label={`Work order ${order.title ?? ""}`}>
      <h3 style={{ margin: "0 0 var(--sp-1)" }}>{order.title ?? "Work order you cannot read"}</h3>
      <p class="muted" style={{ margin: "0 0 var(--sp-2)" }}>{order.limits}</p>
      <p class="muted" style={{ margin: "0 0 var(--sp-2)" }}>
        {Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace("_", " ")}`).join(" · ") || "No runs"}
        {order.hiddenRuns > 0 ? ` · ${order.hiddenRuns} more run${order.hiddenRuns === 1 ? "" : "s"} in teams you cannot read` : ""}
      </p>
      <Table rows={order.runs} columns={[
        { key: "t", title: "Run", render: (r) => <span><b style={{ fontWeight: "var(--fw-semibold)" }}>{r.title}</b><br /><span class="muted">{r.team?.name ?? ""}{r.assignee ? ` · ${r.assignee}` : ""}</span></span> },
        { key: "step", title: "Current step", render: (r) => <span>{r.step}{r.pendingDecision ? <><br /><Pill kind="warn" dot>{r.pendingDecision.text}</Pill></> : null}</span> },
        { key: "needs", title: "Needs", width: 120, render: (r) => <span class={runNeeds(r) ? undefined : "muted"}>{runNeeds(r) || "—"}</span> },
        { key: "o", title: "Outcome", width: 150, render: (r) => <span><Pill kind={settled(r.outcome) ? "ok" : r.outcome === "unknown" ? "warn" : undefined}>{OUTCOME[r.outcome]}</Pill><br /><span class="muted">{r.note}</span></span> },
        { key: "p", title: "Run evidence", width: 166, render: (r) => <RunEvidence progress={r.progress} /> },
        { key: "open", title: "", width: 100, align: "right", render: (r) => runWorkspace(r)
          ? <Button size="sm" label={`Open run ${r.title}`} onClick={() => onOpenRun(r)}>Open run</Button> : null },
      ]} />
      {escalation}
      {!order.canIntervene ? (
        <p class="muted" role="note">{order.cannotInterveneBecause ?? "You cannot intervene in this work order."}</p>
      ) : needsAccessCheck ? (
        <div style={{ marginTop: "var(--sp-3)" }}>
          <p role="status">Portal must confirm your current permissions before you can intervene.</p>
          <Button size="sm" onClick={() => void reload()}>Recheck intervention permissions</Button>
        </div>
      ) : order.paused ? (
        <div style={{ marginTop: "var(--sp-3)" }}>
          <p>Paused{order.control.pausedBy ? ` by ${order.control.pausedBy.name}` : ""}{order.control.pausedAt ? ` ${ago(order.control.pausedAt)}` : ""}{order.control.reason ? `: ${order.control.reason}` : ""}. Pausing did not undo anything already completed; runs marked unknown may still finish.</p>
          <label style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed((e.target as HTMLInputElement).checked)} />
            I reviewed what is still in flight. Resuming dispatches again under current permissions.
          </label>
          <Button kind="primary" disabled={!reviewed} onClick={resume} title="Resume dispatch">Resume work</Button>
        </div>
      ) : (
        <div style={{ marginTop: "var(--sp-3)" }}>
          <TextArea label="Reason (shown to other supervisors)" value={reason} rows={2} onInput={setReason} />
          <Button kind="danger" onClick={pause} title="Pause new dispatch">Pause new work</Button>
        </div>
      )}
    </section>
  );
}
