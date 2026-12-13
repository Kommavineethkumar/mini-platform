import { Button } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GraphProgressObservation } from "../core/task-graph";
import type { Controller } from "./controller";
import { GraphProgressSenderReview, SavedGraphProgressReceipt } from "./GraphProgressSenderReview";

export const progressStatusLabel: Record<GraphProgressObservation["status"], string> = {
  "running": "Running",
  "waiting-for-review": "Waiting for review",
  "outcome-unknown": "Outcome unknown",
  "not-running": "Not running",
};

const progressScope = (c: Controller) => {
  const { account, org, workspace, project } = c.mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
};

/** A private observation can be refreshed or closed separately from a confirmed share. */
export function GraphProgressPreview({ c, observe }: { c: Controller; observe: () => Promise<GraphProgressObservation> }) {
  const live = useRef(false);
  const lock = useRef(false);
  const [snapshot, setSnapshot] = useState<GraphProgressObservation>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  type Confirmed = { id: string; scope: string; owner: Controller; snapshot?: GraphProgressObservation };
  const [confirmed, paintConfirmed] = useState<Confirmed>();
  const currentConfirmed = useRef<Confirmed>();
  const controller = useRef(c);
  controller.current = c;
  const setConfirmed = (next?: Confirmed) => { currentConfirmed.current = next; paintConfirmed(next); };
  const scope = progressScope(c);
  const confirm = (id: string) => {
    if (live.current && controller.current === c && progressScope(c) === scope) setConfirmed({ id, scope, owner: c, snapshot });
  };
  const isCurrent = (receipt: Confirmed) => currentConfirmed.current === receipt && receipt.owner === controller.current
    && receipt.scope === progressScope(receipt.owner);
  const receipt = confirmed && isCurrent(confirmed) ? confirmed : undefined;
  const sequence = useRef(0);
  const resetPreview = () => {
    sequence.current++; lock.current = false;
    setSnapshot(undefined); setBusy(false); setFailed(false);
  };
  useLayoutEffect(() => {
    live.current = true;
    const off = c.mini.on("context", () => { setConfirmed(); resetPreview(); });
    return () => { live.current = false; currentConfirmed.current = undefined; sequence.current++; off(); };
  }, [c]);

  const refresh = async () => {
    if (lock.current) return;
    lock.current = true;
    const seq = ++sequence.current;
    setBusy(true);
    setFailed(false);
    try {
      const observation = await observe();
      if (live.current && seq === sequence.current && c.canPreviewTaskGraphProgress()) setSnapshot(observation);
    } catch {
      if (live.current && seq === sequence.current) { setSnapshot(undefined); setFailed(true); }
    } finally {
      if (seq === sequence.current) { lock.current = false; if (live.current) setBusy(false); }
    }
  };
  if (!c.canPreviewTaskGraphProgress()) return null;
  const at = snapshot ? new Date(snapshot.observedAt) : undefined;
  return <div>
    <Button size="sm" disabled={busy} onClick={() => void refresh()}>{snapshot ? "Refresh preview" : "Preview progress"}</Button>
    {busy && <p role="status">Reading the plan status…</p>}
    {failed && <p role="alert">Mini could not read the current plan status. Nothing was shared.</p>}
    {snapshot && at && <section aria-label="Private progress preview">
      <p role="status">{progressStatusLabel[snapshot.status]} · Observed <time dateTime={at.toISOString()}>{at.toLocaleString()}</time></p>
      <p>This is a point-in-time status, not live progress or proof of a change. Nothing was shared.</p>
      {!busy && receipt?.snapshot !== snapshot && <GraphProgressSenderReview c={c} snapshot={snapshot} onReceipt={confirm} />}
      <Button size="sm" onClick={resetPreview}>Close preview</Button>
    </section>}
    {!snapshot && !busy && <GraphProgressSenderReview c={c} onReceipt={confirm} />}
    {receipt && <SavedGraphProgressReceipt key={receipt.id} c={c} checkpointId={receipt.id} current={() => isCurrent(receipt)} />}
  </div>;
}
