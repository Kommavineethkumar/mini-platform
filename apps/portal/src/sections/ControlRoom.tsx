import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, TextArea, ago } from "@mini/kit";
import { toPortalError } from "../host";
import * as api from "../portal";
import { FitTable } from "../fitTable";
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

export function ControlRoom() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.controlRoom(org), [org]);
  // Blocked decisions (PTL-20) of the caller's teams. An older portal without the escalation route only loses the Blocked pills.
  const esc = useResource(() => api.orMissing(blockedDecisions(s.account, org)), [s.account, org], false, ["tasks"]);
  const [sel, setSel] = useState<string | null>(null);
  const selected = useRef<string | null>(null);
  const select = (id: string) => { selected.current = id; setSel(id); };
  const orders = res.data ?? [];
  const cur = orders.find((o) => o.id === sel) ?? null;
  const decisions = esc.data ?? [];
  const blocked = blockedOrderIds(decisions);
  const byOrder = decisionsByOrder(decisions);
  const elsewhere = res.data ? blockedElsewhere(decisions, orders) : [];
  const openRun = (r: api.ControlRun) => {
    const ws = runWorkspace(r);
    if (ws) openBoard(s, { workspaceId: ws, task: r.taskId });
  };
  return (
    <Page>
      <PageHead title="Agent runs" sub="Shared Agent runs you may see. Pause new work for one work order, review what is running, then resume." />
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
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="zap" title="No active shared runs" sub="Work orders that bots are running appear here, only for work you may read." />}>
        {(rows) => (
          <div style={{ display: "flex", gap: "var(--sp-4)", alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 360px", minWidth: 0 }}>
              <FitTable at={480} label="Shared runs" rows={rows} columns={[
                { key: "t", title: "Work order", render: (o) => <button type="button" class="portal-linkbtn" aria-current={o.id === sel ? "true" : undefined} onClick={() => select(o.id)}><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.title ?? "Work order you cannot read"}</b></button> },
                { key: "team", title: "Team", width: 140, narrow: "bare", render: (o) => <span class="muted">{o.team?.name ?? "Another team"}</span> },
                { key: "st", title: "State", width: 150, narrow: "bare", render: (o) => <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "var(--sp-1)" }}>
                  {blocked.has(o.id) && <Pill kind="danger" dot>Blocked</Pill>}
                  {o.paused ? <Pill kind="warn" dot>New work paused</Pill> : <Pill kind="ok" dot>Handing out work</Pill>}
                </span> },
              ]} />
            </div>
            {/* Each pause needs its own review, even when a refresh skips the intervening resume. */}
            {cur && <Order key={JSON.stringify([cur.id, cur.revision, cur.canIntervene])} order={cur} reload={res.reload} onOpenRun={openRun}
              isSelected={() => selected.current === cur.id && api.getAccount() === s.account}
              escalation={byOrder.has(cur.id) ? <BlockedEscalation org={org} workOrderId={cur.id} /> : null} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

function Order({ order, reload, onOpenRun, isSelected, escalation }: {
  order: api.ControlOrder; reload: () => Promise<unknown> | void; onOpenRun: (r: api.ControlRun) => void; isSelected: () => boolean; escalation: ComponentChildren;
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
      <FitTable label="Runs in this work order" rows={order.runs} columns={[
        { key: "t", title: "Run", render: (r) => <span><b style={{ fontWeight: "var(--fw-semibold)" }}>{r.title}</b><br /><span class="muted">{r.team?.name ?? ""}{r.assignee ? ` · ${r.assignee}` : ""}</span></span> },
        { key: "step", title: "Current step", render: (r) => <span>{r.step}{r.pendingDecision ? <><br /><Pill kind="warn" dot>{r.pendingDecision.text}</Pill></> : null}</span> },
        { key: "needs", title: "Needs", width: 120, blank: (r) => !runNeeds(r), render: (r) => <span class={runNeeds(r) ? undefined : "muted"}>{runNeeds(r) || "—"}</span> },
        { key: "o", title: "Outcome", width: 150, render: (r) => <span><Pill kind={settled(r.outcome) ? "ok" : r.outcome === "unknown" ? "warn" : undefined}>{OUTCOME[r.outcome]}</Pill><br /><span class="muted">{r.note}</span></span> },
        { key: "p", title: "Last confirmed", width: 110, render: (r) => <span class="muted">{ago(r.lastProgressAt)}</span> },
        { key: "open", narrow: "keep", title: <span class="sr-only">Open</span>, width: 100, align: "right", render: (r) => runWorkspace(r)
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
