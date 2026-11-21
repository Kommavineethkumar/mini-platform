import { useState } from "preact/hooks";
import { Button, Pill, Table, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Page, PageHead, confirmDialog, run, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";

const OUTCOME: Record<api.ControlRun["outcome"], string> = {
  finished: "Finished", failed: "Failed", in_flight: "In flight", unknown: "Outcome unknown", waiting: "Waiting", not_started: "Not started",
};

/** Whether a pause can change what happens to this run: only runs that have not started are held back. */
const settled = (o: api.ControlRun["outcome"]) => o === "finished" || o === "failed";

export function ControlRoom() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.controlRoom(org), [org]);
  const [sel, setSel] = useState<string | null>(null);
  const orders = res.data ?? [];
  const cur = orders.find((o) => o.id === sel) ?? null;
  return (
    <Page>
      <PageHead title="Control room" sub="Shared Agent runs you may see. Pause new dispatch for one piece of work, review what is in flight, then resume." />
      <Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="zap" title="No active shared runs" sub="Work orders that bots are running appear here, only for work you may read." />}>
        {(rows) => (
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 360px", minWidth: 0 }}>
              <Table rows={rows} columns={[
                { key: "t", title: "Work order", render: (o) => <button type="button" class="link" aria-current={o.id === sel ? "true" : undefined} onClick={() => setSel(o.id)}><b style={{ fontWeight: 600 }}>{o.title ?? "Work order you cannot read"}</b></button> },
                { key: "team", title: "Team", width: 140, render: (o) => <span class="muted">{o.team?.name ?? "Another team"}</span> },
                { key: "st", title: "State", width: 120, render: (o) => o.paused ? <Pill kind="warn" dot>Dispatch paused</Pill> : <Pill kind="ok" dot>Dispatching</Pill> },
              ]} />
            </div>
            {cur && <Order key={cur.id} order={cur} reload={res.reload} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

function Order({ order, reload }: { order: api.ControlOrder; reload: () => Promise<unknown> | void }) {
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const counts = order.counts ?? {};
  const pause = async () => {
    if (!(await confirmDialog({ title: "Pause new dispatch?", body: "No new work in this work order is handed to a bot until it is resumed. Work already claimed, running or finished is not stopped or undone.", confirmLabel: "Pause dispatch" }))) return;
    await run({ done: "Dispatch paused" }, () => api.pauseDispatch(order.id, { revision: order.revision, reason }), reload);
  };
  const resume = async () => {
    await run({ done: "Dispatch resumed under current permissions" }, () => api.resumeDispatch(order.id, { revision: order.revision, reviewed }), reload);
  };
  return (
    <section style={{ flex: "2 1 480px", minWidth: 0 }} aria-label={`Work order ${order.title ?? ""}`}>
      <h3 style={{ margin: "0 0 4px" }}>{order.title ?? "Work order you cannot read"}</h3>
      <p class="muted" style={{ margin: "0 0 8px" }}>{order.limits}</p>
      <p class="muted" style={{ margin: "0 0 8px" }}>
        {Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace("_", " ")}`).join(" · ") || "No runs"}
        {order.hiddenRuns > 0 ? ` · ${order.hiddenRuns} more run${order.hiddenRuns === 1 ? "" : "s"} in teams you cannot read` : ""}
      </p>
      <Table rows={order.runs} columns={[
        { key: "t", title: "Run", render: (r) => <span><b style={{ fontWeight: 600 }}>{r.title}</b><br /><span class="muted">{r.team?.name ?? ""}{r.assignee ? ` · ${r.assignee}` : ""}</span></span> },
        { key: "step", title: "Current step", render: (r) => <span>{r.step}{r.pendingDecision ? <><br /><Pill kind="warn" dot>{r.pendingDecision.text}</Pill></> : null}</span> },
        { key: "o", title: "Outcome", width: 150, render: (r) => <span><Pill kind={settled(r.outcome) ? "ok" : r.outcome === "unknown" ? "warn" : undefined}>{OUTCOME[r.outcome]}</Pill><br /><span class="muted">{r.note}</span></span> },
        { key: "p", title: "Last confirmed", width: 110, render: (r) => <span class="muted">{ago(r.lastProgressAt)}</span> },
      ]} />
      {!order.canIntervene ? (
        <p class="muted" role="note">{order.cannotInterveneBecause ?? "You cannot intervene in this work order."}</p>
      ) : order.paused ? (
        <div style={{ marginTop: 12 }}>
          <p>Paused{order.control.pausedBy ? ` by ${order.control.pausedBy.name}` : ""}{order.control.pausedAt ? ` ${ago(order.control.pausedAt)}` : ""}{order.control.reason ? `: ${order.control.reason}` : ""}. Pausing did not undo anything already completed; runs marked unknown may still finish.</p>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed((e.target as HTMLInputElement).checked)} />
            I reviewed what is still in flight. Resuming dispatches again under current permissions.
          </label>
          <Button kind="primary" disabled={!reviewed} onClick={resume}>Resume dispatch</Button>
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          <TextArea label="Reason (shown to other supervisors)" value={reason} rows={2} onInput={setReason} />
          <Button kind="danger" onClick={pause}>Pause new dispatch</Button>
        </div>
      )}
    </section>
  );
}
