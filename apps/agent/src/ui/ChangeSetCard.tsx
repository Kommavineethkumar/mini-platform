// Prompt 27: a dry run's proposed writes as one change set — the exact write set, the per-file outcome, and that it is
// not atomic. Approve/reject/revert go through the controller (Editor review, `editor.write.v1`, checked restore).
import { Button, ErrorNote, Icon, Pill } from "@mini/kit";
import { useState } from "preact/hooks";
import { changeSetClaim, type ChangeSetOutcome } from "../core/change-set";
import type { Run } from "../core/types";
import { HELD_ELSEWHERE, canProposeChangeSet, interruptedChangeSet, type ChangeSetActionResult } from "./changeSetActions";
import type { Controller } from "./controller";

const OUTCOME: Record<ChangeSetOutcome, { label: string; kind: "ok" | "warn" | "danger" | "neutral" }> = {
  applied: { label: "Applied", kind: "ok" },
  reverted: { label: "Reverted", kind: "neutral" },
  failed: { label: "Failed", kind: "danger" },
  conflict: { label: "Conflict", kind: "danger" },
  left: { label: "Left in place", kind: "warn" },
  untouched: { label: "Untouched", kind: "neutral" },
};

export function ChangeSetCard({ c, run }: { c: Controller; run: Run }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const cs = run.changeSet;
  if (!cs && !canProposeChangeSet(run)) return null;

  const act = async (work: () => Promise<ChangeSetActionResult>) => {
    setWorking(true);
    setError("");
    try {
      const r = await work();
      if (!r.ok || r.error) setError(r.error ?? "");
    } finally {
      setWorking(false);
    }
  };

  const rec = cs?.record;
  const busy = c.changeSetBusy.has(run.id);
  const now = Date.now();
  const cutOff = interruptedChangeSet(cs, busy, c.changeSetOwner, now);
  // Another window holds the claim and keeps it fresh: it is writing these files now.
  const elsewhere = !busy && changeSetClaim(cs, c.changeSetOwner, now) === "other";
  // A cut-off attempt (its window closed or stopped refreshing the claim) does not block: going on re-checks every file
  // against what the proposal saw, so a file the earlier attempt reached is reported as a conflict, not written twice.
  const blocked = working || elsewhere;
  const decided = !!rec;
  const canRevert = rec && rec.written.length > 0 && rec.status !== "reverted";
  const states = new Map(rec?.files.map((f) => [f.path, f]) ?? []);

  return (
    <section class="card" aria-label="Change set" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <div class="cap" style={{ flex: 1 }}>Change set</div>
        <Pill kind="warn">Not atomic</Pill>
      </div>
      <div class="muted" style={{ fontSize: 12.5 }}>
        Files are written one at a time, not as one transaction. If a write fails, the files already written are put back where it is safe; anything changed by someone else is left alone and shown here.
      </div>

      {!cs && (
        <div style={{ display: "flex", gap: "var(--sp-2)" }}>
          <Button size="sm" icon="eye" disabled={working} onClick={() => void act(() => c.proposeRunChangeSet(run.id))}>Review the change set</Button>
        </div>
      )}

      {cs && (
        <ul aria-label="Write set" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          {cs.proposal.files.map((f) => {
            const st = states.get(f.path);
            const o = st ? OUTCOME[st.outcome] : undefined;
            return (
              <li key={f.path} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: 12.5 }}>
                <code style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{f.path}</code>
                <span class="muted">{f.existed ? "edit" : "new"} +{f.diff.additions} −{f.diff.deletions}</span>
                {o && <Pill kind={o.kind}>{o.label}</Pill>}
                {st?.reason && <span class="muted" title={st.reason}>{st.reason}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {cutOff && (
        <div class="notice" role="alert"><Icon name="alert" size={13} /><span>An apply or revert was cut off. Which files it reached is not known; check them before going on. Going on checks every file first and leaves any it already reached alone.</span></div>
      )}
      {elsewhere && (
        <div class="notice" role="status"><Icon name="clock" size={13} /><span>{HELD_ELSEWHERE}</span></div>
      )}
      {rec && <div class="muted" role="status" style={{ fontSize: 12.5 }}>{rec.summary}</div>}

      {cs && (
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {!decided && (
            <>
              <Button size="sm" icon="eye" disabled={working} onClick={() => void act(() => c.proposeRunChangeSet(run.id))}>Show in Editor</Button>
              <Button size="sm" kind="primary" icon="check" disabled={blocked} onClick={() => void act(() => c.decideRunChangeSet(run.id, "approved"))}>Approve and write</Button>
              <Button size="sm" icon="x" disabled={blocked} onClick={() => void act(() => c.decideRunChangeSet(run.id, "rejected"))}>Reject</Button>
            </>
          )}
          {canRevert && (
            <Button size="sm" icon="undo" disabled={blocked} onClick={() => void act(() => c.revertRunChangeSet(run.id))}>Revert what was written</Button>
          )}
        </div>
      )}
      {error && <ErrorNote error={error} />}
    </section>
  );
}
