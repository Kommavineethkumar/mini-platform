// Prompt 27: a dry run's proposed writes as one change set — the exact write set, the per-file outcome, and that it is
// not atomic. Approve/reject/revert go through the controller (Editor review, `editor.write.v1`, checked restore).
// AGT-20: the write set is a File / Change / Outcome table under a one-line summary ("Edit 3 files").
import { Banner, Button, ErrorNote, Pill, Table } from "@mini/kit";
import { useContext, useRef, useState } from "preact/hooks";
import { NumbersMasked, shownMasked } from "./numbersShown";
import { changeSetClaim, type ChangeSetFile, type ChangeSetOutcome } from "../core/change-set";
import type { Run } from "../core/types";
import { HELD_ELSEWHERE, canProposeChangeSet, interruptedChangeSet, type ChangeSetActionResult } from "./changeSetActions";
import { changeCell, changeSetSummary } from "./changeSetRows";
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
  const acting = useRef(false);
  const [error, setError] = useState("");
  // Round two hundred and thirty: in the run inspector a file's path shows a card or routing number masked.
  const masked = useContext(NumbersMasked);
  const cs = run.changeSet;
  if (!cs && !canProposeChangeSet(run)) return null;

  const act = async (work: () => Promise<ChangeSetActionResult>) => {
    if (acting.current) return;
    acting.current = true;
    setWorking(true);
    setError("");
    try {
      const r = await work();
      if (!r.ok || r.error) setError(r.error ?? "");
    } finally {
      acting.current = false;
      setWorking(false);
    }
  };

  const rec = cs?.record;
  const busy = c.changeSetBusy.has(run.id);
  const now = Date.now();
  const cutOff = interruptedChangeSet(cs, busy, c.changeSetOwner, now);
  // Another window holds the claim and keeps it fresh: it is writing these files now.
  const elsewhere = !busy && changeSetClaim(cs, c.changeSetOwner, now) === "other";
  // The previous record describes its own attempt, not the files during an unsettled one.
  const outcomeUnconfirmed = busy || elsewhere || cutOff;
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
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>
        Files are written one at a time, not as one transaction. If a write fails, the files already written are put back where it is safe; anything changed by someone else is left alone and shown here.
      </div>

      {!cs && (
        <div style={{ display: "flex", gap: "var(--sp-2)" }}>
          <Button size="sm" icon="eye" disabled={working} onClick={() => void act(() => c.proposeRunChangeSet(run.id))}>Review the change set</Button>
        </div>
      )}

      {cs && <div style={{ fontWeight: "var(--fw-semibold)" }}>{changeSetSummary(cs.proposal.files)}</div>}
      {cs && (
        <Table<ChangeSetFile> label="Write set" compact rows={cs.proposal.files} columns={[
          { key: "file", title: "File", render: (f) => <code style={{ overflowWrap: "anywhere" }}>{masked ? shownMasked(f.path) : f.path}</code> },
          { key: "change", title: "Change", render: (f) => <span style={{ whiteSpace: "nowrap" }}>{changeCell(f)}</span> },
          { key: "outcome", title: "Outcome", render: (f) => {
            const st = states.get(f.path);
            if (!st) return <span class="muted">{outcomeUnconfirmed ? "Outcome not confirmed" : "Not written yet"}</span>;
            const o = OUTCOME[st.outcome];
            return (
              <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1)" }}>
                <Pill kind={o.kind}>{outcomeUnconfirmed ? "Last recorded: " : ""}{o.label}</Pill>
                {st.reason && <span class="muted" title={st.reason}>{st.reason}</span>}
              </span>
            );
          } },
        ]} />
      )}

      {cutOff && (
        <Banner tone="warn" role="alert">An apply or revert was cut off. Which files it reached is not known; check them before going on. Going on checks every file first and leaves any it already reached alone.</Banner>
      )}
      {elsewhere && (
        <Banner role="status" icon="clock">{HELD_ELSEWHERE}</Banner>
      )}
      {rec && <div class="muted" role="status" style={{ fontSize: "var(--fs-meta)" }}>{outcomeUnconfirmed ? "Last recorded: " : ""}{rec.summary}</div>}

      {cs && (
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {!decided && (
            <>
              <Button size="sm" icon="eye" disabled={working} onClick={() => void act(() => c.proposeRunChangeSet(run.id))}>Show in Editor</Button>
              <Button size="sm" kind="primary" icon="check" disabled={blocked} onClick={() => void act(() => c.decideRunChangeSet(run.id, "approved", cs.proposal))}>Approve and write</Button>
              <Button size="sm" icon="x" disabled={blocked} onClick={() => void act(() => c.decideRunChangeSet(run.id, "rejected", cs.proposal))}>Don’t allow</Button>
            </>
          )}
          {canRevert && (
            <Button size="sm" icon="history" disabled={blocked} onClick={() => void act(() => c.revertRunChangeSet(run.id))}>Revert what was written</Button>
          )}
        </div>
      )}
      {error && <ErrorNote error={error} />}
    </section>
  );
}
