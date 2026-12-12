import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { GraphProgressObservation } from "../core/task-graph";
import type { Controller } from "./controller";
import { GraphProgressSenderReview } from "./GraphProgressSenderReview";

export const progressStatusLabel: Record<GraphProgressObservation["status"], string> = {
  "running": "Running",
  "waiting-for-review": "Waiting for review",
  "outcome-unknown": "Outcome unknown",
  "not-running": "Not running",
};

/** An explicit private preview, deliberately with no sharing action. */
export function GraphProgressPreview({ c, observe }: { c: Controller; observe: () => Promise<GraphProgressObservation> }) {
  const live = useRef(false);
  const lock = useRef(false);
  const [snapshot, setSnapshot] = useState<GraphProgressObservation>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  useEffect(() => {
    live.current = true;
    const off = c.mini.on("context", () => {
      sequence.current++; lock.current = false;
      setSnapshot(undefined); setBusy(false); setFailed(false);
    });
    return () => { live.current = false; sequence.current++; off(); };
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
      {!busy && <GraphProgressSenderReview c={c} snapshot={snapshot} />}
      <Button size="sm" disabled={busy} onClick={() => setSnapshot(undefined)}>Close preview</Button>
    </section>}
    {!snapshot && !busy && <GraphProgressSenderReview c={c} />}
  </div>;
}
